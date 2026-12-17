"""用公开 Landsat 8 地表反射率制作山东真彩色底图及东营光谱盐分指示图。"""

import argparse
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import date
import gzip
import json
import math
from pathlib import Path
import subprocess
from urllib.parse import urlencode

import numpy as np
from osgeo import gdal, ogr, osr

ROOT = Path(__file__).resolve().parents[1]
API = 'https://planetarycomputer.microsoft.com/api'
COLLECTION = 'landsat-c2-l2'
BASE_YEAR = 2024
BASE_BOUNDS = (114.5, 34.1, 123.0, 38.65)
PILOT_BOUNDS = (118.49, 37.30, 118.75, 37.52)
BASE_STEP = 250
PILOT_STEP = 38
RANGES = (0.08, 0.12, 0.16)
COLORS = ('#63a6c3', '#e6d68e', '#e99455', '#a7393a')
MISSING = 65535


def projection(epsg):
    srs = osr.SpatialReference()
    srs.ImportFromEPSG(epsg)
    srs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    return srs


def project(bounds):
    transform = osr.CoordinateTransformation(projection(4326), projection(3857))
    return transform.TransformBounds(*bounds, 0)


@dataclass(frozen=True)
class Grid:
    bounds: tuple
    step: int

    @classmethod
    def from_geographic(cls, bounds, step):
        west, south, east, north = project(bounds)
        return cls((math.floor(west / step) * step, math.floor(south / step) * step,
                    math.ceil(east / step) * step, math.ceil(north / step) * step), step)

    @property
    def shape(self):
        west, south, east, north = self.bounds
        return ((north - south) // self.step, (east - west) // self.step)

    def window(self, bounds):
        west, south, east, north = self.bounds
        left, bottom, right, top = bounds
        first_x = max(0, math.floor((left - west) / self.step))
        first_y = max(0, math.floor((north - top) / self.step))
        last_x = min(self.shape[1], math.ceil((right - west) / self.step))
        last_y = min(self.shape[0], math.ceil((north - bottom) / self.step))
        if first_x >= last_x or first_y >= last_y:
            return None
        return slice(first_y, last_y), slice(first_x, last_x)

    def extent(self, window):
        y, x = window
        west, _, _, north = self.bounds
        return (west + x.start * self.step, north - y.stop * self.step,
                west + x.stop * self.step, north - y.start * self.step)

    def create_raster(self, count, data_type):
        height, width = self.shape
        raster = gdal.GetDriverByName('MEM').Create('', width, height, count, data_type)
        raster.SetGeoTransform((self.bounds[0], self.step, 0, self.bounds[3], 0, -self.step))
        raster.SetProjection(projection(3857).ExportToWkt())
        return raster


def curl(url, *args):
    return subprocess.check_output(['curl', '-4fsSL', '--retry', '2', '--retry-all-errors',
                                    '--connect-timeout', '9', '--max-time', '28', *args, url])


def catalog(bounds, year):
    start, end = f'{year}-03-01', f'{year}-05-15'
    params = {'collections': COLLECTION, 'bbox': ','.join(map(str, bounds)), 'limit': 100,
              'datetime': f'{start}T00:00:00Z/{end}T23:59:59Z'}
    url = f'{API}/stac/v1/search?{urlencode(params)}'
    selected = {}
    while url:
        page = json.loads(curl(url))
        for item in page['features']:
            props = item['properties']
            if props['platform'] != 'landsat-8' or not item['id'].endswith('_T1') or props['eo:cloud_cover'] > 75:
                continue
            selected[item['id']] = item
        url = next((link['href'] for link in page['links'] if link['rel'] == 'next'), None)
    middle = date(year, 4, 12)
    def score(item):
        props = item['properties']
        days = abs((date.fromisoformat(props['datetime'][:10]) - middle).days)
        return props['eo:cloud_cover'] + 0.15 * days, item['id']
    return sorted(selected.values(), key=score)


def fetch_item(item, grid, bands, cache):
    window = grid.window(project(item['bbox']))
    if window is None:
        return None
    y, x = window
    extent = grid.extent(window)
    width, height = x.stop - x.start, y.stop - y.start
    key = '_'.join(map(str, (*extent, grid.step)))
    path = cache / f'{item["id"]}_{key}_{len(bands)}.tif'
    if not path.exists():
        url = f'{API}/data/v1/item/bbox/{",".join(map(str, extent))}/{width}x{height}.tif'
        params = {'collection': COLLECTION, 'item': item['id'], 'assets': bands,
                  'coord_crs': 'EPSG:3857', 'dst_crs': 'EPSG:3857', 'resampling': 'nearest'}
        tmp = path.with_suffix('.part.tif')
        curl(url + '?' + urlencode(params, doseq=True), '-o', str(tmp))
        tmp.replace(path)
    with gdal.Open(str(path)) as raster:
        affine = (extent[0], grid.step, 0, extent[3], 0, -grid.step)
        if raster.RasterCount != len(bands) + 1 or not np.allclose(raster.GetGeoTransform(), affine, rtol=0, atol=1e-6):
            raise ValueError(f'{item["id"]} 波段数或投影网格不匹配')
        values = raster.ReadAsArray()
    qa, saturated, alpha = values[-3:]
    clear = ((qa & 63) == 0) & (saturated == 0) & (alpha > 0) & np.all(values[:-3] > 0, axis=0)
    return window, values[:-3], clear, (qa & 128) != 0


def mask(grid, cropland=False):
    if cropland:
        paths = sorted((ROOT / 'data/shandong/cover').glob('*.tif'))
        mosaic = gdal.BuildVRT('', list(map(str, paths)))
        raster = gdal.Warp('', mosaic, format='MEM', dstSRS='EPSG:3857', outputBounds=grid.bounds,
                           xRes=grid.step, yRes=grid.step, resampleAlg='near')
        return raster.ReadAsArray() == 40
    vector = ogr.Open(str(ROOT/'data/shandong/shandong.geojson'))
    raster = grid.create_raster(1, gdal.GDT_Byte)
    projected = gdal.VectorTranslate('', vector, format='MEM', dstSRS='EPSG:3857')
    gdal.RasterizeLayer(raster, [1], projected.GetLayer(), burn_values=[1])
    return raster.ReadAsArray() == 1


def composite(grid, scenes, bands, region, cache, workers, minimum_coverage):
    dn = np.zeros((len(bands) - 2, *grid.shape), dtype=np.uint16)
    water = np.zeros(grid.shape, dtype=bool)
    gaps = region.copy()
    accepted = []
    failures = []
    # 按优先级填充无云像元，真彩色和指数共用同一组原始波段与质量掩膜。
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for start in range(0, len(scenes), workers):
            batch = scenes[start:start + workers]
            tasks = [pool.submit(fetch_item, scene, grid, bands, cache) for scene in batch]
            for item, task in zip(batch, tasks):
                try:
                    result = task.result()
                except (subprocess.CalledProcessError, RuntimeError) as exc:
                    failures.append(item['id'])
                    print(f'{item["id"]} 下载失败，继续检查其他同季场景（{type(exc).__name__}）', flush=True)
                    continue
                if result is None:
                    continue
                window, values, clear, scene_water = result
                add = gaps[window] & clear
                if add.any():
                    dn[(slice(None), *window)][:, add] = values[:, add]
                    water[window][add] = scene_water[add]
                    gaps[window][add] = False
                    accepted.append({'id': item['id'], 'date': item['properties']['datetime'][:10],
                                     'pixels': int(np.count_nonzero(add))})
            if 1 - np.count_nonzero(gaps) / np.count_nonzero(region) >= minimum_coverage:
                break
    if not accepted:
        raise RuntimeError('没有经质量掩膜筛选的区域观测')
    return dn, region & ~gaps, water, accepted, failures


def write_image(path, grid, rgba, lossless=False):
    raster = grid.create_raster(4, gdal.GDT_Byte)
    for idx, color in enumerate((gdal.GCI_RedBand, gdal.GCI_GreenBand, gdal.GCI_BlueBand, gdal.GCI_AlphaBand)):
        band = raster.GetRasterBand(idx + 1)
        band.SetColorInterpretation(color)
        band.WriteArray(rgba[idx])
    tmp = path.with_suffix('.part.webp')
    with gdal.Translate(str(tmp), raster, format='WEBP', creationOptions=['LOSSLESS=YES'] if lossless else ['QUALITY=86']):
        pass
    tmp.replace(path)


def rgb_image(dn, valid):
    # 显示拉伸只用于 RGB，盐分指示计算使用未拉伸的反射率。
    reflectance = dn[:3].astype('float32') * 0.0000275 - 0.2
    rgb = (np.clip((reflectance - 0.025) / 0.275, 0, 1) ** 0.72 * 255).astype('uint8')
    rgb[:, ~valid] = 0
    return np.concatenate((rgb, (valid * 255)[None].astype('uint8')))


def save_json(path, metadata):
    tmp = path.with_suffix('.part.json')
    tmp.write_text(json.dumps(metadata, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    tmp.replace(path)


def province(output, cache, workers):
    grid = Grid.from_geographic(BASE_BOUNDS, BASE_STEP)
    region = mask(grid)
    candidates = catalog(BASE_BOUNDS, BASE_YEAR)
    dn, valid, _, scenes, failures = composite(grid, candidates, ('red', 'green', 'blue', 'qa_pixel', 'qa_radsat'),
                                              region, cache, workers, 0.993)
    coverage = float(valid.sum() / region.sum())
    if coverage < 0.97:
        raise ValueError(f'可用影像仅覆盖全省 {coverage:.1%}，请补充同季影像')
    write_image(output/'shandong-2024.webp', grid, rgb_image(dn, valid))
    save_json(output/'base.json', {'year': BASE_YEAR, 'extent': grid.bounds, 'step': BASE_STEP,
                                  'image': 'shandong-2024.webp', 'coverage': coverage,
                                  'scenes': scenes, 'failed': failures})
    print(f'山东底图 {BASE_YEAR} 年，有效覆盖 {coverage:.2%}，{len(scenes)} 景', flush=True)


def pilot(output, cache, workers, years):
    grid = Grid.from_geographic(PILOT_BOUNDS, PILOT_STEP)
    region = mask(grid)
    crop = mask(grid, cropland=True) & region
    for year in years:
        candidates = catalog(PILOT_BOUNDS, year)
        bands = ('red', 'green', 'blue', 'nir08', 'qa_pixel', 'qa_radsat')
        dn, valid, water, scenes, failures = composite(grid, candidates, bands, region, cache, workers, 0.98)
        red, _, blue, nir = dn.astype('float32') * 0.0000275 - 0.2
        total = nir + red
        ndvi = np.divide(nir - red, total, out=np.full_like(red, np.nan), where=total > 0.01)
        kept = valid & ~water & crop & (red > 0) & (blue > 0) & (ndvi >= -0.05) & (ndvi <= 0.28)
        si = np.sqrt(np.clip(red, 0, 1) * np.clip(blue, 0, 1))
        values = np.where(kept, np.rint(si * 10000), MISSING).astype('<u2')
        classes = np.searchsorted(np.rint(np.array(RANGES) * 10000), values, side='right')
        palette = np.array([list(bytes.fromhex(color[1:])) for color in COLORS], dtype=np.uint8)
        rgba = np.concatenate((palette[classes].transpose(2, 0, 1), (kept * 255)[None].astype('uint8')))
        write_image(output/f'pilot-rgb-{year}.webp', grid, rgb_image(dn, valid))
        write_image(output/f'pilot-si-{year}.webp', grid, rgba, lossless=True)
        (output/f'pilot-si-{year}.bin.gz').write_bytes(gzip.compress(values.tobytes(), mtime=0))
        save_json(output/f'{year}.json', {'year': year, 'extent': grid.bounds, 'shape': grid.shape,
                                         'trueColor': f'pilot-rgb-{year}.webp', 'index': f'pilot-si-{year}.webp',
                                         'values': f'pilot-si-{year}.bin.gz', 'scenes': scenes, 'failed': failures,
                                         'counts': np.bincount(classes[kept], minlength=len(COLORS)).tolist(),
                                         'croplandPixels': int(crop.sum()), 'clearPixels': int(valid.sum())})
        print(f'东营 {year} 年，{len(scenes)} 景，满足低植被和质量条件的耕地像元 {int(kept.sum()):,}', flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('part', choices=('province', 'pilot'))
    parser.add_argument('--output', type=Path, default=ROOT/'frontend/public/landsat')
    parser.add_argument('--cache', type=Path, required=True)
    parser.add_argument('--workers', type=int, default=6)
    parser.add_argument('--years', type=int, nargs='+', default=list(range(2015, 2025)))
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    args.cache.mkdir(parents=True, exist_ok=True)
    gdal.UseExceptions()
    gdal.SetConfigOption('GDAL_PAM_ENABLED', 'NO')
    if args.part == 'province':
        province(args.output, args.cache, args.workers)
    else:
        pilot(args.output, args.cache, args.workers, args.years)


if __name__ == '__main__':
    main()

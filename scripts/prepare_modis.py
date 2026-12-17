#!/usr/bin/env python3
"""用山东 MODIS 反射率和质量标记离线计算春季 NDVI 及地图统计。"""
import argparse
import gzip
import json
from pathlib import Path

import numpy as np
from osgeo import gdal

from download_modis import province_window
from prepare_remote_data import BOUNDS, COLS, ROWS, GRID_KEY, YEARS

ROOT = Path(__file__).resolve().parents[1]
LEVELS = [('NDVI_LOW', '低于 0.2', '#b58a56'), ('NDVI_02', '0.2 至 <0.4', '#d6ca80'),
          ('NDVI_04', '0.4 至 <0.6', '#94bd77'), ('NDVI_HIGH', '0.6 及以上', '#297453'),
          ('NO_OBSERVATION', '观测不足', '#a8adb3')]
NODATA = -9999


def grid_areas(path):
    with gzip.open(path, 'rb') as stream:
        size = int.from_bytes(stream.read(4), 'little')
        header = json.loads(stream.read(size))
        if (header['gridKey'], header['rows'], header['columns']) != (GRID_KEY, ROWS, COLS):
            raise ValueError('耕地网格版本不匹配')
        return np.frombuffer(stream.read(ROWS*COLS*4), dtype='<u4').reshape(ROWS, COLS)


def aggregate(source, values, missing=None):
    with gdal.GetDriverByName('MEM').Create('', source.RasterXSize, source.RasterYSize, 1, gdal.GDT_Float32) as raster:
        raster.SetGeoTransform(source.GetGeoTransform())
        raster.SetProjection(source.GetProjection())
        band = raster.GetRasterBand(1)
        if missing is not None:
            band.SetNoDataValue(missing)
        band.WriteArray(values)
        return gdal.Warp('', raster, format='MEM', dstSRS='EPSG:4326', outputBounds=BOUNDS,
                         width=COLS, height=ROWS, resampleAlg='average', errorThreshold=0, dstNodata=NODATA)


def process(item, data, assets, areas):
    year = item['year']
    sensors = {key: gdal.Open(str(data/'modis'/str(year)/(key+'.tif'))) for key in item['assets']}
    reference = sensors['sur_refl_b01']
    province_window(reference, padding=0, boundary=data/'shandong.geojson')
    for raster in sensors.values():
        if (raster.GetGeoTransform() != reference.GetGeoTransform() or
                (raster.RasterXSize, raster.RasterYSize) != (reference.RasterXSize, reference.RasterYSize) or
                not raster.GetSpatialRef().IsSame(reference.GetSpatialRef()) or
                raster.GetMetadataItem('LOCALGRANULEID') != item['id']+'.hdf'):
            raise ValueError(f'{year} 来源或像元坐标未对齐')
    red = reference.ReadAsArray().astype(np.int32)
    nir = sensors['sur_refl_b02'].ReadAsArray().astype(np.int32)
    state = sensors['sur_refl_state_500m'].ReadAsArray().astype(np.uint16)
    qc = sensors['sur_refl_qc_500m'].ReadAsArray().astype(np.uint32)
    # 云、云影、卷云、邻云、火点、积雪及高气溶胶剔除，两个反射率波段均取最高质量。
    flags = 0b111 | (3 << 8) | (15 << 10) | (1 << 15)
    clear = ((state & flags) == 0) & (((state >> 6) & 3) != 3)
    valid = (clear & ((qc & 3) <= 1) & (((qc >> 2) & 255) == 0)
             & (red >= 0) & (red <= 10000) & (nir >= 0) & (nir <= 10000) & (red + nir > 0))
    native = np.full(red.shape, NODATA, dtype=np.float32)
    np.divide(nir-red, nir+red, out=native, where=valid)
    averaged = aggregate(reference, native, NODATA)
    values = averaged.ReadAsArray()
    fraction = aggregate(reference, valid).ReadAsArray()
    crop = areas > 0
    usable = crop & (fraction >= .5) & (values != NODATA)
    values[~usable] = NODATA
    averaged.GetRasterBand(1).WriteArray(values)
    averaged.GetRasterBand(1).SetDescription('NDVI')
    raster_path = data/'ndvi'/f'NDVI_{year}.tif'
    raster_path.parent.mkdir(exist_ok=True)
    averaged.SetMetadata(dict(PRODUCT=item['id'], START_DATE=item['start'], END_DATE=item['end']))
    with gdal.Translate(str(raster_path), averaged, creationOptions=['COMPRESS=DEFLATE', 'PREDICTOR=3']) as output:
        if not np.array_equal(output.ReadAsArray(), values):
            raise IOError('NDVI 写入失败')
    codes = np.zeros(areas.shape, dtype=np.uint8)
    codes[crop] = len(LEVELS)
    codes[usable] = 1 + np.searchsorted(np.array([.2, .4, .6], dtype=np.float32), values[usable], side='right')
    total = int(areas.sum())
    stats = []
    for code, (grade, label, color) in enumerate(LEVELS, 1):
        area = int(areas[codes == code].sum())
        stats.append(dict(code=code, grade=grade, label=label, color=color, mapOpacity=1,
                          areaHa=area/10000, percent=round(100*area/total, 1)))
    snapshot = dict(year=year, start=item['start'], end=item['end'], sourceId=item['id'],
                    gridKey=GRID_KEY, gradeCodes=(codes+48).tobytes().decode('ascii'),
                    totalAreaHa=total/10000, stats=stats)
    (assets/f'{year}.json').write_text(json.dumps(snapshot, ensure_ascii=False, separators=(',', ':')))
    print(year, item['start'], item['end'], '有效网格', int(usable.sum()), '/', int(crop.sum()), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data', type=Path, default=ROOT/'data/shandong')
    parser.add_argument('--public', type=Path, default=ROOT/'frontend/public')
    args = parser.parse_args()
    gdal.UseExceptions()
    areas = grid_areas(args.public/'spatial/cropland.bin.gz')
    items = json.loads((args.data/'modis/sources.json').read_text())
    if [item['year'] for item in items] != list(YEARS):
        raise ValueError('需要 2015–2024 完整年份清单')
    assets = args.public/'observations'
    assets.mkdir(parents=True, exist_ok=True)
    for item in items:
        process(item, args.data, assets, areas)


if __name__ == '__main__':
    main()

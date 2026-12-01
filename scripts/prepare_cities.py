"""将山东地市边界与已有耕地像元叠加，生成地图轮廓及各市的网格面积。"""
import gzip
import json
from pathlib import Path

import numpy as np
from osgeo import gdal, ogr


ROOT = Path(__file__).resolve().parents[1]
SPATIAL = ROOT / 'frontend/public/spatial'


def read_grid():
    with gzip.open(SPATIAL / 'cropland.bin.gz', 'rb') as source:
        grid = json.loads(source.read(int.from_bytes(source.read(4), 'little')))
        count = grid['rows'] * grid['columns']
        areas = np.frombuffer(source.read(count * 4), dtype='<u4')
        mask = np.frombuffer(source.read(), dtype='u1').reshape(grid['height'], grid['rowBytes'])
    return grid, areas, mask


def city_raster(grid):
    source = ogr.Open(str(ROOT / 'data/shandong/prefectures-2021.geojson'))
    layer = source.GetLayer(0)
    features = sorted(layer, key=lambda feature: feature.GetField('code'))
    codes = [feature.GetField('code') for feature in features]
    if len(set(codes)) != 16 or len(features) != 16 or layer.GetSpatialRef().GetAuthorityCode(None) != '4326':
        raise ValueError('输入须包含 WGS84 坐标下山东省的 16 个地市')
    raster = gdal.GetDriverByName('MEM').Create('', grid['width'], grid['height'], 1, gdal.GDT_Byte)
    raster.SetProjection(layer.GetSpatialRef().ExportToWkt())
    raster.SetGeoTransform((grid['x'], grid['dx'], 0, grid['y'], 0, grid['dy']))
    outlines = []
    for number, feature in enumerate(features, start=1):
        code, name = feature.GetField('code'), feature.GetField('name')
        layer.SetAttributeFilter(f"code = '{code}'")
        gdal.RasterizeLayer(raster, [1], layer, burn_values=[number])
        # 面积采用完整几何。网页描边单独简化到约一个耕地像元以内。
        geometry = feature.GetGeometryRef().SimplifyPreserveTopology(0.0004)
        outlines.append({'type': 'Feature', 'properties': {'code': code, 'name': name},
                         'geometry': json.loads(geometry.ExportToJson(options=['COORDINATE_PRECISION=6']))})
    return raster, outlines


def area_by_city(grid, mask, raster, count):
    cols = np.repeat(np.arange(grid['columns']), np.diff(grid['colStarts']))
    rows = np.repeat(np.arange(grid['rows']), np.diff(grid['rowStarts']))
    row_ha = np.asarray(grid['rowHa'])
    totals = np.zeros((count + 1, grid['rows'] * grid['columns']))
    for start in range(0, grid['height'], 256):
        stop = min(start + 256, grid['height'])
        city = raster.ReadAsArray(0, start, grid['width'], stop - start)
        y, x = np.nonzero(np.unpackbits(mask[start:stop], axis=1, count=grid['width'], bitorder='little'))
        owner = city[y, x]
        y += start
        np.add.at(totals, (owner, rows[y] * grid['columns'] + cols[x]), row_ha[y])
    return totals


def round_areas(parts, reference):
    # 按小数余数分配最后的万分之一公顷，每格各市和市界外之和等于已入库面积。
    scaled = parts * 10000
    units = np.floor(scaled).astype('int64')
    fractions = scaled - units
    left = reference.astype('int64') - units.sum(axis=0)
    if np.any(left < 0) or np.any(left > (parts > 0).sum(axis=0)):
        raise ValueError('地市面积与省级耕地权重不一致')
    for rank in range(left.max()):
        cells = np.flatnonzero(left > rank)
        winners = fractions[:, cells].argmax(axis=0)
        units[winners, cells] += 1
        fractions[winners, cells] = -1
    return units


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')


def main():
    gdal.UseExceptions()
    ogr.UseExceptions()
    grid, areas, mask = read_grid()
    raster, outlines = city_raster(grid)
    units = round_areas(area_by_city(grid, mask, raster, len(outlines)), areas)
    directory = SPATIAL / 'cities'
    directory.mkdir(exist_ok=True)
    for number, feature in enumerate(outlines, start=1):
        city = feature['properties']['code']
        indices = np.flatnonzero(units[number])
        write_json(directory / f'{city}.json', {'gridKey': grid['gridKey'], 'cityCode': city,
                   'indices': indices.tolist(), 'areaUnits': units[number, indices].tolist()})
    write_json(SPATIAL / 'cities.geojson', {'type': 'FeatureCollection', 'features': outlines})
    print(f'已生成 {len(outlines)} 市。市界覆盖 {units[1:].sum() / 10000:,.4f} 公顷，'
          f'省内市界外 {units[0].sum() / 10000:,.4f} 公顷。')


if __name__ == '__main__':
    main()

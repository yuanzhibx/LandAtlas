"""从 CTAmap 2021 年省级 GeoPackage 提取山东省界并更新周边底图。"""

import argparse
import json
from pathlib import Path

from osgeo import ogr

ROOT = Path(__file__).resolve().parents[1]
PROVINCES = {'130000', '320000', '340000', '370000', '410000'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help='CTAmap v2.0 的 T2021_province.gpkg')
    args = parser.parse_args()
    ogr.UseExceptions()
    dataset = ogr.Open(str(args.source))
    layer = dataset.GetLayerByName('T2021_province')
    if not layer or layer.GetSpatialRef().GetAuthorityCode(None) != '4326':
        raise ValueError('输入须为 WGS84 坐标下的 CTAmap 2021 年省级图层')
    provinces = {}
    for row in layer:
        code = row['省级码']
        if code not in PROVINCES:
            continue
        geometry = row.GetGeometryRef()
        if code in provinces or row['year'] != '2021' or not geometry.IsValid():
            raise ValueError(f'{code} 省级要素重复、年份有误或几何无效')
        provinces[code] = {'type': 'Feature', 'properties': {'name_zh': row['省'], 'code': code},
                           'geometry': json.loads(geometry.ExportToJson(options=['COORDINATE_PRECISION=8']))}
    if provinces.keys() != PROVINCES:
        raise ValueError('山东及其相邻四省的要素须齐全')

    boundary = ROOT / 'data/shandong/shandong.geojson'
    regional = ROOT / 'frontend/public/spatial/regional-basemap.geojson'
    backdrop = json.loads(regional.read_text(encoding='utf-8'))
    backdrop['name'] = 'regional-basemap'
    backdrop.pop('xy_coordinate_resolution', None)
    province_names = {feature['properties']['name_zh'] for feature in provinces.values()}
    # 山东的矢量轮廓由主地图绘制，周边省份采用同源坐标以免出现重叠的省界。
    backdrop['features'] = [feature for feature in backdrop['features']
                            if feature['properties']['name_zh'] not in province_names]
    backdrop['features'].extend(feature for code, feature in provinces.items() if code != '370000')
    for path, data in [(boundary, provinces['370000']), (regional, backdrop)]:
        path.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()

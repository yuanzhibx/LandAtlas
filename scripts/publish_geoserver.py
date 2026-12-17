#!/usr/bin/env python3
"""生成并通过 GeoServer REST 发布山东课程项目的 WMS 图层。"""

import argparse
import base64
import gzip
import json
import math
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from zipfile import ZIP_DEFLATED, ZipFile

import numpy as np
from osgeo import gdal

from prepare_remote_data import BOUNDS, COLS, GRID_KEY, ROWS, THRESHOLDS, YEARS, geographic_grid


ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / 'frontend/src/assets'
PUBLIC = ROOT / 'frontend/public'
DATA = ROOT / 'data/shandong'
ECE_COLORS = ('#508677', '#b6bd6a', '#db9a54', '#b85c59', '#80374a', '#a8adb3')
BORDER_STYLE = b'''<?xml version="1.0" encoding="UTF-8"?>
<StyledLayerDescriptor version="1.0.0" xmlns="http://www.opengis.net/sld"
 xmlns:ogc="http://www.opengis.net/ogc">
 <NamedLayer><Name>province_outline</Name><UserStyle><Title>Shandong outline</Title>
 <FeatureTypeStyle><Rule><LineSymbolizer><Stroke>
 <CssParameter name="stroke">#24483e</CssParameter>
 <CssParameter name="stroke-opacity">0.85</CssParameter>
 <CssParameter name="stroke-width">1.35</CssParameter>
 </Stroke></LineSymbolizer></Rule></FeatureTypeStyle>
 </UserStyle></NamedLayer>
</StyledLayerDescriptor>
'''


def write_geotiff(path, bands, transform):
    height, width = bands.shape[1:]
    with gdal.GetDriverByName('GTiff').Create(
        str(path), width, height, len(bands), gdal.GDT_Byte,
        options=['TILED=YES', 'COMPRESS=DEFLATE', 'PHOTOMETRIC=RGB'],
    ) as raster:
        raster.SetGeoTransform(transform)
        raster.SetProjection('EPSG:3857')
        interpretations = (gdal.GCI_RedBand, gdal.GCI_GreenBand, gdal.GCI_BlueBand, gdal.GCI_AlphaBand)
        for index, values in enumerate(bands, 1):
            band = raster.GetRasterBand(index)
            band.SetColorInterpretation(interpretations[index - 1])
            band.WriteArray(values)


def prepare_layers(output):
    with gzip.open(PUBLIC / 'spatial/cropland.bin.gz', 'rb') as stream:
        header = json.loads(stream.read(int.from_bytes(stream.read(4), 'little')))
        if (header['gridKey'], header['columns'], header['rows']) != (GRID_KEY, COLS, ROWS):
            raise ValueError('耕地面积文件与 ECe 网格不匹配')
        crop = np.frombuffer(stream.read(ROWS * COLS * 4), dtype='<u4').reshape(ROWS, COLS) > 0

    with gdal.Open(str(ASSETS / 'shandong-cropland-mask.png')) as raster:
        alpha = raster.GetRasterBand(raster.RasterCount).ReadAsArray()
    height, width = alpha.shape
    west, south, east, north = BOUNDS
    radius = 6378137
    mercator = lambda lat: radius * math.asinh(math.tan(math.radians(lat)))
    top, bottom = mercator(north), mercator(south)
    left, right = radius * math.radians(west), radius * math.radians(east)
    transform = (left, (right - left) / width, 0, top, 0, (bottom - top) / height)
    # 与前端的栅格边缘取整一致，保持着色与耕地掩膜重合。
    x_edges = np.floor(np.arange(COLS + 1) * width / COLS + .5).astype(int)
    ys = np.linspace(north, south, ROWS + 1)
    y_edges = np.array([math.floor((top - mercator(y)) / (top - bottom) * height + .5) for y in ys])
    widths = np.diff(x_edges)
    heights = np.diff(y_edges)

    with gdal.Open(str(ASSETS / 'shandong-cover.png')) as raster:
        write_geotiff(output / 'land_cover.tif', raster.ReadAsArray(), transform)

    def write_theme(name, codes, colors):
        colors = [bytes.fromhex(color[1:]) for color in colors]
        palette = np.frombuffer(b'\0\0\0' + b''.join(colors), dtype=np.uint8).reshape(-1, 3)
        pixels = np.repeat(np.repeat(codes, heights, axis=0), widths, axis=1)
        rgb = palette[pixels].transpose(2, 0, 1)
        masked_alpha = np.where(pixels != 0, alpha, 0).astype(np.uint8)
        write_geotiff(output / f'{name}.tif', np.concatenate((rgb, masked_alpha[None])), transform)

    for year in YEARS:
        with gdal.Open(str(DATA / 'ece' / f'ECe_{year}.tif')) as source:
            with gdal.Translate('', source, format='VRT', projWin=(west, north, east, south)) as raster:
                bounds_grid = (west, (east - west) / COLS, 0, north, 0, (south - north) / ROWS)
                if not np.allclose(geographic_grid(raster), bounds_grid, rtol=0, atol=1e-8):
                    raise ValueError(f'{year} 年 ECe 栅格与展示网格不匹配')
                raw = raster.ReadAsArray()
                nodata = raster.GetRasterBand(1).GetNoDataValue()
        ece = np.where(crop, np.where(raw == nodata, 6, np.searchsorted(THRESHOLDS, raw, side='right') + 1), 0)
        write_theme(f'ece_{year}', ece, ECE_COLORS)

        observation = json.loads((PUBLIC / 'observations' / f'{year}.json').read_text(encoding='utf-8'))
        if observation['gridKey'] != GRID_KEY or observation['year'] != year:
            raise ValueError(f'{year} 年 NDVI 图层与展示网格不匹配')
        ndvi = (np.frombuffer(observation['gradeCodes'].encode('ascii'), dtype=np.uint8) - ord('0')).reshape(ROWS, COLS)
        write_theme(f'ndvi_{year}', ndvi, [entry['color'] for entry in observation['stats']])

    with gdal.VectorTranslate(str(output / 'province.shp'), str(DATA / 'shandong.geojson'),
                              format='ESRI Shapefile', layerName='province', dstSRS='EPSG:4326',
                              layerCreationOptions=['ENCODING=UTF-8']):
        pass
    with ZipFile(output / 'province.zip', 'w', compression=ZIP_DEFLATED) as archive:
        for file in sorted(output.glob('province.*')):
            if file.suffix != '.zip':
                archive.write(file, file.name)


def publish_layers(output, url, workspace, user, password):
    authorization = base64.b64encode(f'{user}:{password}'.encode()).decode('ascii')

    def request(path, method='GET', content=None, mime='application/json', allow_missing=False):
        headers = {'Authorization': 'Basic ' + authorization, 'Content-Type': mime}
        req = Request(url.rstrip('/') + '/rest/' + path, content, headers, method=method)
        try:
            with urlopen(req, timeout=60) as response:
                return response.read()
        except HTTPError as error:
            if allow_missing and error.code == 404:
                return None
            detail = error.read().decode(errors='replace').strip()
            raise RuntimeError(f'{method} {path} 返回 HTTP {error.code}：{detail[:300]}') from None

    def json_data(content):
        return json.dumps(content).encode()

    if request(f'workspaces/{workspace}.json', allow_missing=True) is None:
        request('workspaces', 'POST', json_data({'workspace': {'name': workspace}}))

    prefix = f'workspaces/{workspace}/'
    for name in ['land_cover', *(f'{kind}_{year}' for year in YEARS for kind in ('ece', 'ndvi'))]:
        file = output / f'{name}.tif'
        request(f'{prefix}coveragestores/{name}/file.geotiff', 'PUT', file.read_bytes(), 'image/tiff')
        print(f'已发布 {workspace}:{name}', flush=True)

    request(prefix + 'datastores/province/file.shp', 'PUT', (output / 'province.zip').read_bytes(), 'application/zip')
    style_path = prefix + 'styles/province_outline'
    style_type = 'application/vnd.ogc.sld+xml'
    if request(style_path + '.json', allow_missing=True) is None:
        request(prefix + 'styles?name=province_outline', 'POST', BORDER_STYLE, style_type)
    else:
        request(style_path, 'PUT', BORDER_STYLE, style_type)
    request(f'layers/{workspace}:province', 'PUT',
            json_data({'layer': {'defaultStyle': {'name': 'province_outline', 'workspace': workspace}}}))
    print(f'已发布 {workspace}:province', flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default='http://127.0.0.1:8081/geoserver')
    parser.add_argument('--workspace', default='salinity_v2')
    parser.add_argument('--output', type=Path, help='保留生成的 GeoTIFF 和省界压缩包')
    parser.add_argument('--prepare-only', action='store_true', help='仅生成文件，需要同时指定 --output')
    args = parser.parse_args()
    if args.prepare_only and not args.output:
        parser.error('--prepare-only 需要同时指定 --output')
    user = os.environ.get('GEOSERVER_USER', 'admin')
    password = os.environ.get('GEOSERVER_PASSWORD')
    if not args.prepare_only and not password:
        parser.error('设置 GEOSERVER_PASSWORD 后再发布')

    gdal.UseExceptions()
    with TemporaryDirectory(prefix='salinity-geoserver-') as temporary:
        output = args.output or Path(temporary)
        output.mkdir(parents=True, exist_ok=True)
        prepare_layers(output)
        if not args.prepare_only:
            publish_layers(output, args.url, args.workspace, user, password)


if __name__ == '__main__':
    main()

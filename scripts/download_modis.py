#!/usr/bin/env python3
"""下载覆盖山东的十期 Terra MOD09A1，按原投影裁切波段和质量标记。"""
import argparse
import concurrent.futures as futures
import datetime as dt
import hashlib
from http.client import IncompleteRead
import json
import math
import os
from pathlib import Path
import tempfile
import time
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from osgeo import gdal, osr, ogr

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'data/shandong'
API = 'https://planetarycomputer.microsoft.com/api'
BANDS = ('sur_refl_b01', 'sur_refl_b02', 'sur_refl_state_500m', 'sur_refl_qc_500m')


def read_url(url, headers=None, byte_range=None):
    for attempt in range(5):
        try:
            with urlopen(Request(url, headers=headers or {}), timeout=35) as response:
                if byte_range:
                    first, last = byte_range
                    expected = f'bytes {first}-{last}/'
                    if response.status != 206 or not response.headers.get('Content-Range', '').startswith(expected):
                        raise ValueError('服务端返回的字节范围不匹配')
                data = response.read()
                if byte_range and len(data) != last - first + 1:
                    raise IOError('下载不完整')
                return data
        except (OSError, ValueError, IncompleteRead):
            if attempt == 4:
                raise
            time.sleep(2 ** attempt)


def query_item(year):
    date = dt.date(year, 1, 1) + dt.timedelta(days=112)
    params = dict(collections='modis-09A1-061', bbox='117,36,117.01,36.01',
                  datetime=f'{date}T12:00:00Z', limit=20)
    items = json.loads(read_url(API + '/stac/v1/search?' + urlencode(params)))['features']
    item, = [i for i in items if i['id'].startswith(f'MOD09A1.A{year}113.h27v05.061.')]
    return dict(year=year, id=item['id'], start=item['properties']['start_datetime'][:10],
                end=item['properties']['end_datetime'][:10], assets={b: item['assets'][b]['href'] for b in BANDS})


def read_range(url, first, last):
    return read_url(url, {'Range': f'bytes={first}-{last}'}, (first, last))


def province_window(ds, padding=8, boundary=DATA/'shandong.geojson'):
    layer = ogr.Open(str(boundary))
    feature = layer.GetLayer(0).GetNextFeature()
    geom = feature.GetGeometryRef().Clone()
    src = osr.SpatialReference()
    src.ImportFromEPSG(4326)
    src.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    geom.Segmentize(.02)
    geom.Transform(osr.CoordinateTransformation(src, ds.GetSpatialRef()))
    west, east, south, north = geom.GetEnvelope()
    x, dx, _, y, _, dy = ds.GetGeoTransform()
    left, right = math.floor((west-x)/dx)-padding, math.ceil((east-x)/dx)+padding
    top, bottom = math.floor((north-y)/dy)-padding, math.ceil((south-y)/dy)+padding
    if not (0 <= left < right <= ds.RasterXSize and 0 <= top < bottom <= ds.RasterYSize):
        raise ValueError('源瓦片未完全覆盖山东省界')
    return left, top, right-left, bottom-top


def fetch_band(item, band, token, workers, directory):
    url = item['assets'][band] + '?' + token
    target = directory / str(item['year']) / (band + '.tif')
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists():
        existing = gdal.Open(str(target))
        if existing.GetMetadataItem('LOCALGRANULEID') == item['id'] + '.hdf':
            try:
                province_window(existing, padding=0)
            except ValueError:
                pass
            else:
                existing.ReadAsArray()
                return
    # COG 的块索引位于文件头，只传输原分辨率下与省域相交的窗口所需块。
    with tempfile.TemporaryDirectory() as temp:
        sparse = Path(temp) / 'source.tif'
        sparse.write_bytes(read_range(url, 0, 65535))
        source = gdal.Open(str(sparse))
        if source.GetMetadataItem('LOCALGRANULEID') != item['id'] + '.hdf':
            raise ValueError('瓦片标识与元数据不符')
        left, top, w, h = province_window(source)
        rb = source.GetRasterBand(1)
        bw, bh = rb.GetBlockSize()
        segments = []
        for by in range(top//bh, (top+h-1)//bh+1):
            for bx in range(left//bw, (left+w-1)//bw+1):
                start = int(rb.GetMetadataItem(f'BLOCK_OFFSET_{bx}_{by}', 'TIFF'))
                size = int(rb.GetMetadataItem(f'BLOCK_SIZE_{bx}_{by}', 'TIFF'))
                for pos in range(start, start+size, 196608):
                    segments.append((pos, min(pos+196608, start+size)-1))
        with sparse.open('r+b') as out:
            tasks = {workers.submit(read_range, url, a, b): a for a, b in segments}
            for task in futures.as_completed(tasks):
                out.seek(tasks[task])
                out.write(task.result())
        source = None
        partial = target.with_suffix('.part.tif')
        with gdal.Translate(str(partial), str(sparse), srcWin=(left, top, w, h),
                            creationOptions=['COMPRESS=DEFLATE', 'TILED=YES']) as clipped:
            clipped.ReadAsArray()
        os.replace(partial, target)
        print(item['year'], band, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=DATA/'modis')
    args = parser.parse_args()
    gdal.UseExceptions()
    with futures.ThreadPoolExecutor(max_workers=6) as pool:
        items = list(pool.map(query_item, range(2015, 2025)))
    token = json.loads(read_url(API+'/sas/v1/token/modiseuwest/modis-061-cogs'))['token']
    args.output.mkdir(parents=True, exist_ok=True)
    with futures.ThreadPoolExecutor(max_workers=24) as workers, futures.ThreadPoolExecutor(max_workers=8) as bands:
        tasks = [bands.submit(fetch_band, item, band, token, workers, args.output) for item in items for band in BANDS]
        for task in futures.as_completed(tasks):
            task.result()
    for item in items:
        item['sha256'] = {b: hashlib.sha256((args.output/str(item['year'])/(b+'.tif')).read_bytes()).hexdigest() for b in BANDS}
    (args.output/'sources.json').write_text(json.dumps(items, ensure_ascii=False, indent=2)+'\n')


if __name__ == '__main__':
    main()

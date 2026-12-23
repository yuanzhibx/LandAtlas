"""从已获授权的 Earth Engine 分块准备钢城区或莱芜区 Sentinel-2 课堂数据。"""

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
import os
from pathlib import Path
import time
from types import SimpleNamespace

import ee
from google.oauth2.credentials import Credentials
import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.features import geometry_mask
from rasterio.transform import from_origin
from rasterio.warp import transform_geom

from . import engine
from .gangcheng import DISTRICTS, NODATA, YEARS, check_plan, directory, period, plan
from .transport import EarthTransport

BLOCK = 640


def retry(fn, name):
    for attempt in range(5):
        try:
            return fn()
        except (ee.EEException, ConnectionError, TimeoutError, OSError, ValueError) as e:
            print(name, type(e).__name__, "重试", attempt + 1, flush=True)
            if attempt == 4:
                raise
            time.sleep(2**attempt)


def read(image, g, x, y, folder):
    w, h = min(BLOCK, g["w"] - x), min(BLOCK, g["h"] - y)
    part = folder / f"{x}_{y}.npy"
    if part.exists():
        try:
            a = np.load(part, allow_pickle=False)
            if a.shape == (6, h, w) and a.dtype == np.int16:
                return x, y, a
        except (OSError, ValueError, EOFError):
            pass
    # 每块使用同一原点和像元网格，不在块边界重新计算投影或单独选择景号。
    def fetch():
        raw = ee.data.computePixels({
            "expression": image, "fileFormat": "NUMPY_NDARRAY", "bandIds": engine.BANDS,
            "grid": {
                "dimensions": {"width": w, "height": h}, "crsCode": "EPSG:32650",
                "affineTransform": {"scaleX": 10, "scaleY": -10, "translateX": g["x"] + x * 10,
                                    "translateY": g["y"] - y * 10, "shearX": 0, "shearY": 0},
            },
        })
        a = np.stack([raw[b] for b in engine.BANDS])
        if a.shape != (6, h, w) or a.dtype != np.int16:
            raise ValueError("影像块网格或数据类型不符")
        return a

    a = retry(fetch, part.name)
    tmp = part.with_suffix(".tmp")
    with tmp.open("wb") as f:
        np.save(f, a, allow_pickle=False)
    tmp.replace(part)
    return x, y, a


def prepare(year, work, pool, region):
    g = check_plan(work, region)
    root = directory(region)
    p = period(year)
    dest = root / f"S2_{year}.tif"
    if dest.is_file():
        print(year, "已有成品，跳过", flush=True)
        return
    folder = root / f".parts_{year}"
    folder.mkdir(parents=True, exist_ok=True)
    manifest = folder / "scenes.json"
    # 只向 GEE 提交外接矩形。县界在本机按像元中心裁剪，标注不进入下载流程。
    west, south, east, north = g["bounds"]
    box = SimpleNamespace(area={"type": "Polygon", "coordinates": [[
        [west, south], [east, south], [east, north], [west, north], [west, south]
    ]]})
    if manifest.is_file():
        items = json.loads(manifest.read_text())
    else:
        items = retry(lambda: engine.scenes(box, p), year)
        manifest.write_text(json.dumps(items, indent=2))
    print(year, len(items), "景，开始合成", flush=True)
    col = ee.ImageCollection.fromImages([ee.Image(item["id"]) for item in items])
    # 可见光及近红外保留 10 米，两个短波红外用最近邻对齐；每个像元只用未被掩膜的观测。
    image = (col.map(lambda im: engine.reflectance(im, p)).median().multiply(10000)
             .round().clamp(0, 32767).toInt16().unmask(NODATA, False))
    affine = from_origin(g["x"], g["y"], 10, 10)
    inside = geometry_mask([transform_geom(4326, 32650, work.area)], out_shape=(g["h"], g["w"]),
                           transform=affine, invert=True)
    a = np.full((6, g["h"], g["w"]), NODATA, dtype="int16")
    tasks = [pool.submit(read, image, g, x, y, folder)
             for y in range(0, g["h"], BLOCK) for x in range(0, g["w"], BLOCK)
             if inside[y:y+BLOCK, x:x+BLOCK].any()]
    for i, task in enumerate(as_completed(tasks), 1):
        x, y, chunk = task.result()
        a[:, y:y+BLOCK, x:x+BLOCK] = chunk
        print(time.strftime("%T"), year, f"{i}/{len(tasks)}", flush=True)
    a[:, ~inside] = NODATA
    valid = (a != NODATA).all(axis=0)
    a[:, ~valid] = NODATA
    coverage = valid.sum() / inside.sum()
    if coverage < 0.95 or any(not a[i, valid].any() for i in range(6)):
        raise ValueError(f"{year} 年覆盖率过低或波段为空，请检查影像")
    tmp = dest.with_suffix(".tmp")
    with rasterio.open(tmp, "w", driver="GTiff", crs="EPSG:32650", transform=affine,
                       count=6, width=g["w"], height=g["h"], dtype="int16", nodata=NODATA,
                       tiled=True, blockxsize=256, blockysize=256, compress="deflate", predictor=2) as ds:
        ds.write(a)
        ds.descriptions = tuple(engine.BANDS)
        ds.update_tags(year=year, sensor="S2", district=DISTRICTS[region][0], start=str(p.start), end=str(p.end),
                       cloud=p.cloud, composite=p.composite, dataset=engine.SENSORS["S2"], scale_factor=0.0001,
                       valid=int(valid.sum()), inside=int(inside.sum()), items=json.dumps(items))
        ds.build_overviews([2, 4, 8, 16], Resampling.average)
    with rasterio.open(tmp) as ds:
        if not np.array_equal(ds.read(), a):
            raise ValueError("重新读取影像时数据不一致")
    tmp.replace(dest)
    for part in folder.glob("*.npy"):
        part.unlink()
    print(year, "完成", dest.stat().st_size, "字节", round(coverage * 100, 4), "%", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True)
    parser.add_argument("--workers", type=int, choices=range(1, 9), default=5)
    parser.add_argument("--region", choices=DISTRICTS, default="gangcheng")
    parser.add_argument("--years", type=int, nargs="+", choices=YEARS)
    args = parser.parse_args()
    years = DISTRICTS[args.region][2]
    if args.years and not set(args.years) <= set(years):
        parser.error("选择的年份不在该地区准备范围内。")
    home = Path(os.getenv("LANDATLAS_HOME", Path.home() / ".landatlas"))
    os.environ["HOME"] = str(home / "google")
    if not Path(ee.oauth.get_credentials_path()).is_file():
        parser.error("请先在 LandAtlas 中连接 GEE。")
    credentials = Credentials(None, **ee.oauth.get_credentials_arguments())
    ee.data.setMaxRetries(2)
    retry(lambda: ee.Initialize(credentials=credentials, project=args.project, http_transport=EarthTransport()), "初始化")
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        for y in args.years or years:
            prepare(y, plan(args.region), pool, args.region)

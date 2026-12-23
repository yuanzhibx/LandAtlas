"""按需制作供课堂定位的山东年度卫星概览。只取显示用的四个波段，不下载原始影像。"""

import argparse
import os
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace

import ee
import numpy as np
import rasterio
from google.oauth2.credentials import Credentials
from rasterio.transform import from_origin

from .engine import SENSORS, reflectance
from .reference import ROOT
from .transport import EarthTransport

# 固定显示范围，给省界四周留白。概览的像元是投影坐标单位，不能用于量算或训练。
WIDTH, HEIGHT = 2048, 1344
BLOCK_W, BLOCK_H = 512, 448
WEST, NORTH, STEP = 12710000, 4694000, 500
BANDS = ("nir", "red", "green", "blue")


def block(year, x, y):
    # 先根据每个小块的地理范围过滤轨道，避免在服务端建立全球集合的中位数运算。
    west, north = WEST + STEP * x, NORTH - STEP * y
    width, height = BLOCK_W, BLOCK_H
    bounds = ee.Geometry.Rectangle(
        [west, north - height * STEP, west + width * STEP, north], "EPSG:3857", False
    )
    sensor = "L8" if year < 2022 else "L9"
    period = SimpleNamespace(sensor=sensor)
    collection = (
        ee.ImageCollection(SENSORS[sensor])
        .filterBounds(bounds)
        .filterDate(f"{year}-04-01", f"{year}-07-01")
        .filter(ee.Filter.lte("CLOUD_COVER", 80))
        .map(lambda im: reflectance(im, period).select(list(BANDS)))
    )
    # 从云端只读取显示网格上的合成结果。0 留给缺测，1 至 255 代表拉伸后的亮度。
    image = (
        collection.median().unitScale(0.01, 0.30).clamp(0, 1)
        .pow(0.75).multiply(254).add(1).toUint8().unmask(0, False)
    )
    data = ee.data.computePixels({
        "expression": image,
        "fileFormat": "NUMPY_NDARRAY",
        "bandIds": list(BANDS),
        "grid": {
            "dimensions": {"width": width, "height": height},
            "crsCode": "EPSG:3857",
            "affineTransform": {
                "scaleX": STEP, "scaleY": -STEP, "translateX": west, "translateY": north,
                "shearX": 0, "shearY": 0,
            },
        },
    })
    print(year, x, y, "已读取", flush=True)
    return x, y, data


def read_block(year, x, y, folder):
    # 断网后仅重试未成功的小块，所有块通过后才替换原来的概览。
    part = folder / f".overview-{year}-{x}-{y}.npy"
    if part.exists():
        try:
            cached = np.load(part, allow_pickle=False)
            if cached.shape == (BLOCK_H, BLOCK_W) and cached.dtype.names == BANDS:
                return x, y, cached
        except (OSError, ValueError, EOFError):
            pass
    for attempt in range(4):
        try:
            _, _, pixels = block(year, x, y)
            break
        except (ConnectionError, TimeoutError, ee.EEException):
            if attempt == 3:
                raise
            print(year, x, y, "重试", attempt + 1, flush=True)
            time.sleep(2 ** attempt)
    with part.with_suffix(".tmp").open("wb") as f:
        np.save(f, pixels, allow_pickle=False)
    part.with_suffix(".tmp").replace(part)
    return x, y, pixels


def prepare(year: int, folder: Path):
    folder.mkdir(exist_ok=True, parents=True)
    sensor = "L8" if year < 2022 else "L9"
    data = np.zeros((HEIGHT, WIDTH), dtype=[(name, "u1") for name in BANDS])
    with ThreadPoolExecutor(max_workers=3) as pool:
        tasks = [
            pool.submit(read_block, year, x, y, folder)
            for y in range(0, HEIGHT, BLOCK_H)
            for x in range(0, WIDTH, BLOCK_W)
        ]
        for future in tasks:
            x, y, pixels = future.result()
            data[y:y + BLOCK_H, x:x + BLOCK_W] = pixels
    if not np.any(data["red"]):
        raise ValueError(f"{year} 年的概览无有效影像。")
    path = folder / f"山东_{year}.tif"
    tmp = path.with_suffix(".tmp")
    with rasterio.open(
        tmp, "w", driver="GTiff", crs="EPSG:3857", count=4,
        width=WIDTH, height=HEIGHT, dtype="uint8", nodata=0,
        transform=from_origin(WEST, NORTH, STEP, STEP), tiled=True, compress="deflate",
    ) as dst:
        for i, band in enumerate(BANDS, 1):
            dst.write(data[band], i)
            dst.set_band_description(i, band)
        dst.update_tags(year=year, sensor=sensor, dataset=SENSORS[sensor], period="04-06", composite="median")
    tmp.replace(path)
    for part in folder.glob(f".overview-{year}-*-*.npy"):
        part.unlink()
    print(year, sensor, path.stat().st_size, "字节，非空比例", round(np.mean(data["red"] > 0), 4), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True)
    parser.add_argument("years", type=int, choices=range(2020, 2026), nargs="+")
    args = parser.parse_args()
    # 此命令单独使用已有授权，不初始化应用的任务队列，也不触碰正在运行的分类。
    home = Path(os.getenv("LANDATLAS_HOME", Path.home() / ".landatlas"))
    os.environ["HOME"] = str(home / "google")
    if not Path(ee.oauth.get_credentials_path()).is_file():
        parser.error("请先在本机应用中连接 GEE。")
    credentials = Credentials(None, **ee.oauth.get_credentials_arguments())
    ee.data.setMaxRetries(2)
    ee.Initialize(credentials=credentials, project=args.project, http_transport=EarthTransport())
    for year in dict.fromkeys(args.years):
        prepare(year, ROOT / "reference")

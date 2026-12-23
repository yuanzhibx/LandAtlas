"""本机已有的定位底图与行政区。无须 Google 授权，不参与 GEE 训练和验证。"""

import json
import math
from functools import lru_cache
from pathlib import Path
from typing import Literal

import numpy as np
import rasterio
from fastapi import APIRouter, Response
from pydantic import Field
from rasterio.features import geometry_mask
from rasterio.io import MemoryFile
from rasterio.transform import from_bounds, from_origin
from rasterio.vrt import WarpedVRT
from rasterio.warp import reproject, transform_bounds, transform_geom
from shapely import transform, union_all
from shapely.geometry import mapping, shape

from .schema import Model, Plan, grid, projection, require

ROOT = Path(__file__).resolve().parents[1] / "lubei.local"
router = APIRouter(prefix="/api/reference")
LAYER = Literal["clcd", "true", "false", "rgb", "nir", "s2rgb", "s2nir"]
SCENES = {2020: "Landsat 8 · 2020-04-22", 2025: "Landsat 9 · 2025-04-28"}


def path_for(layer, year, region="gangcheng"):
    if layer in ("s2rgb", "s2nir"):
        require(region in ("gangcheng", "laiwu"), "该地区暂无本机多光谱影像。")
        return ROOT / region / f"S2_{year}.tif"
    if layer == "clcd":
        return ROOT / "Shandong" / f"CLCD_v01_{year}_albert_shandong.tif"
    if layer in ("rgb", "nir"):
        return ROOT / "reference" / f"山东_{year}.tif"
    return ROOT / "reference" / f"无棣_{year}.tif"


@router.get("")
def catalog():
    scenes = {}
    warnings = []
    # 单景损坏不能让全部地区选择和其他年份的参考图一起消失。
    for year, name in SCENES.items():
        path = path_for("true", year)
        if not path.is_file():
            continue
        try:
            with rasterio.open(path) as src:
                if src.crs and src.descriptions[:4] == ("nir", "red", "green", "blue"):
                    scenes[year] = {
                        "name": name,
                        "bounds": transform_bounds(src.crs, 4326, *src.bounds),
                        "practice": src.descriptions == ("nir", "red", "green", "blue", "swir1", "swir2"),
                    }
                    continue
        except rasterio.errors.RasterioError:
            pass
        warnings.append(f"{year} 年本机影像无法读取，已跳过。请检查练习文件和波段顺序。")
    # 省域概览是单独的显示产品。核对年份、波段和投影，拒绝用单波段分类图充当影像。
    overviews = {}
    for year in range(2020, 2026):
        path = path_for("rgb", year)
        if not path.is_file():
            continue
        try:
            with rasterio.open(path) as src:
                tags = src.tags()
                if (src.crs and src.descriptions == ("nir", "red", "green", "blue")
                        and src.dtypes == ("uint8",) * 4 and src.nodata == 0
                        and tags.get("year") == str(year) and tags.get("sensor") in ("L8", "L9")
                        and tags.get("period") == "04-06" and tags.get("composite") == "median"):
                    overviews[year] = {
                        "name": f"Landsat {tags['sensor'][1]} · {year} 年 4–6 月",
                        "bounds": transform_bounds(src.crs, 4326, *src.bounds),
                    }
                    continue
        except rasterio.errors.RasterioError:
            pass
        warnings.append(f"{year} 年卫星概览不可用，请检查概览文件，或连接 GEE 获取影像。")
    clcd = [year for year in range(2000, 2026) if path_for("clcd", year).is_file()]
    try:
        regions = districts()
    except (OSError, ValueError, KeyError, TypeError):
        regions = {"counties": []}
        warnings.append("县界文件不完整，地区选择暂不可用。可导入面状 GeoJSON。")
    gangcheng = [y for y in range(2020, 2026) if path_for("s2rgb", y).is_file()]
    laiwu = [y for y in (2020, 2025) if path_for("s2rgb", y, "laiwu").is_file()]
    return dict(scenes=scenes, overviews=overviews, clcd=clcd, warnings=warnings,
                gangcheng=gangcheng, laiwu=laiwu, **regions)


@lru_cache(maxsize=256)
def render(layer, year, z, x, y, region="gangcheng"):
    # 同一年的相邻县区可能共用瓦片坐标，缓存键必须包含行政区。
    return render_file(path_for(layer, year, region), year, layer, z, x, y)


def render_file(path, year, layer, z, x, y, classes=None):
    # 只读当前视野的瓦片，最近邻保留分类编码。真彩色依次为红、绿、蓝。
    edge = 20037508.342789244
    span = edge * 2 / 2**z
    west, north = x * span - edge, edge - y * span
    affine = from_bounds(west, north - span, west + span, north, 256, 256)
    with (
        rasterio.open(path) as src,
        WarpedVRT(
            src,
            crs="EPSG:3857",
            transform=affine,
            width=256,
            height=256,
        ) as vrt,
    ):
        if classes is not None:
            # 本机成果按原始编码取色，区外和缺测保持透明，不能按字典位置重新编号。
            values = vrt.read(1)
            palette = np.zeros((65536, 3), dtype="uint8")
            for c in classes:
                palette[c["code"]] = list(bytes.fromhex(c["color"][1:]))
            rgb = palette[values].transpose(2, 0, 1)
            valid = values != 0
        elif layer == "clcd":
            values = vrt.read(1)
            colors = [
                "e4eff1",
                "e8bf58",
                "287657",
                "579b4b",
                "a4c96e",
                "2889be",
                "a6cee3",
                "be9a76",
                "d6674d",
                "39b79f",
            ]
            palette = np.array(
                [list(bytes.fromhex(color)) for color in colors], dtype="uint8"
            )
            require(values.max() <= 9, f"{year} 年 CLCD 编码超出 0 至 9，请检查文件。")
            rgb = palette[values].transpose(2, 0, 1)
            valid = values != 0
        elif layer in ("s2rgb", "s2nir"):
            # 固定跨年显示范围。真彩色用 B4/B3/B2，近红外假彩色用 B8/B4/B3。
            natural = layer == "s2rgb"
            bands = vrt.read([3, 2, 1] if natural else [4, 3, 2])
            valid = (bands != src.nodata).all(axis=0)
            high = np.array([2500, 2400, 2200] if natural else [4200, 2600, 2400],
                            dtype="float32")[:, None, None]
            rgb = (255 * np.clip((bands.astype("float32") - 350) / (high - 350), 0, 1) ** 0.85).astype("uint8")
        elif layer in ("rgb", "nir"):
            # 概览已经完成反射率拉伸，不能再按原始场景的量纲处理。
            rgb = vrt.read([2, 3, 4] if layer == "rgb" else [1, 2, 3])
            valid = (rgb != 0).all(axis=0)
        else:
            bands = vrt.read([2, 3, 4] if layer == "true" else [1, 2, 3])
            valid = (bands != src.nodata).all(axis=0)
            # 反射率乘 10000 存储，只在显示时拉伸。
            rgb = (
                255 * np.clip((bands.astype("float32") - 150) / 2850, 0, 1) ** 0.75
            ).astype("uint8")
    with MemoryFile() as mem:
        with mem.open(
            driver="PNG",
            width=256,
            height=256,
            count=4,
            dtype="uint8",
            transform=affine,
        ) as dst:
            dst.write(rgb, indexes=[1, 2, 3])
            dst.write(valid.astype("uint8") * 255, 4)
        return mem.read()


@router.get("/{layer}/{year}/{z}/{x}/{y}")
def tile(layer: LAYER, year: int, z: int, x: int, y: int, region: Literal["gangcheng", "laiwu"] = "gangcheng"):
    require(0 <= z <= 20 and 0 <= x < 2**z and 0 <= y < 2**z, "底图瓦片越界。")
    require(path_for(layer, year, region).is_file(), "该年没有本机参考底图。")
    return Response(render(layer, year, z, x, y, region), media_type="image/png")


@lru_cache(maxsize=1)
def counties():
    # 使用同一份本机 CTAmap 2025 县界，名称和编码从要素属性读取。
    path = ROOT / "山东县界.geojson"
    if not path.exists():
        return {}
    return {
        f["properties"]["code"]: f
        for f in json.loads(path.read_text(encoding="utf-8"))["features"]
        if f["properties"]["province"] == "山东省"
    }


def districts():
    known = counties()
    return {"counties": [known[k]["properties"] for k in sorted(known)]}


class Selection(Model):
    codes: list[str] = Field(min_length=1, max_length=200)
    periods: int = Field(ge=2, le=100)


@router.post("/area")
def area(selection: Selection):
    codes = set(selection.codes)
    known = counties()
    require(
        codes <= known.keys() and len(codes) == len(selection.codes),
        "县区代码重复或不在山东省内。",
    )
    # 相邻县不能直接拼成 MultiPolygon，先消除公共边，保留飞地和内部空洞。
    poly = union_all([shape(known[k]["geometry"]) for k in sorted(codes)])
    projected = transform(poly, projection(32650), interleaved=False)
    west, south, east, north = projected.bounds
    for scale in range(30, 10001, 30):
        w = math.ceil(east / scale) - math.floor(west / scale)
        h = math.ceil(north / scale) - math.floor(south / scale)
        if max(w, h) <= 10000 and w * h <= min(16000000, 90000000 // selection.periods):
            return {"area": mapping(poly), "scale": scale, "epsg": 32650}
    raise ValueError("区域过大")


@router.post("/clcd/{year}")
def clip_clcd(year: int, plan: Plan):
    # 按当前图谱网格读取已有地类，不经过 Google，也不使用样本。
    require(year in {p.year for p in plan.periods}, "请选择方案内的年份。")
    path = path_for("clcd", year)
    require(path.is_file(), f"本机缺少 {year} 年山东 CLCD。")
    g = grid(plan)
    require(
        g["epsg"] == 32650 and g["dx"] >= 30,
        "本地计算请使用山东预设投影和不小于 30 米的网格。",
    )
    affine = from_origin(g["x"], g["y"], g["dx"], -g["dy"])
    crs = "EPSG:32650"
    data = np.zeros((g["h"], g["w"]), dtype="uint8")
    with rasterio.open(path) as src:
        require(src.crs and src.count == 1 and src.nodata == 0 and src.dtypes[0] == "uint8",
                f"{year} 年 CLCD 格式不符，请使用带投影的单波段字节栅格，NoData 设为 0。")
        reproject(
            rasterio.band(src, 1), data, dst_transform=affine, dst_crs=crs, dst_nodata=0
        )
    outside = geometry_mask(
        [transform_geom("EPSG:4326", crs, plan.area)],
        out_shape=data.shape,
        transform=affine,
    )
    data[outside] = 0
    require(data.any(), f"{year} 年研究区内没有有效 CLCD 像元，请核对年份、投影和边界。")
    require(data.max() <= 9, f"{year} 年 CLCD 含未知地类编码 {data.max()}，请使用九类原始数据。")
    with MemoryFile() as mem:
        with mem.open(
            driver="GTiff",
            count=1,
            width=g["w"],
            height=g["h"],
            dtype="uint8",
            transform=affine,
            crs=crs,
            nodata=0,
            compress="deflate",
        ) as dst:
            dst.write(data, 1)
        return Response(mem.read(), media_type="image/tiff")


@router.get("/practice/{year}")
def practice(year: int):
    """只提供已备好的六波段教学片段，不打开外网，也不借用 CLCD 作为标签。"""
    path = path_for("true", year)
    require(year in SCENES and path.is_file(), "本机没有该年的无棣练习影像，请使用本地影像导入。")
    with rasterio.open(path) as src:
        require(
            src.descriptions == ("nir", "red", "green", "blue", "swir1", "swir2")
            and src.crs and src.crs.to_epsg() == 6933
            and src.res == (30, 30) and src.width * src.height <= 1_000_000,
            f"{year} 年练习影像的波段或网格不符，请检查原文件。",
        )
    return Response(path.read_bytes(), media_type="image/tiff")


class ComparisonGrid(Model):
    epsg: int = Field(ge=1, lt=32767)
    w: int = Field(ge=1, le=10000)
    h: int = Field(ge=1, le=10000)
    x: float
    y: float
    dx: float = Field(gt=0)
    dy: float = Field(lt=0)


@router.post("/compare/{year}")
def compare_clcd(year: int, target: ComparisonGrid):
    """只回传对齐后的参考编码，用户的分类像元和选中的地类留在浏览器。"""
    from pyproj import Transformer
    from rasterio.windows import Window

    if target.w * target.h > 16_000_000:
        # 仅允许本机莱芜区的固定网格扩大对照范围，按行重投影，保留目标像元中心。
        from . import gangcheng
        expected = gangcheng.check_plan(gangcheng.plan("laiwu"), "laiwu")
        require(all(expected[k] == v for k, v in target.model_dump().items()),
                "对照范围过大，请先裁剪到 1600 万像元以内。")
    projection(target.epsg)
    path = path_for("clcd", year)
    require(path.is_file() and 2000 <= year <= 2025, f"本机缺少 {year} 年山东 CLCD，请选择有参考数据的年份。")
    data = np.zeros((target.h, target.w), dtype="uint8")
    with rasterio.open(path) as src:
        require(
            src.crs and src.count == 1 and src.nodata == 0 and src.dtypes[0] == "uint8"
            and src.transform.b == src.transform.d == 0 and src.res == (30, 30),
            f"{year} 年 CLCD 的投影、波段或缺测值异常，请检查原始数据。",
        )
        transform_xy = Transformer.from_crs(target.epsg, src.crs, always_xy=True)
        # 每个目标像元取中心点所在的原始像元。分行处理，防止大范围对照占满内存。
        xs = target.x + (np.arange(target.w) + 0.5) * target.dx
        step = max(1, 262144 // target.w)
        for start in range(0, target.h, step):
            block = data[start : start + step]
            ys = target.y + (start + np.arange(len(block)) + 0.5) * target.dy
            x, y = transform_xy.transform(*np.meshgrid(xs, ys))
            col = (x - src.transform.c) / src.transform.a
            row = (y - src.transform.f) / src.transform.e
            inside = (col >= 0) & (col < src.width) & (row >= 0) & (row < src.height)
            if not inside.any():
                continue
            j, i = row[inside].astype(int), col[inside].astype(int)
            top, left = j.min(), i.min()
            tile = src.read(1, window=Window(left, top, i.max() - left + 1, j.max() - top + 1))
            block[inside] = tile[j - top, i - left]
    require(data.any(), f"{year} 年项目与山东 CLCD 没有重合的有效范围，请核对投影和地区。")
    require(data.max() <= 9, f"{year} 年 CLCD 含未知编码，请核对是否为九类原始数据。")
    return Response(data.tobytes(), media_type="application/octet-stream")

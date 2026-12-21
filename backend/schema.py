"""云端请求与网格约束。所有几何输入使用经度、纬度顺序。"""

import math
import re
from datetime import date
from typing import Literal

import numpy as np
from pydantic import BaseModel, ConfigDict, Field
from pyproj import CRS, Transformer
from rasterio.features import rasterize
from rasterio.transform import from_origin
from shapely.geometry import shape
from shapely import transform


class Issue(Exception):
    pass


def require(ok, why):
    if not ok:
        raise Issue(why)


class Model(BaseModel):
    model_config = ConfigDict(
        extra="forbid", str_strip_whitespace=True, allow_inf_nan=False
    )


class Category(Model):
    code: int = Field(ge=1, le=65535)
    name: str = Field(min_length=1, max_length=30)
    color: str = Field(pattern=r"^#[a-fA-F0-9]{6}$")


class Sample(Model):
    year: int
    geometry: dict
    parcel: str = Field(min_length=1, max_length=80)
    source: str = Field(min_length=1, max_length=150)
    code: int
    role: Literal["train", "valid", "test"]
    reviewed: bool


class Period(Model):
    year: int
    sensor: Literal["L5", "L7", "L8", "L9", "S2", "asset"]
    start: date
    end: date
    cloud: int = Field(ge=0, le=100)
    asset: str = ""
    features: list[Literal["NDVI", "NDWI", "NDBI"]] = []
    algorithm: Literal["RF", "CART", "SVM"] = "RF"
    trees: int = Field(default=100, ge=1, le=500)
    seed: int = Field(default=42, ge=0, le=2147483647)
    leaves: int = Field(default=64, ge=2, le=4096)
    cost: float = Field(default=1, gt=0, le=10000)
    composite: Literal["median", "mean"] = "median"


class Plan(Model):
    area: dict
    epsg: int = Field(ge=1, lt=32767)
    scale: int = Field(ge=1, le=10000)
    periods: list[Period] = Field(min_length=2, max_length=100)
    classes: list[Category] = Field(min_length=2, max_length=256)
    samples: list[Sample] = Field(default_factory=list, max_length=4000)


def asset_id(value):
    require(
        re.fullmatch(r"(projects/[a-zA-Z0-9_-]+/assets|users/[\w-]+)(/[\w.-]+)+", value)
        and ".." not in value,
        "请输入完整的 GEE 资产路径。",
    )
    return value


def geometry(doc, sample=False):
    require(set(doc) <= {"type", "coordinates"}, "请仅提供几何类型和坐标。")
    try:
        geo = shape(doc)
    except Exception:
        raise Issue("无法解析地理坐标。") from None
    allowed = {"Polygon", "Point"} if sample else {"Polygon", "MultiPolygon"}
    require(
        geo.geom_type in allowed
        and geo.is_valid
        and not geo.is_empty
        and not geo.has_z,
        "请检查点、面或研究区，排除自交与空几何。",
    )
    x, y, X, Y = geo.bounds
    require(
        -180 <= x <= X <= 180 and -85 <= y <= Y <= 85 and X - x < 180,
        "请使用经纬度坐标，并避开极区及跨日界线范围。",
    )
    return geo


def projection(epsg):
    try:
        crs = CRS.from_epsg(epsg)
    except Exception:
        raise Issue("无法识别 EPSG 编号。") from None
    require(
        crs.is_projected and all(a.unit_name == "metre" for a in crs.axis_info[:2]),
        "请选择以米为单位的平面投影。",
    )
    return Transformer.from_crs(4326, crs, always_xy=True).transform


def grid(plan):
    require(
        len(set(p.year for p in plan.periods)) == len(plan.periods),
        "各期年份必须不同。",
    )
    for p in plan.periods:
        require(
            p.start.year == p.year == p.end.year and p.start <= p.end,
            f"{p.year} 年日期需位于同一年且前后有序。",
        )
        require(len(set(p.features)) == len(p.features), "特征不能重复。")
        bounds = {
            "L5": (1984, 2012),
            "L7": (1999, 2024),
            "L8": (2013, date.today().year),
            "L9": (2021, date.today().year),
            "S2": (2017, date.today().year),
        }
        if p.sensor in bounds:
            first, last = bounds[p.sensor]
            require(
                first <= p.year <= last, f"{p.year} 年不在 {p.sensor} 的可选年份内。"
            )
        if p.sensor == "asset":
            asset_id(p.asset)
    for key in ("code", "name"):
        require(
            len({getattr(c, key) for c in plan.classes}) == len(plan.classes),
            "地类编码和名称均需唯一。",
        )
    poly = transform(geometry(plan.area), projection(plan.epsg), interleaved=False)
    require(
        poly.is_valid and math.isfinite(poly.area) and poly.area > 0,
        "研究区与投影不兼容。",
    )
    x, y, X, Y = poly.bounds
    s = plan.scale
    left = math.floor(x / s) * s
    top = math.ceil(Y / s) * s
    w = math.ceil((X - left) / s)
    h = math.ceil((top - y) / s)
    count = w * h
    require(
        0 < w <= 10000
        and 0 < h <= 10000
        and count <= 16000000
        and count * len(plan.periods) <= 90000000,
        f"网格 {w} × {h} 超出范围。每边至多 10000，单期 1600 万、多期共 9000 万像元。请缩小区域或手动调大像元尺寸。",
    )
    return dict(
        epsg=plan.epsg,
        w=w,
        h=h,
        x=left,
        y=top,
        dx=s,
        dy=-s,
        areaKm2=round(poly.area / 1e6, 6),
        bytes=count * 2 * len(plan.periods),
        bounds=list(geometry(plan.area).bounds),
    )


def check_labels(plan, year, g, stage, spent=()):
    """使用同一目标网格检查点和面。不同年份允许复核后复用同用途地块。"""
    area = geometry(plan.area)
    project = projection(g["epsg"])
    affine = from_origin(g["x"], g["y"], g["dx"], -g["dy"])
    uses = {}
    selected = []
    codes = {c.code for c in plan.classes}
    occupied = np.zeros((g["h"], g["w"]), dtype="uint8")
    history = [(v["parcel"], geometry(v["geometry"], True)) for v in spent]
    shapes = []
    for s in plan.samples:
        require(
            s.year in [p.year for p in plan.periods] and s.code in codes and s.reviewed,
            "请核对样本年份、地类及逐年复核状态。",
        )
        require(
            uses.setdefault(s.parcel, s.role) == s.role,
            "同一地块不能跨训练、验证和测试集。",
        )
        geom = geometry(s.geometry, True)
        require(area.covers(geom), f"样本 {s.parcel} 超出研究区。")
        for other, old in shapes:
            if s.year == other.year or s.role != other.role:
                require(
                    not geom.intersects(old)
                    or geom.touches(old)
                    and geom.geom_type == old.geom_type == "Polygon",
                    "样本位置重复、标签重叠或跨用途。",
                )
        shapes.append((s, geom))
        if s.year != year:
            continue
        if s.role == "test" and stage == "test":
            require(
                not any(s.parcel == k or geom.intersects(o) for k, o in history),
                "该测试地块已用于以前的模型，请换用新的独立样本。",
            )
        # 只栅格化几何包围盒，避免为每个标注分配整幅图。
        obj = transform(geom, project, interleaved=False)
        west, south, east, north = obj.bounds
        i, j = map(math.floor, (~affine) @ (west, north))
        u, v = map(math.floor, (~affine) @ (east, south))
        i, j = max(i, 0), max(j, 0)
        sub = occupied[j : v + 1, i : u + 1]
        require(sub.size, "样本不在网格内。")
        cells = rasterize(
            [(obj, 1)],
            out_shape=sub.shape,
            transform=affine @ affine.translation(i, j),
            dtype="uint8",
        ).astype(bool)
        require(cells.any(), f"地块 {s.parcel} 未覆盖像元中心。")
        require(not sub[cells].any(), "同一目标像元出现多个样本，请调整位置。")
        sub[cells] = 1
        if stage == "test" or s.role != "test":
            selected.append(s)
    for k, title in [("train", "训练"), ("valid", "验证"), ("test", "独立测试")]:
        if stage == "test" or k != "test":
            missing = [
                c.name
                for c in plan.classes
                if not any(s.role == k and s.code == c.code for s in selected)
            ]
            require(not missing, f"{year} 年缺少{title}样本 · {'、'.join(missing)}")
    return selected

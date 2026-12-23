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
from shapely import STRtree, transform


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
    require(set(doc) == {"type", "coordinates"}, "几何需要类型和坐标，请检查 GeoJSON。")
    # 部分几何库会替未闭合的环补点。导入时先拒绝，以免绘图和云端解析不同。
    if doc["type"] in ("Polygon", "MultiPolygon"):
        polygons = [doc["coordinates"]] if doc["type"] == "Polygon" else doc["coordinates"]
        require(
            isinstance(polygons, (list, tuple)) and polygons and all(
                isinstance(poly, (list, tuple)) and poly and all(
                    isinstance(ring, (list, tuple)) and len(ring) >= 4 and ring[0] == ring[-1]
                    for ring in poly
                ) for poly in polygons
            ), "边界环未闭合或顶点不足，请确保首尾坐标一致且至少有三个不同顶点。",
        )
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


def grid(plan, *, local_laiwu=False):
    seen = set()
    for p in plan.periods:
        require(p.year not in seen, f"{p.year} 年重复，请为每期选择不同的年份。")
        seen.add(p.year)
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
    for key, title in (("code", "编码"), ("name", "名称")):
        seen = set()
        for c in plan.classes:
            value = getattr(c, key)
            require(value not in seen, f"地类{title}“{value}”重复，请修改后重试。")
            seen.add(value)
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
    # 仅在核对莱芜区固定县界后的本机分块任务中允许更大的外接矩形，在线任务仍沿用原限制。
    limit = 32_000_000 if local_laiwu else 16_000_000
    require(
        0 < w <= 10000
        and 0 < h <= 10000
        and count <= limit
        and count * len(plan.periods) <= 90000000,
        f"网格 {w} × {h} 超出范围。每边至多 10000，单期 {limit // 10000} 万、多期共 9000 万像元。请缩小区域或手动调大像元尺寸。",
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


def check_labels(plan, year, g, stage, spent=(), *, collect=None):
    """使用同一目标网格检查点和面。不同年份允许复核后复用同用途地块。"""
    area = geometry(plan.area)
    project = projection(g["epsg"])
    affine = from_origin(g["x"], g["y"], g["dx"], -g["dy"])
    uses = {}
    selected = []
    codes = {c.code for c in plan.classes}
    occupied = np.zeros((g["h"], g["w"]), dtype="uint8")
    history = [(v["parcel"], geometry(v["geometry"], True)) for v in spent]
    # 导入与训练使用同一套空间约束。按年份复用占用栅格，避免为每一年各分配一张大图。
    importing = stage == "import"
    entries = []
    years = {p.year for p in plan.periods}
    for index, s in enumerate(plan.samples, 1):
        label = f"第 {index} 个样本（{s.year} 年，{s.parcel}）"
        require(s.year in years, label + "不在当前年份列表中，请先添加对应年份。")
        require(s.code in codes, label + f"的编码 {s.code} 未在地类字典中定义。")
        require(importing or s.reviewed, label + "尚未复核，请核对影像后保存。")
        require(
            uses.setdefault(s.parcel, s.role) == s.role,
            label + "与同一地块的其他用途冲突，请勿混用训练、验证和测试样本。",
        )
        try:
            geom = geometry(s.geometry, True)
        except Issue as exc:
            raise Issue(label + " · " + str(exc)) from None
        require(area.covers(geom), label + "超出研究区，请核对经纬度和研究区。")
        entries.append((s, geom, label))
    tree = STRtree([entry[1] for entry in entries])
    for i, (s, geom, label) in enumerate(entries):
        for j in tree.query(geom, predicate="intersects"):
            if j >= i:
                continue
            other, old, _ = entries[j]
            if s.year == other.year or s.role != other.role:
                require(
                    geom.geom_type == old.geom_type == "Polygon" and geom.touches(old),
                    label + f"与样本 {other.parcel} 位置重叠或跨用途，请移除重复标注。",
                )
    previous = None
    for s, geom, label in sorted(entries, key=lambda item: item[0].year):
        if not importing and s.year != year:
            continue
        if previous is not None and previous != s.year:
            occupied.fill(0)
        previous = s.year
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
        require(not sub[cells].any(), label + "与其他样本落在同一目标像元，请调整位置。")
        sub[cells] = 1
        if stage == "test" or s.role != "test":
            selected.append(s)
            if collect is not None:
                collect(s, i, j, cells)
    if importing:
        return selected
    for k, title in [("train", "训练"), ("valid", "验证"), ("test", "独立测试")]:
        if stage == "test" or k != "test":
            missing = [
                c.name
                for c in plan.classes
                if not any(s.role == k and s.code == c.code for s in selected)
            ]
            require(not missing, f"{year} 年缺少{title}样本 · {'、'.join(missing)}")
    return selected

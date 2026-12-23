"""钢城区与莱芜区离线课堂。读取已合成的地表反射率，不初始化 GEE 或访问外网。"""

import json
from pathlib import Path

import numpy as np
import rasterio
from rasterio.windows import Window

from . import engine, reference
from .schema import Issue, Period, Plan, check_labels, grid, require

PROJECT = "local:gangcheng"
ROOT = reference.ROOT / "gangcheng"
YEARS = tuple(range(2020, 2026))
NODATA = -9999
DISTRICTS = {
    "gangcheng": ("370117", "钢城区", YEARS),
    "laiwu": ("370116", "莱芜区", (2020, 2025)),
}
PROJECTS = {"local:" + key: key for key in DISTRICTS}


def directory(region):
    require(region in DISTRICTS, "未知的本机研究区。")
    return ROOT if region == "gangcheng" else reference.ROOT / region


def period(year):
    return Period(year=year, sensor="S2", start=f"{year}-04-01", end=f"{year}-06-30", cloud=80,
                  features=["NDVI", "NDWI"])


def plan(region="gangcheng"):
    code, name, years = DISTRICTS[region]
    county = reference.counties().get(code)
    require(county, f"缺少{name}县界，请检查本机的山东县界文件。")
    classes = [dict(code=1, name="耕地", color="#e4b746"), dict(code=2, name="水域", color="#2584bd")]
    if region == "laiwu":
        classes.extend([dict(code=3, name="林地", color="#287657"), dict(code=4, name="建设用地", color="#d6674d")])
    return Plan(area=county["geometry"], epsg=32650, scale=10,
                periods=[period(y) for y in years], classes=classes)


def check_plan(work, region="gangcheng"):
    expected = plan(region)
    _, name, years = DISTRICTS[region]
    require(work.area == expected.area and work.epsg == 32650 and work.scale == 10,
            f"本机影像仅覆盖济南市{name}，请保留原县界和 10 米网格。")
    for p in work.periods:
        source = period(p.year)
        require(p.year in years and all(getattr(p, k) == getattr(source, k)
                for k in ("sensor", "asset", "start", "end", "cloud", "composite")),
                f"{name}仅支持已准备年份的 4 至 6 月 Sentinel-2 中位数合成。")
    return grid(work, local_laiwu=region == "laiwu")


def inspect_image(year, g, region="gangcheng"):
    code, name, _ = DISTRICTS[region]
    path = directory(region) / f"S2_{year}.tif"
    msg = f"{year} 年{name}影像缺失或内容异常，请重新准备该年六波段文件。"
    try:
        with rasterio.open(path) as ds:
            t = ds.tags()
            p = period(year)
            valid, inside = int(t["valid"]), int(t["inside"])
            items = json.loads(t["items"])
            require(ds.crs and ds.crs.to_epsg() == g["epsg"] and list(ds.transform)[:6] == engine.affine(g)
                    and ds.shape == (g["h"], g["w"]) and ds.nodata == NODATA
                    and ds.descriptions == tuple(engine.BANDS) and ds.dtypes == ("int16",) * 6
                    and t["year"] == str(year) and t["district"] == code and t["sensor"] == "S2"
                    and t["dataset"] == engine.SENSORS["S2"] and float(t["scale_factor"]) == 0.0001
                    and t["start"] == str(p.start) and t["end"] == str(p.end)
                    and t["cloud"] == str(p.cloud) and t["composite"] == p.composite
                    and 0 < valid <= inside <= ds.width * ds.height and valid >= 0.95 * inside
                    and isinstance(items, list) and items and all(isinstance(i, dict)
                    and str(i.get("id")).startswith(t["dataset"] + "/")
                    and t["start"] <= str(i.get("date")) <= t["end"] for i in items), msg)
        stat = path.stat()
        return dict(items=items, coverage=dict(valid=valid / inside, missing=inside - valid), product=engine.product(p),
                    size=stat.st_size, revision=str(stat.st_mtime_ns))
    except (KeyError, TypeError, ValueError, OSError, rasterio.errors.RasterioError):
        raise Issue(msg) from None


def catalog(region="gangcheng"):
    _, name, years = DISTRICTS[region]
    work = plan(region)
    g = check_plan(work, region)
    scenes = {}
    errors = []
    for year in years:
        try:
            scenes[year] = inspect_image(year, g, region)
        except Issue as exc:
            errors.append(str(exc))
    require(len(scenes) >= 2, f"{name}至少需要两期可读影像。" + " ".join(errors))
    work.periods = [p for p in work.periods if p.year in scenes]
    return dict(plan=work, scenes=scenes, warnings=errors, project="local:" + region, region=region)


def features(raw, names):
    # 标注取样和逐块预测共用同一计算，剔除缺测值及分母为零的像元。
    data = raw.astype("float32") * 0.0001
    valid = (raw != NODATA).all(axis=0)
    bands = list(data)
    for name in names:
        a, b = [data[engine.BANDS.index(k)] for k in engine.INDEX[name]]
        denominator = a + b
        valid &= denominator != 0
        bands.append(np.divide(a - b, denominator, out=np.zeros_like(a), where=denominator != 0))
    return np.stack(bands, axis=-1)[valid], valid


def sample_values(ds, work, p, g, stage, spent=(), receive=None):
    # 课前检查只验证标注与有效像元。只有正式模型任务才接收特征和类别。
    total = 0

    def collect(s, x, y, cells):
        nonlocal total
        # 沿用样本冲突检查时的像元中心掩膜，避免面样本在两条计算路径上归属不同。
        total += int(cells.sum())
        require(total <= 200_000, "样本覆盖超过 20 万像元，请缩小标注面或改用点样本。")
        raw = ds.read(window=Window(x, y, cells.shape[1], cells.shape[0]))[:, cells]
        values, _ = features(raw, p.features)
        require(len(values), f"{s.parcel} 缺少有效波段或指数，请把样本移到区内有影像的位置。")
        if receive is not None:
            receive(s, values)

    return check_labels(work, p.year, g, stage, spent, collect=collect)


def preflight(work, region):
    g = check_plan(work, region)
    summary = {}
    for p in work.periods:
        inspect_image(p.year, g, region)
        with rasterio.open(directory(region) / f"S2_{p.year}.tif") as ds:
            # 只要求三种用途均已标齐，不训练、不打分、不产生独立测试记录。
            labels = sample_values(ds, work, p, g, "test")
            summary[p.year] = len(labels)
    return summary


def train(ds, work, p, g, stage, spent):
    from sklearn.ensemble import RandomForestClassifier
    from sklearn.svm import SVC
    from sklearn.tree import DecisionTreeClassifier

    codes = [c.code for c in work.classes]
    groups = {"train": [], "valid": [], "test": []}
    counts = {}

    def receive(s, values):
        counts[str(len(counts))] = len(values)
        groups[s.role].append((values, np.full(len(values), codes.index(s.code))))

    labels = sample_values(ds, work, p, g, stage, spent, receive)

    def arrays(role):
        return [np.concatenate(parts) for parts in zip(*groups[role])]

    # 只用训练集拟合。验证、独立测试与输出均按同一种子重建相同模型。
    x, y = arrays("train")
    if p.algorithm == "RF":
        model = RandomForestClassifier(n_estimators=p.trees, random_state=p.seed, n_jobs=1)
    elif p.algorithm == "CART":
        model = DecisionTreeClassifier(max_leaf_nodes=p.leaves, random_state=p.seed)
    else:
        require(len(y) <= 5000, "线性支持向量机请将训练样本控制在 5000 个像元以内，或选择决策树。")
        model = SVC(kernel="linear", C=p.cost)
    model.fit(x, y)
    target, truth = arrays("test" if stage == "test" else "valid")
    matrix = np.zeros((len(codes), len(codes)), dtype=np.int64)
    # 行是真实类别，列是预测类别。多个像元可能落入同一格，用 add.at 逐个累加。
    np.add.at(matrix, (truth, model.predict(target)), 1)
    oa = float(matrix.trace() / len(truth))
    # 按真实类别和预测类别各自的比例估算随机一致率，供下方计算 Kappa。
    chance = float(matrix.sum(0) @ matrix.sum(1)) / len(truth)**2
    report = engine.report(p, labels, matrix, oa, (oa - chance) / (1 - chance),
                           np.bincount(y, minlength=len(codes)).tolist(), counts)
    return model, report


def execute(t, g, p, result, key, root: Path, progress, spent, region="gangcheng"):
    info = inspect_image(p.year, g, region)
    if t.stage == "preview":
        return dict(**info, bands=engine.BANDS + p.features, preview=key)
    require(result.get("revision") == info["revision"], "本机影像已变更，请重新加载本年影像并验证。")
    with rasterio.open(directory(region) / f"S2_{p.year}.tif") as ds:
        model, report = train(ds, t.plan, p, g, "validate" if t.stage == "validate" else "test", spent)
        if t.stage != "export":
            result[t.stage] = dict(**report, task=key)
            return result
        codes = np.asarray([c.code for c in t.plan.classes], dtype="uint16")

        def predict(_, grid_spec, x, y, w, h):
            # 分行计算，内存仅随当前块和类别数增长。0 只代表缺测或行政区外。
            block = np.zeros((h, w), dtype="uint16")
            step = max(8, min(128, 2_000_000 // (len(codes) * w)))
            for row in range(0, h, step):
                dst = block[row:row + step]
                raw = ds.read(window=Window(x, y + row, w, len(dst)))
                values, valid = features(raw, p.features)
                if len(values):
                    dst[valid] = codes[model.predict(values)]
            return block

        result["validPixels"] = engine.deliver(None, g, codes.tolist(), root / (key + ".tif"),
            lambda state, detail: progress("本机分类" if state == "回传" else state, detail),
            fetch=predict, area=t.plan.area)
        result["maskRule"] = f"像元中心位于{DISTRICTS[region][1]}内，六个波段及所选指数均有效"
        return result

"""Earth Engine 计算图。原始影像始终留在云端。"""

from collections import Counter
from datetime import UTC, timedelta

import ee
import numpy as np
import rasterio
from rasterio.transform import from_origin
from rasterio.features import geometry_mask
from rasterio.warp import transform_geom

from .schema import require

BANDS = ["blue", "green", "red", "nir", "swir1", "swir2"]
INDEX = {"NDVI": ("nir", "red"), "NDWI": ("green", "nir"), "NDBI": ("swir1", "nir")}
SENSORS = {
    "L5": "LANDSAT/LT05/C02/T1_L2",
    "L7": "LANDSAT/LE07/C02/T1_L2",
    "L8": "LANDSAT/LC08/C02/T1_L2",
    "L9": "LANDSAT/LC09/C02/T1_L2",
    "S2": "COPERNICUS/S2_SR_HARMONIZED",
}


def product(p):
    if p.sensor == "asset":
        return dict(
            dataset=p.asset,
            bands=BANDS,
            scale=1,
            offset=0,
            mask="资产原有掩膜，需预先去云并转换为反射率",
        )
    if p.sensor == "S2":
        return dict(
            dataset=SENSORS[p.sensor],
            bands=["B2", "B3", "B4", "B8", "B11", "B12"],
            scale=0.0001,
            offset=0,
            mask="SCL 保留 4、5、6、7 类，10/20 米",
        )
    legacy = p.sensor in ("L5", "L7")
    return dict(
        dataset=SENSORS[p.sensor],
        bands=["SR_B" + i for i in ("123457" if legacy else "234567")],
        scale=0.0000275,
        offset=-0.2,
        mask="QA_PIXEL 位 0–5 清零且 QA_RADSAT 为 0，30 米",
    )


def reflectance(img, p):
    cfg = product(p)
    if p.sensor == "S2":
        scl = img.select("SCL")
        img = img.updateMask(scl.gte(4).And(scl.lte(7)))
    elif p.sensor != "asset":
        img = img.updateMask(
            img.select("QA_PIXEL")
            .bitwiseAnd(63)
            .eq(0)
            .And(img.select("QA_RADSAT").eq(0))
        )
    sr = img.select(cfg["bands"], BANDS).multiply(cfg["scale"]).add(cfg["offset"])
    return sr.updateMask(sr.mask().reduce(ee.Reducer.min()))


def affine(g):
    return [g["dx"], 0, g["x"], 0, g["dy"], g["y"]]


def crs(g):
    return "EPSG:" + str(g["epsg"])


def scenes(plan, p):
    if p.sensor == "asset":
        image = ee.Image(p.asset)
        data = ee.Dictionary(
            {"names": image.bandNames(), "date": image.get("system:time_start")}
        ).getInfo()
        require(
            set(BANDS) <= set(data["names"]),
            "影像资产应包含 blue、green、red、nir、swir1、swir2 六个地表反射率波段。",
        )
        from datetime import datetime

        stamp = (
            datetime.fromtimestamp(data["date"] / 1000, UTC).date()
            if data.get("date")
            else None
        )
        require(
            stamp is None or p.start <= stamp <= p.end,
            "资产记录的日期与选择的年份或日期范围冲突。",
        )
        return [
            {
                "id": p.asset,
                "date": str(stamp) if stamp else "资产未记录日期，年份由用户指定",
            }
        ]
    cloud = "CLOUDY_PIXEL_PERCENTAGE" if p.sensor == "S2" else "CLOUD_COVER"
    col = (
        ee.ImageCollection(SENSORS[p.sensor])
        .filterBounds(ee.Geometry(plan.area))
        .filterDate(p.start.isoformat(), (p.end + timedelta(days=1)).isoformat())
        .filter(ee.Filter.gte(cloud, 0))
        .filter(ee.Filter.lte(cloud, p.cloud))
        .sort("system:time_start")
    )
    items = (
        col.limit(1001)
        .toList(1001)
        .map(
            lambda a: ee.Dictionary(
                {
                    "id": ee.Image(a).id(),
                    "date": ee.Image(a).date().format("YYYY-MM-dd"),
                    "cloud": ee.Image(a).get(cloud),
                }
            )
        )
        .getInfo()
    )
    require(items, f"{p.year} 年没有候选影像，请更改日期、传感器或云量。")
    require(len(items) <= 1000, "候选影像超过 1000 景，请缩小研究区或日期范围。")
    # 集合元素可能只返回 system:index，恢复为可跨请求重载的完整资产 ID。
    for item in items:
        if "/" not in item["id"]:
            item["id"] = SENSORS[p.sensor] + "/" + item["id"]
    return items


def composite(plan, p, g, items):
    area = ee.Geometry(plan.area)
    # 固定预览时的影像标识，后续训练及分块回传不再动态查询集合。
    col = ee.ImageCollection.fromImages([ee.Image(item["id"]) for item in items]).map(
        lambda im: reflectance(im, p)
    )
    image = (col.median() if p.composite == "median" else col.mean()).clip(area)
    for key in p.features:
        a, b = [image.select(x) for x in INDEX[key]]
        denom = a.add(b)
        image = image.addBands(
            a.subtract(b).divide(denom).updateMask(denom.neq(0)).rename(key)
        )
    image = image.updateMask(image.mask().reduce(ee.Reducer.min())).reproject(
        crs(g), affine(g)
    )
    count = (
        col.select("red")
        .count()
        .unmask(0, False)
        .clip(area)
        .reproject(crs(g), affine(g))
    )
    return image, count


def coverage(plan, g, image, count):
    mask = image.select(0).mask().unmask(0, False).rename("valid")
    stats = (
        mask.addBands(count.rename("obs"))
        .reduceRegion(
            reducer=ee.Reducer.mean(),
            geometry=ee.Geometry(plan.area),
            crs=crs(g),
            crsTransform=affine(g),
            maxPixels=17000000,
            tileScale=4,
        )
        .getInfo()
    )
    require(stats.get("valid"), "无有效观测，请更换日期、研究区或传感器。")
    return stats


def tiles(plan, p, g, items, layer):
    image, count = composite(plan, p, g, items)
    if layer == "obs":
        return count.getMapId(
            {
                "min": 0,
                "max": max(1, len(items)),
                "palette": ["b84c39", "f8dfa0", "147b6b"],
            }
        )["tile_fetcher"]
    if layer == "missing":
        return (
            image.select(0)
            .mask()
            .unmask(0, False)
            .clip(ee.Geometry(plan.area))
            .getMapId({"min": 0, "max": 1, "palette": ["c44a32", "238a74"]})[
                "tile_fetcher"
            ]
        )
    return image.getMapId(
        {
            "bands": [
                "nir" if layer == "false" else "red",
                "red" if layer == "false" else "green",
                "green" if layer == "false" else "blue",
            ],
            "min": 0,
            "max": 0.35,
        }
    )["tile_fetcher"]


def samples_fc(labels, codes):
    return ee.FeatureCollection(
        [
            ee.Feature(
                ee.Geometry(s.geometry),
                {"target": codes.index(s.code), "role": s.role, "sampleId": str(i)},
            )
            for i, s in enumerate(labels)
        ]
    )


def train(plan, p, g, image, labels, testing):
    codes = [c.code for c in plan.classes]
    fc = samples_fc(labels, codes)
    values = image.sampleRegions(
        collection=fc,
        projection=ee.Projection(crs(g), affine(g)),
        tileScale=4,
        geometries=False,
    )
    # 训练集合独立构图，测试集的加入或排序不会改变训练要素编号。
    training = image.sampleRegions(
        collection=samples_fc([s for s in labels if s.role == "train"], codes),
        projection=ee.Projection(crs(g), affine(g)),
        tileScale=4,
        geometries=False,
    )
    model = {
        "RF": lambda: ee.Classifier.smileRandomForest(p.trees, seed=p.seed),
        "CART": lambda: ee.Classifier.smileCart(maxNodes=p.leaves),
        "SVM": lambda: ee.Classifier.libsvm(kernelType="LINEAR", cost=p.cost),
    }[p.algorithm]()
    model = model.train(training, "target", BANDS + p.features)
    # 验证和独立测试分别用各自留出的样本计算精度，两组样本都不参加上面的模型拟合。
    target = values.filter(ee.Filter.eq("role", "test" if testing else "valid"))
    cm = target.classify(model).errorMatrix(
        "target", "classification", ee.List.sequence(0, len(codes) - 1)
    )
    # 仅回传汇总及质量检查数据。样本特征、训练和预测在 GEE 端计算。
    qa = ee.Dictionary(
        {
            "counts": values.aggregate_histogram("sampleId"),
            "distinct": values.size(),
            "train": training.aggregate_histogram("target"),
        }
    )
    stats = ee.Dictionary(
        {
            "matrix": cm.array(),
            "accuracy": cm.accuracy(),
            "kappa": cm.kappa(),
            "pa": cm.producersAccuracy(),
            "ua": cm.consumersAccuracy(),
        }
    )
    # 模型输出从 0 开始的类别索引。先还原为项目地类编码，再将缺测像元填为 0，避免与第一类混淆。
    classified = (
        image.classify(model)
        .remap(list(range(len(codes))), codes)
        .rename("land")
        .unmask(0, False)
        .toUint16()
    )
    return qa, stats, classified


def evaluate(plan, p, g, items, labels, testing):
    image, _ = composite(plan, p, g, items)
    qa, metrics, result = train(plan, p, g, image, labels, testing)
    counts = qa.getInfo()
    bad = [s.parcel for i, s in enumerate(labels) if not counts["counts"].get(str(i))]
    require(
        not bad, "以下地块缺少有效像元，请调整标注或去云条件 · " + "、".join(bad[:12])
    )
    values = metrics.getInfo()
    matrix = np.array(values["matrix"], dtype=int)
    return report(p, labels, matrix, values["accuracy"], values["kappa"],
                  [counts["train"].get(str(i), 0) for i in range(len(matrix))], counts["counts"]), result


def report(p, labels, matrix, accuracy, kappa, training, pixels):
    # 本机和 GEE 统一使用行参考、列预测的混淆矩阵，保留类别字典顺序。
    rows = matrix.sum(axis=1)
    cols = matrix.sum(axis=0)

    # 无预测样本的列没有用户精度，不能显示成零。

    return dict(
        year=p.year,
        matrix=matrix.tolist(),
        oa=accuracy,
        kappa=kappa,
        n=int(rows.sum()),
        rows=rows.tolist(),
        cols=cols.tolist(),
        pa=[float(matrix[i, i] / n) if n else None for i, n in enumerate(rows)],
        ua=[float(matrix[i, i] / n) if n else None for i, n in enumerate(cols)],
        training=training,
        labels=dict(Counter(s.role for s in labels)),
        pixels=pixels,
    )


def block(image, g, x, y, w, h):
    pixel_grid = {
        "dimensions": {"width": w, "height": h},
        "crsCode": crs(g),
        "affineTransform": {
            "scaleX": g["dx"],
            "scaleY": g["dy"],
            "shearX": 0,
            "shearY": 0,
            "translateX": g["x"] + x * g["dx"],
            "translateY": g["y"] + y * g["dy"],
        },
    }
    data = ee.data.computePixels(
        {
            "expression": image,
            "fileFormat": "NUMPY_NDARRAY",
            "grid": pixel_grid,
            "bandIds": ["land"],
        }
    )
    return data["land"]


def deliver(image, g, codes, path, progress, fetch=block, *, area=None):
    # 每块最多 2 MiB 的 uint16 分类值。断点续传只重试未完成块。
    # GEE 边缘掩膜与像元中心规则可能不同。这里只能剔除越界值，绝不补齐缺测。
    inside = None
    if area is not None:
        inside = geometry_mask(
            [transform_geom("EPSG:4326", crs(g), area)],
            out_shape=(g["h"], g["w"]),
            transform=from_origin(g["x"], g["y"], g["dx"], -g["dy"]),
            invert=True,
            all_touched=False,
        )
    valid = 0
    parts = path.parent / (path.stem + ".parts")
    parts.mkdir(exist_ok=True)
    total = ((g["w"] + 1023) // 1024) * ((g["h"] + 1023) // 1024)
    done = 0
    temp = path.with_suffix(".part")
    with rasterio.open(
        temp,
        "w",
        driver="GTiff",
        width=g["w"],
        height=g["h"],
        count=1,
        dtype="uint16",
        nodata=0,
        crs=crs(g),
        transform=from_origin(g["x"], g["y"], g["dx"], -g["dy"]),
        compress="deflate",
    ) as dst:
        for y in range(0, g["h"], 1024):
            for x in range(0, g["w"], 1024):
                progress("回传", f"{done}/{total}")
                w, h = min(1024, g["w"] - x), min(1024, g["h"] - y)
                cached = parts / f"{x}-{y}.npy"
                a = (
                    np.load(cached, allow_pickle=False)
                    if cached.exists()
                    else fetch(image, g, x, y, w, h)
                )
                require(
                    a.shape == (h, w)
                    and a.dtype.kind in "iu"
                    and np.isin(a, [0, *codes]).all(),
                    "回传分块尺寸或类别异常。",
                )
                if not cached.exists():
                    tmp = cached.with_suffix(".tmp")
                    with tmp.open("wb") as f:
                        np.save(f, a, allow_pickle=False)
                    tmp.replace(cached)
                if inside is not None:
                    a = np.where(inside[y : y + h, x : x + w], a, 0)
                valid += int(np.count_nonzero(a))
                dst.write(a, 1, window=rasterio.windows.Window(x, y, w, h))
                done += 1
    progress("校验", f"{done}/{total}")
    require(valid > 0, "分类结果没有有效像元。")
    with rasterio.open(temp) as src:
        require(
            src.crs.to_epsg() == g["epsg"]
            and src.nodata == 0
            and list(src.transform)[:6] == affine(g)
            and src.count == 1
            and src.shape == (g["h"], g["w"]),
            "输出网格校验失败。",
        )
    temp.replace(path)
    return valid

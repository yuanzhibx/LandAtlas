"""离线回归。SDK 使用其自带的算法定义，不读取用户凭据。"""

import json
import tempfile
import os
import time
from threading import Event
import numpy as np
import pytest
import rasterio
from ee.apitestcase import ApiTestCase
from fastapi.testclient import TestClient
from . import BASE_URL, engine
from .schema import Plan, Sample, grid, check_labels, Issue, projection
from .jobs import Task, Jobs, message

sandbox = tempfile.TemporaryDirectory()
os.environ["LANDATLAS_HOME"] = sandbox.name
from . import app


@pytest.fixture
def plan():
    return Plan(
        area={
            "type": "Polygon",
            "coordinates": [
                [
                    [117.762, 37.976],
                    [117.798, 37.976],
                    [117.798, 38.002],
                    [117.762, 38.002],
                    [117.762, 37.976],
                ]
            ],
        },
        epsg=32650,
        scale=30,
        periods=[
            dict(year=y, start=f"{y}-04-01", end=f"{y}-04-30", cloud=40, sensor="L8")
            for y in [2020, 2025]
        ],
        classes=[{"code": i, "color": "#abcdef", "name": str(i)} for i in [1, 2]],
        samples=[
            Sample(
                year=2020,
                code=i % 2 + 1,
                source="测试",
                parcel=str(i),
                role=["train", "valid", "test"][i // 2],
                geometry=dict(type="Point", coordinates=[117.77 + i * 0.003, 37.99]),
                reviewed=True,
            )
            for i in range(6)
        ],
    )


def test_local_sample(tmp_path, monkeypatch):
    monkeypatch.setattr(app, "SAMPLE", tmp_path)
    client = TestClient(app.app, base_url=BASE_URL)
    url = "/api/local-sample"
    assert client.get(url).json() is None
    region = {"product": "CLCD", "years": [2000, 2025]}
    zones = {"type": "FeatureCollection", "features": []}
    (tmp_path / "region.json").write_text(json.dumps(region))
    (tmp_path / "boundary.geojson").write_text(json.dumps(zones))
    (tmp_path / "CLCD_2000.tif").write_bytes(b"first")
    assert client.get(url).json() is None
    (tmp_path / "CLCD_2025.tif").write_bytes(b"last")
    assert client.get(url).json() == {**region, "zones": zones}
    assert client.get(url + "/2000").content == b"first"
    assert client.get(url + "/2025").content == b"last"
    assert client.get(url + "/2024").status_code == 404
    assert client.get(url + "/region.json").status_code == 422
    assert client.get(url, headers={"sec-fetch-site": "cross-site"}).status_code == 403


def test_local(plan):
    c = TestClient(app.app, base_url=BASE_URL)
    assert c.post("/api/estimate", json={}).status_code == 403
    c.headers["X-LandAtlas"] = "3"
    assert c.post("/api/estimate", json=plan.model_dump(mode="json")).json()["w"] == 107
    assert (
        c.post("/api/logout", headers={"origin": "http://example.org"}).status_code
        == 403
    )
    assert c.get("/api/status", headers={"host": "example.org"}).status_code == 403
    assert (
        c.post(
            "/api/jobs",
            json=Task(plan=plan, stage="preview", year=2020, confirmed=True).model_dump(
                mode="json"
            ),
        ).status_code
        == 400
    )


@pytest.mark.parametrize(
    ("key", "value", "desc"),
    [
        ("invalid_grant", "授权", "失效"),
        ("quota", "配额", "限制"),
        ("403", "权限", "项目"),
        ("connection error", "网络", "异常"),
        ("not registered", "注册", "项目"),
    ],
)
def test_error(key, value, desc):
    out = message(Exception(key + " token:do-not-show"))
    assert value in out and desc in out and "do-not-show" not in out


def test_limits(plan):
    assert grid(plan)["bytes"] == 107 * 98 * 4
    plan.scale = 1
    plan.area["coordinates"][0][1][0] = 118.8
    with pytest.raises(Issue, match="超出"):
        grid(plan)
    plan.epsg = 4326
    with pytest.raises(Issue, match="米"):
        grid(plan)


def test_independent(plan):
    g = grid(plan)
    assert len(check_labels(plan, 2020, g, "validate")) == 4
    assert len(check_labels(plan, 2020, g, "test")) == 6
    with pytest.raises(Issue, match="已用于"):
        check_labels(plan, 2020, g, "test", [plan.samples[-1].model_dump()])
    plan.samples[-1].reviewed = False
    with pytest.raises(Issue, match="复核"):
        check_labels(plan, 2020, g, "test")
    plan.samples.pop()
    with pytest.raises(Issue, match="缺少"):
        check_labels(plan, 2020, g, "test")
    plan.samples[0].parcel = "2"
    with pytest.raises(Issue, match="同一地块"):
        check_labels(plan, 2020, g, "validate")


def test_intersect(plan):
    g = grid(plan)
    plan.samples[0].geometry = {
        "type": "Polygon",
        "coordinates": [
            [
                [117.769, 37.988],
                [117.775, 37.988],
                [117.775, 37.992],
                [117.769, 37.992],
                [117.769, 37.988],
            ]
        ],
    }
    with pytest.raises(Issue, match="重叠"):
        check_labels(plan, 2020, g, "validate")
    plan.samples[0].geometry = {"type": "Point", "coordinates": [117.773001, 37.99]}
    with pytest.raises(Issue, match="像元"):
        check_labels(plan, 2020, g, "validate")


def test_resume(tmp_path):
    g = dict(w=1025, h=2, x=500000, y=4200000, dx=30, dy=-30, epsg=32650)
    calls = []

    def fetch(im, g, x, y, w, h):
        calls.append(x)
        if len(calls) == 2:
            raise TimeoutError("timeout")
        a = np.ones((h, w), dtype="uint16")
        if x == 0:
            a[0, 0] = 0
        else:
            a[0, 0] = 17
        return a

    params = (None, g, [1, 17], tmp_path / "valid.tif", lambda *_: None, fetch)
    with pytest.raises(TimeoutError):
        engine.deliver(*params)
    assert not params[3].exists()
    assert engine.deliver(*params) == 2049
    assert calls == [0, 1024, 1024]
    with rasterio.open(params[3]) as src:
        assert src.nodata == 0 and src.read(1)[0, 1024] == 17 and src.read(1)[0, 1] == 1


def test_ee_graph(plan, monkeypatch):
    mock = ApiTestCase()
    mock.setUp()
    try:
        p = plan.periods[0]
        g = grid(plan)
        monkeypatch.setattr(engine.ee.data, "computeValue", lambda _: [])
        with pytest.raises(Issue, match="没有候选"):
            engine.scenes(plan, p)
        monkeypatch.setattr(
            engine.ee.data, "computeValue", lambda _: [{"id": "LC08_122034_20200422"}]
        )
        assert (
            engine.scenes(plan, p)[0]["id"]
            == "LANDSAT/LC08/C02/T1_L2/LC08_122034_20200422"
        )
        p.features = ["NDVI", "NDWI", "NDBI"]
        for sensor in engine.SENSORS:
            p.sensor = sensor
            im, count = engine.composite(plan, p, g, [{"id": "test"}])
            assert "NDWI" in im.serialize()
            for model in ["RF", "SVM", "CART"]:
                p.algorithm = model
                qa, stats, image = engine.train(plan, p, g, im, plan.samples, True)
                assert (
                    "errorMatrix" in stats.serialize() and "remap" in image.serialize()
                )
    finally:
        mock.tearDown()


def test_cancel_retry(tmp_path, plan, monkeypatch):
    start = Event()

    def wait(*_):
        start.wait(3)
        raise ConnectionError("network")

    monkeypatch.setattr(engine, "scenes", wait)
    j = Jobs(tmp_path)
    t = Task(plan=plan, year=2020, stage="preview", confirmed=True)
    key = j.submit(t, "demo")
    j.cancel(key)
    start.set()

    def done():
        for i in range(300):
            if not j.running:
                return j.get(key)
            time.sleep(0.01)
        raise AssertionError("超时")

    assert done()["state"] == "已取消"
    j.submit(t, "demo", key)
    assert "网络" in done()["detail"]
    raw = j.get(key)
    raw["state"] = "回传"
    j.update(raw)
    assert "中断" in Jobs(tmp_path).get(key)["detail"]


def test_clip(plan, tmp_path):
    g = grid(plan)
    path = tmp_path / "clip.tif"
    valid = engine.deliver(
        None,
        g,
        [1, 2],
        path,
        lambda *_: None,
        lambda im, g, x, y, w, h: np.ones((h, w), dtype="uint16"),
        area=plan.area,
    )
    with rasterio.open(path) as ds:
        assert valid == 10141 and valid < ds.width * ds.height and ds.read(1)[0, 0] == 0


def test_sample_assets(plan, monkeypatch):
    """只模拟 SDK 边界，核对归档与恢复后的样本、用途、字典和几何。"""
    from types import SimpleNamespace
    from unittest.mock import Mock

    monkeypatch.setattr(app, "state", {"connected": True, "project": "demo"})
    path = "projects/demo/assets/points"
    archive = {}
    task = Mock(id="test-id")

    def save_asset(rows, description, assetId):
        archive[assetId] = rows
        return task

    def collection(value):
        if isinstance(value, list):
            return value
        return SimpleNamespace(
            limit=lambda n: SimpleNamespace(
                getInfo=lambda: {"features": archive[value][:n]}
            )
        )

    monkeypatch.setattr(app.ee, "Geometry", lambda geo: geo)
    monkeypatch.setattr(
        app.ee, "Feature", lambda geo, props: {"geometry": geo, "properties": props}
    )
    monkeypatch.setattr(app.ee, "FeatureCollection", collection)
    monkeypatch.setattr(app.ee.batch.Export.table, "toAsset", save_asset)
    request = app.Labels(
        path=path, samples=plan.samples, classes=plan.classes, confirmed=False
    )
    with pytest.raises(Issue, match="确认"):
        app.save(request)
    assert not archive
    request.confirmed = True
    assert app.save(request) == {"id": "test-id"}
    task.start.assert_called_once()
    assert app.load(app.Asset(path=path)) == {
        "samples": plan.samples,
        "classes": plan.classes,
    }


def test_upload_protection(monkeypatch):
    """未主动确认、跨项目、缺少额外授权时，均不得访问存储桶。"""
    from io import BytesIO
    from types import SimpleNamespace
    from unittest.mock import Mock

    monkeypatch.setattr(app, "state", {"connected": True, "project": "demo"})
    monkeypatch.setattr(app, "credentials", SimpleNamespace(scopes=[]))
    client = Mock()
    monkeypatch.setattr(app.storage, "Client", client)
    dest = "projects/demo/assets/map"
    file = app.UploadFile(file=BytesIO(b"II*\x00"), size=4)
    with pytest.raises(Issue, match="确认"):
        app.upload(file, "private-demo", dest, False)
    with pytest.raises(Issue, match="当前项目"):
        app.upload(file, "private-demo", "projects/other/assets/map", True)
    with pytest.raises(Issue, match="单独授权"):
        app.upload(file, "private-demo", dest, True)
    client.assert_not_called()


def test_geoserver_classification_only(plan, tmp_path, monkeypatch):
    from xml.etree import ElementTree as ET
    from .geoserver import GeoServer, style

    jobs = Jobs(tmp_path / "jobs")
    monkeypatch.setattr(app, "jobs", jobs)
    key = "a" * 32
    job = {"id": key, "stage": "export", "state": "运行", "plan": plan.model_dump(mode="json")}
    jobs.update(job)
    raster = jobs.root / (key + ".tif")
    raster.touch()
    c = TestClient(app.app, base_url=BASE_URL, headers={"X-LandAtlas": "3"})
    assert c.post(f"/api/jobs/{key}/publish").status_code == 400

    calls = []
    monkeypatch.setattr(app, "GeoServer", lambda: type("Publisher", (), {
        "publish": staticmethod(lambda *args: calls.append(args)),
    })())
    jobs.update(job, state="成功")
    assert c.post(f"/api/jobs/{key}/publish").json() == {"wms": f"/api/jobs/{key}/wms"}
    assert calls[0][:2] == ("result_" + key, raster)
    assert c.post("/api/jobs/invalid/publish").status_code == 400

    tree = ET.fromstring(style("test", plan.classes))
    entries = tree.findall(".//{http://www.opengis.net/sld}ColorMapEntry")
    assert [(e.get("quantity"), e.get("opacity")) for e in entries] == [
        ("0", "0"), ("1", None), ("2", None),
    ]
    monkeypatch.setenv("LANDATLAS_GEOSERVER_URL", "http://example.test:8081/geoserver")
    monkeypatch.setenv("LANDATLAS_GEOSERVER_USER", "test")
    monkeypatch.setenv("LANDATLAS_GEOSERVER_PASSWORD", "test")
    with pytest.raises(Issue, match="本机的 HTTP 地址"):
        GeoServer()


def test_resume_never_requests_authorization(monkeypatch, tmp_path):
    monkeypatch.setattr(app, "CRED", tmp_path / "missing")
    monkeypatch.setattr(
        app.subprocess, "run", lambda *a, **kw: pytest.fail("不得弹出授权窗口")
    )
    with pytest.raises(Issue, match="手动授权"):
        app.connect(app.Login(project="test-project", resume=True))


def test_tile_cache_and_expired_handle(monkeypatch):
    from functools import lru_cache

    calls = []

    @lru_cache
    def fake(key, layer):
        def fetch(*coords):
            calls.append(coords)
            if len(calls) == 1:
                raise Exception("Map not found")
            return b"test-tile"

        class Map:
            fetch_tile = staticmethod(fetch)

        return Map()

    monkeypatch.setattr(app, "fetcher", fake)
    monkeypatch.setattr(app, "state", {"connected": True, "project": "test-project"})
    for _ in range(2):
        assert app.tile("id", "true", 4, 2, 3).body == b"test-tile"
    assert calls == [(2, 3, 4), (2, 3, 4)] and app.inflight == 0
    app.cached_tile.cache_clear()


def test_district_geometry(monkeypatch):
    from . import reference
    from shapely.geometry import box, mapping, shape

    known = {
        str(i): {"geometry": mapping(box(117 + i, 37, 118 + i, 38))} for i in (0, 1, 3)
    }
    monkeypatch.setattr(reference, "counties", lambda: known)
    result = reference.area(reference.Selection(codes=list(known), periods=6))
    polygon = shape(result["area"])
    assert polygon.is_valid and polygon.area == 3 and len(polygon.geoms) == 2
    assert result["scale"] >= 60
    for codes in [["1", "1"], ["2"]]:
        with pytest.raises(Issue):
            reference.area(reference.Selection(codes=codes, periods=2))


def test_local_classification_respects_polygon_and_nodata(monkeypatch, tmp_path, plan):
    from . import reference
    from rasterio.io import MemoryFile
    from rasterio.transform import from_origin

    monkeypatch.setattr(reference, "ROOT", tmp_path)
    path = reference.path_for("clcd", 2020)
    path.parent.mkdir()
    plan.area["coordinates"][0].pop(2)
    g = grid(plan)
    data = np.ones((g["h"], g["w"]), dtype="uint8")
    data[75, 20] = 0
    with rasterio.open(
        path,
        "w",
        driver="GTiff",
        width=g["w"],
        height=g["h"],
        count=1,
        crs="EPSG:32650",
        transform=from_origin(g["x"], g["y"], 30, 30),
        nodata=0,
        dtype="uint8",
    ) as dst:
        dst.write(data, 1)
    with MemoryFile(reference.clip_clcd(2020, plan).body) as mem, mem.open() as ds:
        out = ds.read(1)
        assert ds.nodata == 0 and ds.crs.to_epsg() == 32650
        assert out[75, 20] == 0 and out[75, 21] == 1 and out[20, 75] == 0
    with pytest.raises(Issue, match="缺少"):
        reference.clip_clcd(2025, plan)
    with pytest.raises(Issue, match="越界"):
        reference.tile("clcd", 2020, 7, 128, 0)


def test_transport_reuses_discovery_only(monkeypatch):
    from types import SimpleNamespace
    from .transport import EarthTransport

    calls = []

    def request(method, url, **opts):
        calls.append((url, opts["timeout"]))
        return SimpleNamespace(headers={}, status_code=200, content=b"ok")

    transport = EarthTransport()
    monkeypatch.setattr(
        transport.thread, "session", SimpleNamespace(request=request), raising=False
    )
    for _ in range(2):
        transport.request("https://example.invalid/$discovery/rest")
        transport.request("https://example.invalid/tiles/123")
    assert len(calls) == 3 and all(opts == (12, 25) for _, opts in calls)


@pytest.mark.parametrize(
    "change, expected",
    [
        (lambda p: p["periods"][1].update(year=2020), "2020 年重复"),
        (lambda p: p["periods"][0].update(cloud=135), "最大云量"),
        (lambda p: p["periods"][0].update(end="2020-02-31"), "结束日"),
        (lambda p: p["periods"][0].update(start="2020-06-01"), "前后有序"),
        (lambda p: p["classes"][1].update(code=1), "编码"),
        (lambda p: p["classes"][1].update(name=" 1 "), "名称"),
        (lambda p: p["classes"][1].update(color="red"), "颜色"),
        (lambda p: p["area"]["coordinates"][0].pop(), "闭合"),
        (lambda p: p["area"].update(coordinates=[[[0, 0], [1, 1], [1, 0], [0, 1], [0, 0]]]), "自交"),
        (lambda p: p["samples"][0].update(geometry=dict(type="Point", coordinates=[36, 117])), "经纬度"),
        (lambda p: p["samples"][0].update(geometry=dict(type="Point", coordinates=[116, 37])), "超出研究区"),
        (lambda p: p["samples"][0].update(source="   "), "标签来源"),
        (lambda p: p["samples"][0].update(year=2021), "不在当前年份"),
        (lambda p: p["samples"][0].update(code=99), "未在地类字典"),
        (lambda p: p["samples"][0].update(role="unknown"), "用途"),
        (lambda p: p["samples"][1].update(geometry=p["samples"][0]["geometry"]), "重叠"),
        (lambda p: p["samples"][1]["geometry"].update(coordinates=[117.770000001, 37.99]), "同一目标像元"),
        (lambda p: p["samples"][3].update(parcel="0"), "同一地块"),
    ],
)
def test_dirty_import(plan, change, expected):
    # 提示必须能指出出错位置。失败时不得写任务或联系云端。
    doc = plan.model_dump(mode="json")
    change(doc)
    client = TestClient(app.app, base_url=BASE_URL, headers={"X-LandAtlas": "3"})
    r = client.post("/api/check-import", json=doc)
    assert r.status_code in (400, 422), r.status_code
    assert expected in r.json()["detail"]
    assert "Traceback" not in r.text


def test_incomplete_draft_permitted_but_not_training(plan):
    plan.samples = plan.samples[:1]
    plan.samples[0].reviewed = False
    assert app.check_import(plan) == plan
    with pytest.raises(Issue, match="尚未复核"):
        check_labels(plan, 2020, grid(plan), "validate")


def test_local_reference_comparison(tmp_path, monkeypatch):
    from . import reference
    from rasterio.transform import from_origin

    monkeypatch.setattr(reference, "ROOT", tmp_path)
    g = reference.ComparisonGrid(epsg=32650, x=500030, y=4000000, w=3, h=2, dx=30, dy=-30)
    with pytest.raises(Issue, match="缺少"):
        reference.compare_clcd(2020, g)
    path = reference.path_for("clcd", 2020)
    path.parent.mkdir()
    with rasterio.open(path, "w", driver="GTiff", width=3, height=2, count=1, dtype="uint8",
                       crs="EPSG:32650", transform=from_origin(500000, 4000000, 30, 30), nodata=0) as f:
        f.write(np.array([[1, 2, 5], [4, 0, 9]], dtype="uint8"), 1)
    # 项目向东偏移一个像元，边界以外只能返回缺测，不能重复边缘值。
    assert reference.compare_clcd(2020, g).body == bytes([2, 5, 0, 0, 9, 0])
    with pytest.raises(Issue, match="重合"):
        reference.compare_clcd(2020, g.model_copy(update={"x": 550000}))
    with rasterio.open(path, "r+") as f:
        f.write(np.full((2, 3), 255, dtype="uint8"), 1)
    with pytest.raises(Issue, match="未知编码"):
        reference.compare_clcd(2020, g)
    with pytest.raises(Issue, match="没有"):
        reference.practice(2021)


def test_corrupt_scene_does_not_disable_district_picker(tmp_path, monkeypatch):
    from . import reference

    monkeypatch.setattr(reference, "ROOT", tmp_path)
    monkeypatch.setattr(reference, "districts", lambda: {"counties": ["示例县"]})
    path = reference.path_for("true", 2020)
    path.parent.mkdir()
    path.write_bytes(b"broken")
    info = reference.catalog()
    assert info["counties"] == ["示例县"]
    assert not info["scenes"] and "2020" in info["warnings"][0]


# XYZ 返回纯 PNG，地理位置由瓦片行列号提供。
@pytest.mark.filterwarnings("ignore:Dataset has no geotransform:rasterio.errors.NotGeoreferencedWarning")
def test_overview_is_satellite_not_a_land_cover_map(tmp_path, monkeypatch):
    from rasterio.io import MemoryFile
    from rasterio.transform import from_bounds
    from . import reference

    monkeypatch.setattr(reference, "ROOT", tmp_path)
    path = reference.path_for("rgb", 2020)
    path.parent.mkdir()
    edge = 20037508.342789244
    # 选取覆盖整幅测试瓦片的固定反射率，逐通道核对真彩色、近红外及透明度。
    with rasterio.open(
        path, "w", driver="GTiff", count=4, width=256, height=256,
        transform=from_bounds(-edge, -edge, edge, edge, 256, 256),
        crs="EPSG:3857", dtype="uint8", nodata=0,
    ) as dst:
        for i, band in enumerate(("nir", "red", "green", "blue"), 1):
            dst.write(np.full((256, 256), 10 * i, dtype="uint8"), i)
            dst.set_band_description(i, band)
        dst.update_tags(year=2020, sensor="L8", period="04-06", composite="median")
    assert reference.catalog()["overviews"][2020]["name"].startswith("Landsat 8")
    reference.render.cache_clear()
    try:
        for kind, rgb in [("rgb", [20, 30, 40]), ("nir", [10, 20, 30])]:
            with MemoryFile(reference.tile(kind, 2020, 0, 0, 0).body) as mem, mem.open() as image:
                assert image.read()[:, 100, 100].tolist() == rgb + [255]
    finally:
        reference.render.cache_clear()
    with rasterio.open(path, "r+") as dst:
        dst.update_tags(year=2019)
    assert not reference.catalog()["overviews"]
    with rasterio.open(
        path, "w", driver="GTiff", count=1, width=256, height=256,
        transform=from_bounds(-edge, -edge, edge, edge, 256, 256),
        crs="EPSG:3857", dtype="uint8", nodata=0,
    ) as dst:
        dst.write(np.ones((256, 256), dtype="uint8"), 1)
    info = reference.catalog()
    assert not info["overviews"] and "2020" in info["warnings"][0]


def test_classroom_index_mask():
    from .gangcheng import features, NODATA
    raw = np.array([[300, 200, 100, 400, 500, 600], [0] * 6, [NODATA] * 6], dtype=np.int16).T
    values, valid = features(raw, ["NDVI", "NDWI", "NDBI"])
    assert valid.tolist() == [True, False, False]
    np.testing.assert_allclose(values[0], [.03, .02, .01, .04, .05, .06, .6, -1 / 3, 1 / 9], atol=1e-6)


@pytest.fixture
def classroom_data(tmp_path, monkeypatch, plan):
    from . import gangcheng as gc
    monkeypatch.setattr(gc, "ROOT", tmp_path)
    monkeypatch.setattr(gc.reference, "counties", lambda: {"370117": {"geometry": plan.area}})
    work = gc.plan()
    work.samples = plan.samples
    g = grid(work)
    for year in (2020, 2025):
        p = gc.period(year)
        # 为不同类别设置可重复的光谱，检查分类器能复原标签和类别原码。
        with rasterio.open(tmp_path / f"S2_{year}.tif", "w", driver="GTiff", crs="EPSG:32650",
                           transform=rasterio.transform.from_origin(g["x"], g["y"], 10, 10),
                           count=6, dtype="int16", width=g["w"], height=g["h"], nodata=gc.NODATA) as ds:
            a = np.full((6, g["h"], g["w"]), 1000, dtype=np.int16)
            for s in work.samples:
                r, c = ds.index(*projection(32650)(*s.geometry["coordinates"]))
                a[3, r, c] = 3500 if s.code == 1 else 200
            ds.descriptions = tuple(engine.BANDS)
            ds.write(a)
            ds.update_tags(year=year, district="370117", start=str(p.start), end=str(p.end), sensor="S2",
                           dataset=engine.SENSORS["S2"], composite="median", scale_factor=0.0001,
                           cloud=80, valid=100, inside=100, items=json.dumps([dict(date=str(p.start),
                           id=engine.SENSORS["S2"] + "/test")]))
    return work


def test_classroom_damage_and_extent(classroom_data, tmp_path):
    from . import gangcheng as gc
    assert list(gc.catalog()["scenes"]) == [2020, 2025]
    work = classroom_data
    work.scale = 30
    with pytest.raises(Issue, match="10 米"):
        gc.check_plan(work)
    work.scale = 10
    work.periods[0].sensor = "L8"
    with pytest.raises(Issue, match="Sentinel-2"):
        gc.check_plan(work)
    (tmp_path / "S2_2020.tif").write_bytes(b"bad")
    with pytest.raises(Issue, match="2020 年"):
        gc.catalog()


@pytest.mark.parametrize("algorithm", ["CART", "RF", "SVM"])
def test_classroom_no_cloud(classroom_data, tmp_path, monkeypatch, algorithm):
    from . import gangcheng as gc
    monkeypatch.setattr(engine, "scenes", lambda *_: pytest.fail("本机任务不应联网"))
    work = classroom_data
    work.periods[0].algorithm = algorithm
    work.periods[0].cost = 100
    runner = Jobs(tmp_path / "jobs")
    key = ""
    for stage in ["preview", "validate", "test", "export"]:
        t = Task(plan=work, year=2020, stage=stage, parent=key, confirmed=True)
        key = runner.submit(t, gc.PROJECT)
        runner.pool.submit(lambda: None).result(timeout=60)
        job = runner.get(key)
        assert job["state"] == "成功", job["detail"]
    report = job["result"]
    assert report["validate"]["labels"] == {"train": 2, "valid": 2}
    assert report["test"]["training"] == [1, 1]
    assert report["test"]["matrix"] == [[1, 0], [0, 1]]
    with rasterio.open(runner.root / (key + ".tif")) as ds:
        values = ds.read(1)
        assert set(np.unique(values)) == {0, 1, 2}
        assert np.count_nonzero(values) == report["validPixels"]
    runner.pool.shutdown()


def test_classroom_preview_while_classifying(classroom_data, tmp_path):
    from . import gangcheng as gc
    runner = Jobs(tmp_path / "queue")
    release = Event()
    # 暂时占住分类线程，验证新窗口的本机预览不依赖排队任务完成。
    busy = runner.pool.submit(release.wait, 10)
    try:
        t = Task(plan=classroom_data, year=2020, stage="preview", confirmed=True)
        key = runner.submit(t, gc.PROJECT)
        assert runner.get(key)["state"] == "成功"
        assert not busy.done()
    finally:
        release.set()
        runner.pool.shutdown()


def test_laiwu_draft_and_preflight(classroom_data, tmp_path, monkeypatch):
    from . import gangcheng as gc
    from . import reference
    import shutil

    monkeypatch.setattr(reference, "ROOT", tmp_path)
    monkeypatch.setattr(reference, "counties", lambda: {"370116": {"geometry": classroom_data.area}})
    path = tmp_path / "laiwu"
    path.mkdir()
    for y in (2020, 2025):
        f = path / f"S2_{y}.tif"
        shutil.copyfile(tmp_path / f.name, f)
        with rasterio.open(f, "r+") as ds:
            ds.update_tags(district="370116")
    work = gc.plan("laiwu")
    assert [p.year for p in work.periods] == [2020, 2025]
    assert not work.samples and len(work.classes) == 4
    work.classes = classroom_data.classes
    work.samples = [s.model_copy(update={"year": y}) for y in (2020, 2025) for s in classroom_data.samples]
    client = TestClient(app.app, base_url=BASE_URL, headers={"X-LandAtlas": "3"})
    assert client.get("/api/laiwu").json()["project"] == "local:laiwu"
    doc = work.model_dump(mode="json")
    assert client.post("/api/laiwu/check-import", json=doc).json() == doc
    # 缺失、损坏或其他区县的文件不能替代个人样本。辅助稿不改变普通入口默认计划。
    seed = path / "辅助标注.json"
    assert not client.get("/api/laiwu").json()["hasAssisted"]
    assert client.get("/api/laiwu/assisted").status_code == 400
    for invalid in ("{", "null", json.dumps({"codes": ["370117"], "plan": doc})):
        seed.write_text(invalid)
        assert "原稿已保留" in client.get("/api/laiwu/assisted").json()["detail"]
    seed.write_text(json.dumps({"codes": ["370116"], "plan": doc}))
    catalog = client.get("/api/laiwu").json()
    assert catalog["hasAssisted"] and not catalog["plan"]["samples"]
    assert client.get("/api/laiwu/assisted").json() == doc
    before = set(app.jobs.root.glob("*.json"))
    assert client.post("/api/laiwu/preflight", json=doc).json() == {"2020": 6, "2025": 6}
    assert before == set(app.jobs.root.glob("*.json"))
    doc["samples"].pop()
    reason = client.post("/api/laiwu/preflight", json=doc).json()["detail"]
    assert "2025" in reason and "独立测试" in reason
    doc["samples"][0]["reviewed"] = False
    assert "尚未复核" in client.post("/api/laiwu/preflight", json=doc).json()["detail"]
    with rasterio.open(path / "S2_2025.tif", "r+") as ds:
        ds.update_tags(district="370117")
    assert client.get("/api/laiwu").status_code == 400


def test_laiwu_large_grid_only_for_checked_boundary(monkeypatch, plan):
    from . import gangcheng as gc
    polygon = {"type": "Polygon", "coordinates": [[[117.35, 36.06], [117.94, 36.06],
               [117.94, 36.55], [117.35, 36.55], [117.35, 36.06]]]}
    monkeypatch.setattr(gc.reference, "counties",
                        lambda: {"370116": {"geometry": polygon}, "370117": {"geometry": plan.area}})
    work = gc.plan("laiwu")
    g = gc.check_plan(work, "laiwu")
    assert 16_000_000 < g["w"] * g["h"] <= 32_000_000
    with pytest.raises(Issue, match="1600 万"):
        grid(work)
    with pytest.raises(Issue, match="钢城区"):
        gc.check_plan(work)
    work.area = plan.area
    with pytest.raises(Issue, match="莱芜区"):
        gc.check_plan(work, "laiwu")


def test_repeat_only_for_local_laiwu(classroom_data, tmp_path, monkeypatch):
    from . import gangcheng as gc

    work = classroom_data
    work.periods = [work.periods[0], work.periods[-1]]
    work.periods[0].trees = 5
    monkeypatch.setattr(gc, "directory", lambda region: tmp_path)
    monkeypatch.setattr(gc.reference, "counties", lambda: {
        code: {"geometry": work.area} for code in ("370116", "370117")
    })
    runner = Jobs(tmp_path / "jobs")

    def run(stage, parent=""):
        t = Task(plan=work, year=2020, stage=stage, parent=parent, confirmed=True)
        key = runner.submit(t, project)
        runner.pool.submit(lambda: None).result(timeout=30)
        return runner.get(key)

    try:
        project = gc.PROJECT
        valid = run("validate", run("preview")["id"])
        assert run("test", valid["id"])["state"] == "成功"
        assert "测试地块已用于" in run("test", valid["id"])["detail"]

        project = "local:laiwu"
        with rasterio.open(tmp_path / "S2_2020.tif", "r+") as ds:
            ds.update_tags(district="370116")
        tasks = set()
        for features in (["NDVI", "NDWI"], ["NDVI", "NDWI"], ["NDVI", "NDWI", "NDBI"]):
            work.periods[0].features = features
            valid = run("validate", run("preview")["id"])
            test = run("test", valid["id"])
            assert test["state"] == "成功", test["detail"]
            assert test["result"]["test"]["classroom"]
            tasks.add(test["result"]["test"]["task"])
        assert len(tasks) == 3
        exported = run("export", test["id"])
        assert exported["state"] == "成功" and exported["result"]["test"]["classroom"]

        # 单次运行内，训练与测试仍不能重复使用同一个位置。
        work.samples[-1].geometry = work.samples[0].geometry
        assert run("test", valid["id"])["state"] == "失败"
    finally:
        runner.pool.shutdown()

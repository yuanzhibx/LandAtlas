"""仅供当前电脑单用户使用的同源服务。"""

import json
import logging
import os
import re
import subprocess
import sys
import uuid
from functools import lru_cache
from pathlib import Path
from threading import BoundedSemaphore, RLock
from typing import Literal

import ee
import rasterio
import uvicorn
from fastapi import FastAPI, Form, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from google.cloud import storage
from google.oauth2.credentials import Credentials
from pydantic import Field

from . import gangcheng
from .engine import BANDS, tiles
from .reference import render_file, router as reference_router
from .transport import EarthTransport
from .geoserver import GeoServer
from .jobs import Jobs, Task, message, selected
from .schema import (
    Category,
    Issue,
    Model,
    Plan,
    Sample,
    asset_id,
    check_labels,
    geometry,
    grid,
    require,
)

ROOT = Path(__file__).resolve().parents[1]
SAMPLE = ROOT / "frontend/src/land/sample.local"
HOME = Path(os.getenv("LANDATLAS_HOME", Path.home() / ".landatlas"))
HOME.mkdir(parents=True, exist_ok=True, mode=0o700)
HOME.chmod(0o700)
PRIVATE = HOME / "google"
CRED = PRIVATE / ".config/earthengine/credentials"
jobs = Jobs(HOME / "jobs")
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(reference_router)
auth = RLock()
tile_slots = BoundedSemaphore(3)
inflight = 0
state = {"project": "", "connected": False}
credentials = None
logging.getLogger("googleapiclient").setLevel(logging.CRITICAL)
logging.getLogger("google.auth").setLevel(logging.CRITICAL)


@app.middleware("http")
async def local(request: Request, call_next):
    host = request.headers.get("host", "")
    origin = request.headers.get("origin")
    if (
        not re.fullmatch(r"(127\.0\.0\.1|localhost)(:\d+)?", host)
        or origin
        and origin != "http://" + host
        or request.headers.get("sec-fetch-site") == "cross-site"
        or (request.method != "GET" and request.headers.get("x-landatlas") != "3")
    ):
        return Response(status_code=403)
    try:
        res = await call_next(request)
    except rasterio.errors.RasterioError:
        return JSONResponse({"detail": "无法读取本机栅格，请检查影像是否完整、投影是否正确。"}, status_code=400)
    except Exception as exc:
        return JSONResponse({"detail": message(exc)}, status_code=400)
    res.headers["X-Frame-Options"] = "DENY"
    res.headers["Cross-Origin-Resource-Policy"] = "same-origin"
    res.headers["Referrer-Policy"] = "no-referrer"
    if request.url.path.startswith("/api/"):
        res.headers["Cache-Control"] = "no-store"
    return res


@app.exception_handler(RequestValidationError)
async def invalid(request, exc):
    # 只返回字段位置与修正建议，避免把整份样本或底层异常显示在课堂界面。
    err = exc.errors()[0]
    loc = err["loc"][1:]
    names = {
        "periods": "年度设置", "samples": "样本", "classes": "地类", "year": "年份",
        "code": "地类编码", "color": "颜色", "name": "名称", "role": "样本用途",
        "source": "标签来源", "parcel": "地块标识", "reviewed": "复核状态",
        "start": "起始日", "end": "结束日", "features": "特征", "algorithm": "算法",
        "area": "研究区", "geometry": "几何", "sensor": "传感器", "scale": "像元边长",
        "cloud": "最大云量", "epsg": "投影编号", "project": "Google Cloud 项目 ID",
        "trees": "树的数量", "seed": "随机种子", "leaves": "叶节点数", "codes": "县区代码",
    }
    label = " · ".join(
        f"第 {k + 1} 项" if isinstance(k, int) else names.get(k, "参数")
        for k in loc if k != "plan"
    ) or "输入数据"
    hint = {
        "cloud": "请输入 0 至 100 的整数百分比。",
        "source": "请填写 1 至 150 个字符的来源。",
        "role": "请选择训练、验证或独立测试。",
        "start": "请输入有效的年月日。", "end": "请输入有效的年月日。",
        "trees": "请填写 1 至 500 的整数。", "scale": "请填写 1 至 10000 的整数米数。",
        "color": "请使用六位十六进制颜色，例如 #148454。",
        "project": "请核对项目 ID，使用 6 至 30 位小写字母、数字或连字符，以字母开头。",
    }.get(loc[-1] if loc else "", "请检查必填项、数值范围或文件格式。")
    return JSONResponse({"detail": label + " · " + hint}, 422)


class Login(Model):
    project: str = Field(pattern="^[a-z][a-z0-9-]{4,28}[a-z0-9]$")
    switch: bool = False
    storage: bool = False
    resume: bool = False


def connected():
    require(state["connected"], "请先连接 Google Earth Engine。")
    return state["project"]


# 研究区仅由本机服务按年份读取，不将影像或县界打入前端发布包。
@app.get("/api/local-sample")
def local_sample():
    region = SAMPLE / "region.json"
    boundary = SAMPLE / "boundary.geojson"
    if not region.is_file() or not boundary.is_file():
        return None
    info = json.loads(region.read_text(encoding="utf-8"))
    years = info.get("years", [])
    if (
        info.get("product") != "CLCD"
        or len(years) < 2
        or not all(
            type(year) is int and (SAMPLE / f"CLCD_{year}.tif").is_file()
            for year in years
        )
    ):
        return None
    info["zones"] = json.loads(boundary.read_text(encoding="utf-8"))
    return info


@app.get("/api/local-sample/{year}")
def sample_image(year: int):
    path = SAMPLE / f"CLCD_{year}.tif"
    if not path.is_file():
        return Response(status_code=404)
    return FileResponse(path, media_type="image/tiff")


@app.get("/api/status")
def status():
    return {**state, "saved": CRED.is_file()}


def reset():
    global credentials
    require(not inflight, "地图正在加载，请稍后再切换账号。")
    require(not jobs.running, "请先取消或完成运行中的任务。")
    state.update(connected=False, project="")
    credentials = None
    ee.Reset()
    fetcher.cache_clear()
    cached_tile.cache_clear()


@app.post("/api/logout")
def logout():
    with auth:
        reset()
        CRED.unlink(missing_ok=True)
        return status()


@app.post("/api/connect")
def connect(data: Login):
    global credentials
    with auth:
        if data.resume:
            require(
                CRED.is_file() and not data.switch and not data.storage,
                "请手动授权后连接。",
            )
            if state["connected"]:
                return status()
        elif (
            state["connected"]
            and state["project"] == data.project
            and not data.switch
            and not data.storage
        ):
            ee.Number(1).getInfo()
            return status()
        reset()
        PRIVATE.mkdir(exist_ok=True, mode=0o700)
        if data.switch or data.storage or not CRED.exists():
            # 子进程隔离 SDK 的默认配置，不改用户已有的 Earth Engine 或 gcloud 凭据。
            code = """import os,ee,sys
os.umask(0o077)
scopes=['https://www.googleapis.com/auth/earthengine']
if sys.argv[1]=='upload': scopes.append('https://www.googleapis.com/auth/devstorage.read_write')
flow=ee.oauth.Flow('localhost:0',scopes=scopes)
import webbrowser
webbrowser.open_new(flow.auth_url+'&access_type=offline&prompt=select_account%20consent')
flow.save_code()
"""
            login = subprocess.run(
                [sys.executable, "-c", code, "upload" if data.storage else "ee"],
                env={**os.environ, "HOME": str(PRIVATE)},
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=300,
            )
            require(
                login.returncode == 0 and CRED.is_file(),
                "授权未完成或被拒绝，请在浏览器完成 Google 授权。",
            )
        CRED.chmod(0o600)
        doc = json.loads(CRED.read_text())
        credentials = Credentials(
            None,
            refresh_token=doc["refresh_token"],
            token_uri=ee.oauth.TOKEN_URI,
            client_id=doc.get("client_id", ee.oauth.CLIENT_ID),
            client_secret=doc.get("client_secret", ee.oauth.CLIENT_SECRET),
            scopes=doc["scopes"],
        )
        ee.data.setMaxRetries(2)
        ee.Initialize(
            credentials=credentials,
            project=data.project,
            http_transport=EarthTransport(),
        )
        ee.Number(1).getInfo()
        state.update(project=data.project, connected=True)
        return status()


@app.post("/api/estimate")
def estimate(plan: Plan):
    return grid(plan)


@app.post("/api/check-import")
def check_import(plan: Plan):
    # 先检查整份候选草稿，成功后才允许前端替换旧数据。未采齐样本也可保存。
    g = grid(plan)
    if plan.samples:
        check_labels(plan, None, g, "import")
    return plan


def register_classroom(region):
    # 路由只注册已配置的行政区。请求不能指定其他文件夹或伪造本机任务所属区域。
    prefix = "/api/" + region
    project = "local:" + region

    @app.get(prefix)
    def classroom():
        data = gangcheng.catalog(region)
        if region == "laiwu":
            data["hasAssisted"] = (gangcheng.directory(region) / "辅助标注.json").is_file()
        return data

    @app.post(prefix + "/estimate")
    def classroom_estimate(plan: Plan):
        return gangcheng.check_plan(plan, region)

    @app.post(prefix + "/check-import")
    def classroom_import(plan: Plan):
        g = gangcheng.check_plan(plan, region)
        if plan.samples:
            check_labels(plan, None, g, "import")
        return plan

    @app.post(prefix + "/preflight")
    def classroom_preflight(plan: Plan):
        return gangcheng.preflight(plan, region)

    @app.post(prefix + "/jobs")
    def classroom_submit(t: Task):
        return {"id": jobs.submit(t, project)}

    @app.get(prefix + "/tiles/{key}/{z}/{x}/{y}")
    def classroom_result(key: str, z: int, x: int, y: int):
        require(0 <= z <= 20 and 0 <= x < 2**z and 0 <= y < 2**z, "分类瓦片越界。")
        job = jobs.get(key)
        path = jobs.root / (key + ".tif")
        require(job["project"] == project and job["stage"] == "export"
                and job["state"] == "成功" and path.is_file(), "请先生成本年的本机分类图。")
        data = render_file(path, job["year"], "result", z, x, y, job["plan"]["classes"])
        return Response(data, media_type="image/png")


for district in gangcheng.DISTRICTS:
    register_classroom(district)


@app.get("/api/laiwu/assisted")
def laiwu_assisted():
    # 只允许读取本机固定位置的课前草稿。普通入口不载入样本，缺失或损坏时也不替换原稿。
    path = gangcheng.directory("laiwu") / "辅助标注.json"
    try:
        doc = json.loads(path.read_bytes())
        if not isinstance(doc, dict) or doc.get("codes") != ["370116"]:
            raise ValueError
        plan = Plan.model_validate(doc.get("plan"))
    except (OSError, ValueError):
        raise Issue("莱芜区辅助标注缺失或格式不正确，请检查本机辅助标注文件。原稿已保留。") from None
    gangcheng.preflight(plan, "laiwu")
    return plan


@app.post("/api/jobs")
def submit(t: Task):
    with auth:
        return {"id": jobs.submit(t, connected())}


@app.get("/api/jobs/{key}")
def read(key: str):
    j = jobs.get(key)
    return {k: v for k, v in j.items() if k != "plan"}


@app.post("/api/jobs/{key}/retry")
def retry(key: str):
    with auth:
        job = jobs.get(key)
        project = job["project"] if job["project"] in gangcheng.PROJECTS else connected()
        require(
            job["state"] in ("失败", "已取消") and job["project"] == project,
            "只可重试当前项目失败或取消的任务。",
        )
        return {
            "id": jobs.submit(
                Task(**{k: job[k] for k in Task.model_fields}), project, key
            )
        }


@app.post("/api/jobs/{key}/cancel")
def stop(key: str):
    jobs.cancel(key)
    return {"id": key}


@app.get("/api/jobs/{key}/file")
def raster(key: str):
    j = jobs.get(key)
    require(
        j["stage"] == "export" and j["state"] == "成功", "请等待该年分类图校验成功。"
    )
    return FileResponse(
        jobs.root / (key + ".tif"),
        media_type="image/tiff",
        filename=f"LandAtlas_{j['year']}.tif",
    )


@app.post("/api/jobs/{key}/publish")
def publish_result(key: str):
    job = jobs.get(key)
    path = jobs.root / (key + ".tif")
    require(
        job["stage"] == "export" and job["state"] == "成功" and path.is_file(),
        "请先完成该年分类成果的回传与校验。",
    )
    GeoServer().publish("result_" + key, path, job)
    return {"wms": f"/api/jobs/{key}/wms"}


@app.get("/api/jobs/{key}/wms")
def result_wms(key: str, request: Request):
    job = jobs.get(key)
    require(job["stage"] == "export" and job["state"] == "成功", "该任务没有可查看的分类成果。")
    params = {k.upper(): v for k, v in request.query_params.items()}
    try:
        width, height = int(params.get("WIDTH", "")), int(params.get("HEIGHT", ""))
    except ValueError:
        raise Issue("成果地图的尺寸无效。") from None
    return Response(
        GeoServer().tile("result_" + key, params.get("BBOX", ""), width, height),
        media_type="image/png",
    )


@lru_cache(maxsize=16)
def fetcher(key, layer):
    j = jobs.get(key)
    require(
        j["project"] == connected()
        and j["stage"] == "preview"
        and j["state"] == "成功",
        "请重新预览。",
    )
    plan = Plan.model_validate(j["plan"])
    return tiles(
        plan, selected(plan, j["year"]), j["grid"], j["result"]["items"], layer
    )


@lru_cache(maxsize=192)
def cached_tile(handle, x, y, z):
    return handle.fetch_tile(x, y, z)


@app.get("/api/tiles/{key}/{layer}/{z}/{x}/{y}")
def tile(
    key: str, layer: Literal["true", "false", "obs", "missing"], z: int, x: int, y: int
):
    require(0 <= z <= 22 and 0 <= x < 2**z and 0 <= y < 2**z, "瓦片越界。")
    global inflight
    # 仅创建地图、切换账号时使用同一把锁，慢瓦片不再阻塞整幅地图。
    with tile_slots:
        with auth:
            connected()
            handle = fetcher(key, layer)
            inflight += 1
        try:
            data = cached_tile(handle, x, y, z)
            return Response(data, media_type="image/png")
        except Exception as exc:
            # 只对地图标识失效重新申请，暂时性网络故障由 SDK 退避处理。
            if not any(
                t in str(exc).lower()
                for t in ("map not found", "map id", "expired", "404")
            ):
                raise
            with auth:
                if fetcher(key, layer) is handle:
                    fetcher.cache_clear()
                renewed = fetcher(key, layer)
            return Response(cached_tile(renewed, x, y, z), media_type="image/png")
        finally:
            with auth:
                inflight -= 1


class Asset(Model):
    path: str


@app.post("/api/boundary")
def boundary(data: Asset):
    with auth:
        connected()
        raw = ee.FeatureCollection(asset_id(data.path)).geometry(1).getInfo()
        doc = {k: raw[k] for k in ("type", "coordinates")}
        geometry(doc)
        return doc


class Labels(Asset):
    samples: list[Sample] = Field(min_length=1, max_length=4000)
    classes: list[Category]
    confirmed: bool


def destination(path):
    require(
        asset_id(path).startswith("projects/" + connected() + "/assets/"),
        "目标必须在当前项目的 assets 目录内。",
    )
    return path


@app.post("/api/samples/save")
def save(data: Labels):
    with auth:
        dest = destination(data.path)
        require(data.confirmed, "请确认样本上传。")
        features = []
        for s in data.samples:
            geometry(s.geometry, True)
            props = s.model_dump(exclude={"geometry"})
            props["reviewed"] = int(props["reviewed"])
            props["dictionary"] = json.dumps(
                [c.model_dump() for c in data.classes], ensure_ascii=False
            )
            features.append(ee.Feature(ee.Geometry(s.geometry), props))
        task = ee.batch.Export.table.toAsset(
            ee.FeatureCollection(features),
            description="LandAtlas_samples",
            assetId=dest,
        )
        task.start()
        return {"id": task.id}


@app.post("/api/samples/load")
def load(data: Asset):
    with auth:
        connected()
        rows = (
            ee.FeatureCollection(asset_id(data.path)).limit(4001).getInfo()["features"]
        )
        require(0 < len(rows) <= 4000, "样本数量需在 1 至 4000 条之间。")
        out = []
        for row in rows:
            attrs = {
                k: row["properties"][k] for k in Sample.model_fields if k != "geometry"
            }
            geo = {k: row["geometry"][k] for k in ("type", "coordinates")}
            geometry(geo, True)
            out.append(Sample(**attrs, geometry=geo))
        return {
            "classes": [
                Category.model_validate(c)
                for c in json.loads(rows[0]["properties"]["dictionary"])
            ],
            "samples": out,
        }


@app.get("/api/sync/{key}")
def sync(key: str):
    with auth:
        connected()
        require(re.fullmatch("[a-zA-Z0-9_-]+", key), "任务编号不正确。")
        return {"state": ee.data.getTaskStatus(key)[0]["state"]}


@app.post("/api/upload")
def upload(
    file: UploadFile, bucket: str = Form(), path: str = Form(), confirmed: bool = Form()
):
    with auth:
        dest = destination(path)
        require(
            confirmed and re.fullmatch("[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]", bucket),
            "请确认上传与现有私有存储桶。",
        )
        require(
            file.size
            and file.size <= 512 * 1024**2
            and file.file.read(4) in (b"II*\x00", b"MM\x00*"),
            "请选择不超过 512 MiB 的普通 GeoTIFF。",
        )
        file.file.seek(0)
        require(
            "https://www.googleapis.com/auth/devstorage.read_write"
            in (credentials.scopes or []),
            "请先单独授权存储桶读写。",
        )
        try:
            with rasterio.open(file.file, driver="GTiff") as src:
                require(
                    src.count == 6 and src.crs is not None,
                    "自有影像须为包含地理参考的六波段 GeoTIFF。",
                )
        except rasterio.errors.RasterioError:
            raise Issue("无法读取本地 GeoTIFF 的地理参考或波段信息。") from None
        file.file.seek(0)
        b = storage.Client(project=connected(), credentials=credentials).get_bucket(
            bucket
        )
        require(
            b.iam_configuration.public_access_prevention == "enforced"
            and b.iam_configuration.uniform_bucket_level_access_enabled,
            "仅允许已强制禁止公开访问、统一权限的存储桶。",
        )
        obj = b.blob("landatlas/" + uuid.uuid4().hex + ".tif")
        obj.upload_from_file(
            file.file, content_type="image/tiff", if_generation_match=0
        )
        uri = f"gs://{bucket}/{obj.name}"
        try:
            reply = ee.data.startIngestion(
                ee.data.newTaskId()[0],
                {
                    "name": dest,
                    "tilesets": [{"sources": [{"uris": [uri]}]}],
                    "bands": [
                        {"id": name, "tilesetBandIndex": i}
                        for i, name in enumerate(BANDS)
                    ],
                },
            )
        except Exception as e:
            raise Issue(message(e) + " 暂存文件位于 " + uri) from None
        return {"id": reply["id"], "uri": uri}


app.mount(
    "/", StaticFiles(directory=ROOT / "frontend/dist-v3", html=True, check_dir=False)
)

if __name__ == "__main__":
    os.umask(0o077)
    uvicorn.run(
        app,
        host="127.0.0.1",
        port=int(os.getenv("LANDATLAS_PORT", "8765")),
        access_log=False,
        proxy_headers=False,
    )

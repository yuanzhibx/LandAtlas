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
from threading import RLock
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

from .engine import BANDS, tiles
from .geoserver import GeoServer
from .jobs import Jobs, Task, message, selected
from .schema import (
    Category,
    Issue,
    Model,
    Plan,
    Sample,
    asset_id,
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
auth = RLock()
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
    key = ".".join(str(v) for v in exc.errors()[0]["loc"][1:])
    return JSONResponse({"detail": "请核对必填项、数值范围或格式 · " + key}, 422)


class Login(Model):
    project: str = Field(pattern="^[a-z][a-z0-9-]{4,28}[a-z0-9]$")
    switch: bool = False
    storage: bool = False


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
    require(not jobs.running, "请先取消或完成运行中的任务。")
    state.update(connected=False, project="")
    credentials = None
    ee.Reset()
    fetcher.cache_clear()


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
        ee.Initialize(credentials=credentials, project=data.project)
        ee.data.setDeadline(120000)
        ee.data.setMaxRetries(2)
        ee.Number(1).getInfo()
        state.update(project=data.project, connected=True)
        return status()


@app.post("/api/estimate")
def estimate(plan: Plan):
    return grid(plan)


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
        require(
            job["state"] in ("失败", "已取消") and job["project"] == connected(),
            "只可重试当前项目失败或取消的任务。",
        )
        return {
            "id": jobs.submit(
                Task(**{k: job[k] for k in Task.model_fields}), connected(), key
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


@app.get("/api/tiles/{key}/{layer}/{z}/{x}/{y}")
def tile(
    key: str, layer: Literal["true", "false", "obs", "missing"], z: int, x: int, y: int
):
    require(0 <= z <= 22 and 0 <= x < 2**z and 0 <= y < 2**z, "瓦片越界。")
    with auth:
        connected()
        try:
            return Response(
                fetcher(key, layer).fetch_tile(x, y, z), media_type="image/png"
            )
        except Exception:
            fetcher.cache_clear()
            raise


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

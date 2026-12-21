"""将已校验的分类 GeoTIFF 发布为本机 GeoServer 图层。"""

import base64
import http.client
import json
import math
import os
import re
from threading import Lock
from urllib.parse import urlencode
from xml.etree import ElementTree as ET

from .schema import Category, Issue, require

WORKSPACE = "landatlas"
PUBLISH = Lock()


def style(name, classes):
    root = ET.Element("StyledLayerDescriptor", version="1.0.0", xmlns="http://www.opengis.net/sld")
    layer = ET.SubElement(root, "NamedLayer")
    ET.SubElement(layer, "Name").text = name
    user = ET.SubElement(layer, "UserStyle")
    ET.SubElement(user, "Name").text = name
    rule = ET.SubElement(ET.SubElement(user, "FeatureTypeStyle"), "Rule")
    raster = ET.SubElement(rule, "RasterSymbolizer")
    colors = ET.SubElement(raster, "ColorMap", type="values")
    ET.SubElement(colors, "ColorMapEntry", color="#000000", quantity="0", opacity="0")
    for c in sorted(classes, key=lambda item: item.code):
        ET.SubElement(
            colors, "ColorMapEntry", color=c.color, quantity=str(c.code), label=c.name,
        )
    return ET.tostring(root, encoding="utf-8", xml_declaration=True)


class GeoServer:
    def __init__(self):
        address = os.getenv("LANDATLAS_GEOSERVER_URL", "")
        username = os.getenv("LANDATLAS_GEOSERVER_USER", "")
        password = os.getenv("LANDATLAS_GEOSERVER_PASSWORD", "")
        require(
            address and username and password,
            "请在本机配置 GeoServer，再使用成果地图。原分类 GeoTIFF 可继续用于分析。",
        )
        parsed = re.fullmatch(r"http://(?:127\.0\.0\.1|localhost):(\d{1,5})/geoserver/?", address)
        require(parsed and 1 <= int(parsed[1]) <= 65535, "GeoServer 地址须为本机的 HTTP 地址。")
        self.port = int(parsed[1])
        token = base64.b64encode(f"{username}:{password}".encode()).decode()
        self.authorization = "Basic " + token

    def request(self, method, path, *, body=None, content_type=None, size=None, missing=False):
        headers = {"Authorization": self.authorization}
        if content_type:
            headers["Content-Type"] = content_type
        if size is not None:
            headers["Content-Length"] = str(size)
        client = http.client.HTTPConnection("127.0.0.1", self.port, timeout=30)
        try:
            client.request(method, "/geoserver/" + path, body=body, headers=headers)
            with client.getresponse() as response:
                if missing and response.status == 404:
                    return None
                require(
                    response.status not in (401, 403),
                    "GeoServer 拒绝访问，请核对本机账号和发布权限。",
                )
                require(
                    200 <= response.status < 300,
                    f"GeoServer 请求失败（HTTP {response.status}），请检查本机服务。",
                )
                return response.read(4 * 1024 * 1024), response.getheader("Content-Type", "")
        except (OSError, http.client.HTTPException):
            raise Issue("无法连接本机 GeoServer，请确认服务已启动后重试。") from None
        finally:
            client.close()

    def publish(self, name, path, job):
        workspace = "rest/workspaces/" + WORKSPACE
        store = workspace + "/coveragestores/" + name
        layer = workspace + "/layers/" + name + ".json"
        classes = [Category.model_validate(value) for value in job["plan"]["classes"]]
        with PUBLISH:
            if self.request("GET", workspace + ".json?quietOnNotFound=true", missing=True) is None:
                self.request("POST", "rest/workspaces", body=json.dumps({"workspace": {"name": WORKSPACE}}),
                             content_type="application/json")
            if self.request("GET", layer + "?quietOnNotFound=true", missing=True) is None:
                with path.open("rb") as raster:
                    self.request(
                        "PUT", store + "/file.geotiff?configure=first",
                        body=raster, size=path.stat().st_size, content_type="image/tiff",
                    )
            style_path = workspace + "/styles/" + name + ".json?quietOnNotFound=true"
            if self.request("GET", style_path, missing=True) is None:
                self.request("POST", workspace + "/styles?name=" + name,
                             body=style(name, classes), content_type="application/vnd.ogc.sld+xml")
            self.request(
                "PUT", layer,
                body=json.dumps({"layer": {"defaultStyle": {"name": name, "workspace": WORKSPACE}}}),
                content_type="application/json",
            )

    def tile(self, name, bbox, width, height):
        try:
            bounds = [float(value) for value in bbox.split(",")]
        except ValueError:
            bounds = []
        require(
            len(bounds) == 4 and all(math.isfinite(x) and abs(x) <= 20037509 for x in bounds)
            and bounds[0] < bounds[2] and bounds[1] < bounds[3]
            and 1 <= width <= 512 and 1 <= height <= 512,
            "成果地图的请求范围或尺寸无效。",
        )
        query = urlencode({
            "SERVICE": "WMS", "VERSION": "1.1.1", "REQUEST": "GetMap",
            "SRS": "EPSG:3857", "BBOX": ",".join(map(str, bounds)),
            "WIDTH": width, "HEIGHT": height, "FORMAT": "image/png", "TRANSPARENT": "TRUE",
            "LAYERS": WORKSPACE + ":" + name, "STYLES": "",
        })
        data, content_type = self.request("GET", WORKSPACE + "/wms?" + query)
        require(content_type.startswith("image/png") and data.startswith(b"\x89PNG\r\n\x1a\n"),
                "GeoServer 未返回成果图像，请重新加载图层。")
        return data

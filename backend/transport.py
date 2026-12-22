"""给 Earth Engine 的初始化、授权刷新和地图请求设置独立超时。"""

from threading import local

import httplib2
import requests


class EarthTransport:
    """实现 ee.Initialize 的 http_transport 接口。授权和退避重试仍由 SDK 处理。"""

    def __init__(self):
        self.thread = local()
        self.discovery = {}

    def request(self, uri, method="GET", body=None, headers=None, **kwargs):
        # SDK 分别创建 JSON 和二进制客户端，同一次初始化只取一遍接口定义。
        discovery = method == "GET" and "/$discovery/" in uri
        if discovery and uri in self.discovery:
            meta, data = self.discovery[uri]
            return httplib2.Response(meta), data
        if not hasattr(self.thread, "session"):
            self.thread.session = requests.Session()
        short = discovery or "/tiles/" in uri or "/token" in uri
        try:
            r = self.thread.session.request(
                method,
                uri,
                data=body,
                headers=headers,
                timeout=(12, 25 if short else 120),
            )
        except requests.Timeout as exc:
            raise TimeoutError("Google 请求超时 timeout") from exc
        except (
            requests.ConnectionError,
            requests.exceptions.ChunkedEncodingError,
        ) as exc:
            raise ConnectionError("Google 连接中断 connection") from exc
        meta = {**r.headers, "status": r.status_code}
        if discovery and r.status_code == 200:
            self.discovery[uri] = (meta, r.content)
        return httplib2.Response(meta), r.content

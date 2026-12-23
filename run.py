"""在 macOS 的 VS Code 中点击“运行 Python 文件”启动 LandAtlas。"""

import argparse
import signal
import subprocess
import sys
import time
from http.client import HTTPConnection, HTTPException
from pathlib import Path

from backend import BASE_URL, HOST, PORT


def ready():
    # 直接访问回环地址，避免系统代理干扰，也避免误开占用同一端口的其他网站。
    client = HTTPConnection(HOST, PORT, timeout=0.8)
    try:
        client.request("GET", "/")
        response = client.getresponse()
        return response.status == 200 and "<title>土地利用变化图谱</title>".encode() in response.read(8192)
    except (OSError, HTTPException):
        return False
    finally:
        client.close()


def open_page(args):
    url = BASE_URL + ("/#home" if args.cover else "/")
    print(f"LandAtlas 已就绪，请访问 {url}", flush=True)
    if not args.no_open and subprocess.run(["/usr/bin/open", url]).returncode:
        print(f"请在浏览器中手动打开 {url}", flush=True)


def main():
    parser = argparse.ArgumentParser(description="启动或复用本机 LandAtlas 服务。")
    parser.add_argument("--cover", action="store_true", help="从封面进入系统")
    parser.add_argument("--no-open", action="store_true", help="只打印地址，不打开浏览器")
    args = parser.parse_args()
    if sys.platform != "darwin":
        sys.exit("此入口使用 macOS 启动脚本，其他系统请参阅 docs/GEE使用说明.md。")
    if ready():
        print("正在复用已启动的 LandAtlas。")
        open_page(args)
        return 0

    # 沿用现有脚本准备虚拟环境、依赖和前端，启动时无需在 VS Code 手动切换目录。
    script = Path(__file__).resolve().with_name("start-landatlas.command")
    server = subprocess.Popen(["/bin/zsh", str(script)], cwd=script.parent)
    try:
        while server.poll() is None:
            if ready():
                open_page(args)
                break
            time.sleep(0.3)
        return server.wait()
    finally:
        # 只清理本次启动的进程，保留其他终端里已运行的服务。
        if server.poll() is None:
            server.terminate()
            server.wait()


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        pass

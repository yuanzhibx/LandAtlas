from pathlib import Path

# Python 和 macOS 启动脚本共用同一个端口，避免页面和服务地址不一致。
HOST = "127.0.0.1"
PORT = int(Path(__file__).with_name("port.txt").read_text(encoding="ascii"))
BASE_URL = f"http://{HOST}:{PORT}"

#!/bin/zsh
set -eu
cd "$(dirname "$0")"
export PATH="/opt/homebrew/opt/node@22/bin:/opt/homebrew/bin:$PATH"
umask 077
base="http://127.0.0.1:$(<backend/port.txt)"
# 重复双击时沿用已有服务，避免第二个进程重复初始化任务。
if /usr/bin/curl --noproxy '*' --max-time 3 -fsS "$base/" 2>/dev/null | /usr/bin/grep -q '<title>土地利用变化图谱</title>'; then
  echo "LandAtlas 已启动，请在浏览器打开 $base/"
  exit 0
fi
landatlas_config="${LANDATLAS_HOME:-$HOME/.landatlas}/geoserver.env"
if [[ -r "$landatlas_config" ]]; then
  source "$landatlas_config"
fi
if [[ ! -x .venv/bin/python ]]; then
  if ! command -v python3.12 >/dev/null 2>&1; then
    echo "请先安装 Python 3.12，再重新运行启动脚本。"
    exit 1
  fi
  python3.12 -m venv .venv
fi
# 仅在依赖尚未安装完成或版本发生变化时联网，失败后可再次启动。
if ! cmp -s backend/requirements.txt .venv/landatlas-requirements.txt; then
  .venv/bin/python -m pip install -r backend/requirements.txt
  cp backend/requirements.txt .venv/landatlas-requirements.txt
fi
if [[ ! -f frontend/dist-v3/index.html ]]; then
  (cd frontend && npm ci --ignore-scripts --no-audit --no-fund && npm run build)
fi
echo "LandAtlas V3.6.0 · 请在浏览器打开 $base/ ，按 Control+C 停止。"
exec .venv/bin/python -m backend.app

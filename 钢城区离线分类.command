#!/bin/zsh
set -eu
cd "$(dirname "$0")"
base="http://127.0.0.1:$(<backend/port.txt)"
# 仅检查回环地址。已有服务时复用同一端口和浏览器草稿。
classroom_ready() {
  /usr/bin/curl --noproxy '*' --max-time 4 -fsS "$base/api/gangcheng" 2>/dev/null | /usr/bin/grep -q '"local:gangcheng"'
}
if classroom_ready; then
  /usr/bin/open "$base/?gangcheng=1"
  exit 0
fi
if /usr/bin/curl --noproxy '*' --max-time 3 -fsS "$base/api/status" >/dev/null 2>&1; then
  echo "本机已有服务，但未找到可用的钢城区课堂影像。请检查 lubei.local/gangcheng 文件夹和当前软件版本。"
  exit 1
fi
# 单独等待就绪，让原有启动脚本在前台运行，仍可用 Control+C 退出。
(
  for attempt in {1..120}; do
    if classroom_ready; then
      /usr/bin/open "$base/?gangcheng=1"
      exit 0
    fi
    sleep 0.5
  done
  echo "课堂影像尚未就绪，请检查本机服务和影像文件。"
) &
exec /bin/zsh ./start-landatlas.command

#!/usr/bin/env bash
# 一键拉起 langRock 网关（WSL 重启后用）。
# 用法：bash start-gateway.sh（也可以从其他目录传入脚本路径）
set -e
ROOT="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
if curl -s -m 2 -o /dev/null http://127.0.0.1:4310/health; then
  echo "网关已在运行：http://127.0.0.1:4310"
  exit 0
fi
cd -- "$ROOT"
nohup node shell/server.mjs > /tmp/gw-4310.log 2>&1 &
for i in $(seq 1 40); do curl -s -m 2 -o /dev/null http://127.0.0.1:4310/health && break; sleep 0.5; done
echo "网关已启动："
echo "  门户    http://127.0.0.1:4310/"
echo "  reader  http://127.0.0.1:4310/reader/"
echo "  course  http://127.0.0.1:4310/course/"
echo "  日志    /tmp/gw-4310.log"

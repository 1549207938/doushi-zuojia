#!/usr/bin/env bash
# 都是作家 · 进程守护（由 deploy/service.sh 启动，不直接运行）
# 崩溃后 2 秒自动重启；收到 TERM/INT 时连同子进程一起退出。
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA_DIR="${DATA_DIR:-$ROOT/data}"
HOST="${HOST:-127.0.0.1}"
PORT="${PORT:-4173}"

child=""
stopping=0

stop_child() {
  stopping=1
  if [[ -n "$child" ]] && kill -0 "$child" 2>/dev/null; then
    kill -TERM "$child" 2>/dev/null || true
    for _ in $(seq 1 50); do
      kill -0 "$child" 2>/dev/null || break
      sleep 0.1
    done
    kill -KILL "$child" 2>/dev/null || true
  fi
}
trap stop_child TERM INT

while [[ "$stopping" -eq 0 ]]; do
  echo "[supervisor] $(date '+%F %T') starting node server/index.mjs (HOST=$HOST PORT=$PORT DATA_DIR=$DATA_DIR)"
  HOST="$HOST" PORT="$PORT" DATA_DIR="$DATA_DIR" NODE_ENV=production \
    node "$ROOT/server/index.mjs" &
  child=$!
  wait "$child"
  code=$?
  echo "[supervisor] $(date '+%F %T') server exited with code $code"
  [[ "$stopping" -eq 1 ]] && break
  sleep 2
done
echo "[supervisor] $(date '+%F %T') stopped"

#!/usr/bin/env bash
# 都是作家 · 本机服务管理
#
#   ./deploy/service.sh start     启动（后台守护，崩溃自动重启）
#   ./deploy/service.sh stop      停止
#   ./deploy/service.sh restart   重启
#   ./deploy/service.sh status    查看状态 + 健康检查
#   ./deploy/service.sh logs      跟踪日志（Ctrl+C 退出）
#
# 环境变量：HOST（默认 127.0.0.1）、PORT（默认 4173）、DATA_DIR（默认 <项目>/data）
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HOST="${HOST:-127.0.0.1}"
PORT="${PORT:-4173}"
DATA_DIR="${DATA_DIR:-$ROOT/data}"
LOG_DIR="$ROOT/logs"
LOG_FILE="$LOG_DIR/server.log"
PID_FILE="$LOG_DIR/server.pid"
HEALTH_URL="http://127.0.0.1:$PORT/api/health"

mkdir -p "$LOG_DIR" "$DATA_DIR"

is_running() {
  [[ -f "$PID_FILE" ]] || return 1
  local pid
  pid="$(cat "$PID_FILE" 2>/dev/null || true)"
  [[ -n "$pid" ]] || return 1
  kill -0 "$pid" 2>/dev/null
}

port_in_use() {
  lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1
}

wait_healthy() {
  for _ in $(seq 1 100); do
    if curl -fsS --max-time 1 "$HEALTH_URL" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.2
  done
  return 1
}

start() {
  if is_running; then
    echo "已在运行（PID $(cat "$PID_FILE")）· http://${HOST}:${PORT}"
    return 0
  fi
  rm -f "$PID_FILE"
  if port_in_use; then
    echo "端口 ${PORT} 已被其它进程占用，启动中止。"
    lsof -nP -iTCP:"$PORT" -sTCP:LISTEN || true
    return 1
  fi
  if [[ ! -f "${DATA_DIR}/db.json" ]]; then
    echo "提醒：${DATA_DIR}/db.json 不存在，首次启动会创建空数据库。"
  fi

  HOST="$HOST" PORT="$PORT" DATA_DIR="$DATA_DIR" \
    nohup "$ROOT/deploy/supervisor.sh" >>"$LOG_FILE" 2>&1 &
  echo $! >"$PID_FILE"

  if wait_healthy; then
    echo "已启动 · http://${HOST}:${PORT}（PID $(cat "$PID_FILE")，日志 ${LOG_FILE}）"
    return 0
  fi
  echo "启动失败，最近日志："
  tail -n 30 "$LOG_FILE" 2>/dev/null || true
  return 1
}

stop() {
  if ! is_running; then
    echo "未运行。"
    rm -f "$PID_FILE"
    return 0
  fi
  local pid
  pid="$(cat "$PID_FILE")"
  kill -TERM "$pid" 2>/dev/null || true
  for _ in $(seq 1 80); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.1
  done
  kill -KILL "$pid" 2>/dev/null || true
  rm -f "$PID_FILE"
  echo "已停止。"
}

status() {
  if is_running; then
    echo "运行中 · PID $(cat "$PID_FILE") · http://${HOST}:${PORT}"
  else
    echo "未运行 · http://${HOST}:${PORT}"
  fi
  if curl -fsS --max-time 2 "$HEALTH_URL" 2>/dev/null; then
    echo
    echo "健康检查：正常"
  else
    echo "健康检查：失败"
    return 1
  fi
}

case "${1:-}" in
  start) start ;;
  stop) stop ;;
  restart) stop; start ;;
  status) status ;;
  logs) exec tail -n 100 -f "$LOG_FILE" ;;
  *)
    echo "用法：$0 {start|stop|restart|status|logs}"
    exit 2
    ;;
esac

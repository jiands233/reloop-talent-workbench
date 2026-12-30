#!/usr/bin/env bash
# 本地合并启动脚本：同时跑 reloop 前端（vinext）与后端（FastAPI）。
# 用法： ./dev-all.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
BACKEND="$ROOT/backend"
BACKEND_PORT="${RELOOP_BACKEND_PORT:-8765}"
FRONTEND_PORT="${RELOOP_FRONTEND_PORT:-8787}"

# ---- 1) 后端（FastAPI / uvicorn）----
cd "$BACKEND"
# 加载 .env（RDS_*/LLM 凭证），让云端连接器真正生效；缺失则静默跳过
if [ -f .env ]; then
  set -a
  . ./.env
  set +a
fi
if [ ! -d .venv ]; then
  echo "▶ 创建后端 venv 并安装依赖（首次较慢）…"
  python3 -m venv .venv
  .venv/bin/pip install -U pip >/dev/null
  .venv/bin/pip install -e . >/dev/null
fi
echo "▶ 启动 reloop 后端 → http://127.0.0.1:${BACKEND_PORT}"
.venv/bin/uvicorn reloop.api.main:app --host 127.0.0.1 --port "$BACKEND_PORT" \
  > /tmp/reloop-backend.log 2>&1 &
BACK_PID=$!

# ---- 2) 前端（vinext / Next on Cloudflare）----
cd "$ROOT"
if [ ! -d node_modules ]; then
  echo "▶ 安装前端依赖（首次较慢）…"
  pnpm install
fi
echo "▶ 启动 reloop 前端 → http://localhost:${FRONTEND_PORT}"
RELOOP_BACKEND_URL="http://127.0.0.1:${BACKEND_PORT}" \
  PORT="$FRONTEND_PORT" \
  pnpm dev > /tmp/reloop-frontend.log 2>&1 &
FRONT_PID=$!

cleanup() {
  echo ""
  echo "▶ 停止后台进程…"
  kill "$BACK_PID" "$FRONT_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

echo ""
echo "前端:  http://localhost:${FRONTEND_PORT}"
echo "后端:  http://127.0.0.1:${BACKEND_PORT}   (健康检查: /api/health)"
echo "后端日志: /tmp/reloop-backend.log"
echo "前端日志: /tmp/reloop-frontend.log"
echo "Ctrl+C 退出"
wait

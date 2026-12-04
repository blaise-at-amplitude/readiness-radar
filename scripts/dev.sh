#!/usr/bin/env bash
# Starts the API and the web app together for local development.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
API_PORT="${RADAR_API_PORT:-8817}"
WEB_PORT="${RADAR_WEB_PORT:-4817}"

export RADAR_DEV_LOGIN="${RADAR_DEV_LOGIN:-1}"
export RADAR_ADMIN_EMAILS="${RADAR_ADMIN_EMAILS:-ada.lovelace@example.com}"
export RADAR_API_URL="http://127.0.0.1:${API_PORT}"

if [ ! -x "$ROOT/backend/.venv/bin/uvicorn" ]; then
  echo "Create the backend environment first: see README.md" >&2
  exit 1
fi

(
  cd "$ROOT/backend"
  .venv/bin/python -m app.seed >/dev/null
  exec .venv/bin/uvicorn app.main:create_app --factory --host 127.0.0.1 --port "$API_PORT"
) &
API_PID=$!

(
  cd "$ROOT/frontend"
  exec npm run dev -- --port "$WEB_PORT"
) &
WEB_PID=$!

trap 'kill $API_PID $WEB_PID 2>/dev/null || true' EXIT INT TERM
echo "Readiness Radar: http://127.0.0.1:${WEB_PORT} (API on ${API_PORT})"
wait

#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.fly/bin:$PATH"

SPRITE_NAME="${SPRITE_NAME:-rccp-stablekeeper}"
APP_DIR="${SPRITE_APP_DIR:-/home/sprite/app}"
DATA_DIR="${SPRITE_DATA_DIR:-/home/sprite/data}"
PORT="${SPRITE_PORT:-8080}"

if ! command -v fly >/dev/null 2>&1; then
  echo "Error: fly CLI not found in PATH (expected ~/.fly/bin/fly)." >&2
  exit 1
fi

echo "==> Syncing application files to Sprite '${SPRITE_NAME}' (${APP_DIR})..."
tar -czf - package.json tsconfig.json biome.json public src \
  | fly sprites exec -s "${SPRITE_NAME}" -- sh -c \
    "mkdir -p '${APP_DIR}' '${DATA_DIR}' && rm -rf '${APP_DIR}/src' '${APP_DIR}/public' && tar -xzf - -C '${APP_DIR}'"

echo "==> Registering and restarting HTTP service on port ${PORT}..."
fly sprites services register "${SPRITE_NAME}" http \
  --port "${PORT}" \
  --cwd "${APP_DIR}" \
  --env "PORT=${PORT}" \
  --env "RCPP_DB_PATH=${DATA_DIR}/rcpp.sqlite" \
  -- /opt/s2-default/bin/bun src/main.ts

fly sprites services restart "${SPRITE_NAME}" http
sleep 2

echo "==> Service status:"
fly sprites services status "${SPRITE_NAME}" http

echo "==> Live health & connector verification:"
fly sprites exec -s "${SPRITE_NAME}" -- curl -fsS "http://127.0.0.1:${PORT}/api/health"
echo ""

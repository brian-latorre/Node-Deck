#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

PORT="${PORT:-8765}"

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js is required. Install Node.js LTS and retry."
  exit 1
fi

if ! command -v python3 >/dev/null 2>&1; then
  echo "[ERROR] Python 3.11+ is required. Install Python 3 and retry."
  exit 1
fi

[ -f ".env" ] || { [ -f ".env.example" ] && cp ".env.example" ".env"; } || true
[ -f "backend/.env" ] || { [ -f "backend/.env.example" ] && cp "backend/.env.example" "backend/.env"; } || true

CURRENT_NODE_HASH="$(node -e "const fs=require('fs'),c=require('crypto'),h=c.createHash('sha256');for(const f of ['package.json','package-lock.json']){if(fs.existsSync(f))h.update(fs.readFileSync(f));}console.log(h.digest('hex'));")"
LAST_NODE_HASH=""
[ -f ".last_build_hash" ] && LAST_NODE_HASH="$(cat .last_build_hash)"

if [ ! -d "node_modules" ] || [ ! -f "dist/index.html" ] || [ "$CURRENT_NODE_HASH" != "$LAST_NODE_HASH" ]; then
  npm install || npm install --legacy-peer-deps
  npm run build
  printf '%s\n' "$CURRENT_NODE_HASH" > .last_build_hash
fi

VENV_DIR="$ROOT_DIR/backend/.venv"
if [ ! -x "$VENV_DIR/bin/python" ]; then
  python3 -m venv "$VENV_DIR"
  "$VENV_DIR/bin/python" -m pip install -r backend/requirements.txt
fi

exec "$VENV_DIR/bin/python" -u "$ROOT_DIR/backend/run_desktop.py" "$@"

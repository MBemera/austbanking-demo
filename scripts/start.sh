#!/usr/bin/env bash
# Start the Support Copilot API server and the Vite web dev server.
# PIDs are recorded in .run/ so scripts/stop.sh can shut them down cleanly.
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUN_DIR="${PROJECT_ROOT}/.run"
LOG_DIR="${PROJECT_ROOT}/logs"

cd "${PROJECT_ROOT}"
mkdir -p "${RUN_DIR}" "${LOG_DIR}"

if [[ -f "${RUN_DIR}/server.pid" ]] && kill -0 "$(cat "${RUN_DIR}/server.pid")" 2>/dev/null; then
  echo "Servers already running. Run scripts/stop.sh first."
  exit 1
fi

# The server writes its own structured diagnostic log to logs/server.log.
# Its raw terminal mirror goes to logs/server.console.log so the two do not collide.
echo "Starting API server (server/src/index.ts)..."
nohup node --import tsx server/src/index.ts > "${LOG_DIR}/server.console.log" 2>&1 &
echo $! > "${RUN_DIR}/server.pid"

echo "Starting web dev server (vite)..."
nohup node node_modules/vite/bin/vite.js --host 127.0.0.1 > "${LOG_DIR}/web.log" 2>&1 &
echo $! > "${RUN_DIR}/web.pid"

echo
echo "API server  -> http://127.0.0.1:8787   (diagnostic log: logs/server.log)"
echo "Web app     -> http://127.0.0.1:5173/threads.html    (logs: logs/web.log)"
echo "Stop both   -> scripts/stop.sh  (or npm run stop)"

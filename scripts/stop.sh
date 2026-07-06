#!/usr/bin/env bash
# Stop the Support Copilot API server and Vite web dev server started by start.sh.
set -uo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUN_DIR="${PROJECT_ROOT}/.run"

stop_process() {
  local name="$1"
  local pid_file="${RUN_DIR}/${name}.pid"

  if [[ ! -f "${pid_file}" ]]; then
    echo "No ${name} PID file found (already stopped)."
    return
  fi

  local pid
  pid="$(cat "${pid_file}")"

  if kill -0 "${pid}" 2>/dev/null; then
    kill -TERM "${pid}" 2>/dev/null || true
    for _ in 1 2 3 4 5; do
      kill -0 "${pid}" 2>/dev/null || break
      sleep 1
    done
    kill -KILL "${pid}" 2>/dev/null || true
    echo "Stopped ${name} (pid ${pid})."
  else
    echo "${name} (pid ${pid}) was not running."
  fi

  rm -f "${pid_file}"
}

stop_process "web"
stop_process "server"
echo "Done."

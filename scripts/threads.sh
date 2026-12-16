#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ! -x .run/rad/bin/python ]]; then
  python3 -m venv .run/rad
fi
.run/rad/bin/python -m pip install -r harness/requirements.txt
if [[ "${1:-}" == "--tmux" ]]; then
  # The host supervises separate thread processes. Only operators can attach.
  if ! tmux has-session -t '=ausbank' 2>/dev/null; then
    tmux new-session -d -s ausbank -c "$PWD" 'npm run dev'
  fi
  echo 'Open http://127.0.0.1:5173/threads.html or attach with tmux attach -t ausbank'
else
  exec npm run dev
fi

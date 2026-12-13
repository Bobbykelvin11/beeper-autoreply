#!/bin/bash
# Starts Beeper Server + the SocialBot worker in one container and keeps /data saved off the host.
set -uo pipefail
if [ "${#CONTROL_SECRET}" -lt 12 ]; then
  echo "ERROR: set CONTROL_SECRET (12+ characters) in the Render dashboard > Environment."
  exit 1
fi
export PORT="${PORT:-10000}"
export PUBLIC_URL="${PUBLIC_URL:-${RENDER_EXTERNAL_URL:-}}"
mkdir -p /data/worker /data/beeper

/usr/local/bin/statesync.sh restore || echo "statesync: restore failed, starting empty"

beeper-server --host=127.0.0.1 --port=23374 --data-dir=/data/beeper &
BEEPER=$!
node /app/dist/src/index.js &
WORKER=$!
( while sleep "${STATE_SYNC_MINUTES:-10}m"; do /usr/local/bin/statesync.sh save || true; done ) &
SYNC=$!

stop_all() {
  kill -TERM "$WORKER" "$BEEPER" 2>/dev/null
  wait "$WORKER" "$BEEPER" 2>/dev/null
  kill "$SYNC" 2>/dev/null
  /usr/local/bin/statesync.sh save || true
}
trap 'echo "stopping: saving state"; stop_all; exit 0' TERM INT

wait -n "$BEEPER" "$WORKER"
echo "a process exited; saving state and restarting the container"
stop_all
exit 1

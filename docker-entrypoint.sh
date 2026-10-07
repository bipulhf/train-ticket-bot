#!/usr/bin/env bash
# Starts a virtual display (so Chromium runs headed, which Turnstile prefers)
# and then the coordinator.
set -euo pipefail
if [ "${HEADLESS:-0}" != "1" ]; then
  Xvfb "${DISPLAY:-:99}" -screen 0 1366x900x24 -nolisten tcp &
  for _ in $(seq 1 50); do [ -e "/tmp/.X11-unix/X${DISPLAY#:}" ] && break; sleep 0.1; done
fi
exec node dist/server/main.js

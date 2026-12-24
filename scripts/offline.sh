#!/bin/sh
# Runs dist/Insight.app with every connection that leaves this Mac refused by macOS, without touching Wi-Fi:
#   INSIGHT_EXEC=$PWD/scripts/offline.sh pnpm demo:check
# Chromium cannot start its own sandbox inside another one, so this check runs with --no-sandbox. The app itself never does.
exec /usr/bin/sandbox-exec -p '(version 1)(allow default)(deny network-outbound (remote ip))(allow network-outbound (remote ip "localhost:*"))(deny network-inbound (local ip))(allow network-inbound (local ip "localhost:*"))' \
  "$(dirname "$0")/../dist/Insight.app/Contents/MacOS/Insight" --no-sandbox "$@"

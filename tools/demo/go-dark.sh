#!/usr/bin/env bash
# tools/demo/go-dark.sh - put the demo Nest back on loopback (127.0.0.1, same port). Restarts ONLY demo-nest. HOST ONLY.
#   go-dark.sh [--stop]   --stop: also stop demo-nest (the rest of the demo keeps running)
# Then proves it: tools/probe-exposure.sh host must report nothing beyond loopback except sshd.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=demo-go-dark
. "$HERE/lib.sh"
PORT_=$(demo_port)
mkdir -p "$DEMO"
[ -f "$DEMO_NET" ] && cp -p "$DEMO_NET" "$DEMO_RUN/net.env.before-godark"
{
  echo "# ~/platform/demo/net.env - written by tools/demo/go-dark.sh $(date -u +%FT%TZ): loopback only. No secret here."
  echo "DEMO_BIND=127.0.0.1"
  echo "DEMO_PORT=$PORT_"
  echo "DEMO_ALL_INTERFACES=0"
  echo "COOKIE_SECURE=false"
} > "$DEMO_NET.new"; chmod 600 "$DEMO_NET.new"; mv -f "$DEMO_NET.new" "$DEMO_NET"
if sup_running; then
  if [ "${1:-}" = --stop ]; then supctl stop demo-nest > /dev/null 2>&1; log "go-dark: demo-nest stopped"
  else
    supctl restart demo-nest > /dev/null 2>&1 || die "demo-nest did not restart (see $DEMO_LOGS/nest.log)"
    for i in $(seq 1 60); do curl -fsS --max-time 3 "http://127.0.0.1:$PORT_/api/health/live" > /dev/null 2>&1 && break; sleep 1; done
    log "go-dark: demo-nest on http://127.0.0.1:$PORT_ ($(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "http://127.0.0.1:$PORT_/api/health/live"))"
  fi
fi
OUT=$DEMO/exposure/godark-$(date -u +%Y%m%dT%H%M%SZ); mkdir -p "$DEMO/exposure"
if bash "$PLATFORM/tools/probe-exposure.sh" host --label demo-godark --out "$OUT" > "$OUT.log" 2>&1; then
  echo "OK: loopback only (sshd excepted); proof in $OUT"
else
  echo "WARNING: something listens beyond loopback (see $OUT/summary.txt):"; grep -E 'OPEN|ANSWERS' "$OUT/summary.txt" | sed 's/^/  /'; exit 1
fi

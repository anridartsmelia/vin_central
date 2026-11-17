#!/usr/bin/env bash
# tools/demo/status.sh - one screen about the demo. HOST ONLY. Read only.   status.sh [--brief]
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=demo-status
STAGE_ECHO=0
. "$HERE/lib.sh"
BRIEF=0; [ "${1:-}" = --brief ] && BRIEF=1
PORT_=$(demo_port); BIND=$(demo_bind)
SCHEME=http; [ -n "$(net_get TLS_CERT_FILE)" ] && SCHEME=https
rc=0
echo "== demo release: $(readlink "$DEMO_CURRENT" 2>/dev/null || echo 'none (freeze.sh <label> --activate)')"
[ -f "$DEMO_CURRENT/RELEASE.txt" ] && sed -n 's/^\(frozen_utc\|from\)=/  \1: /p' "$DEMO_CURRENT/RELEASE.txt"
echo "== network: $SCHEME://$BIND:$PORT_  (cookie secure $(net_get COOKIE_SECURE false), trust proxy $(net_get TRUST_PROXY none))  $( [ -e "$DEMO_RUN/demo.down" ] && echo '[demo.down: taken down on purpose]')"
if sup_running; then
  echo "== programs (demo supervisord pid $(cat "$DEMO_SUPPID"))"
  supctl status 2>&1 | while read -r name st rest; do
    pid=$(echo "$rest" | sed -n 's/.*pid \([0-9]*\),.*/\1/p')
    extra=""
    [ -n "$pid" ] && extra="role $(tr '\0' '\n' < /proc/"$pid"/environ 2>/dev/null | sed -n 's/^VIN_PLATFORM_ROLE=//p' | head -1), RSS $(awk '/^VmRSS:/{printf "%d MB", $2/1024}' /proc/"$pid"/status 2>/dev/null)"
    printf '  %-14s %-9s %s\n' "$name" "$st" "${extra:-$rest}"
  done
else
  echo "== programs: the demo supervisord is NOT running"; rc=1
fi
echo "== health"
echo "  models /readyz : $(curl -s -m 3 "http://127.0.0.1:$DEMO_PY_PORT/readyz" | cut -c1-160 || true)"
echo "  nest /api/health/ready : $(curl -s -k -m 4 "$SCHEME://$BIND:$PORT_/api/health/ready" | cut -c1-200 || true)"
echo "  web : $(curl -s -k -m 4 -o /dev/null -w 'GET / -> %{http_code}, %{size_download} bytes' "$SCHEME://$BIND:$PORT_/")"
echo "== listeners of the demo ports"
ss -Hltn 2>/dev/null | awk -v a=":$PORT_" -v b=":$DEMO_PY_PORT" '$4 ~ a"$" || $4 ~ b"$" {print "  " $4}'
if [ "$BRIEF" = 0 ]; then
  echo "== database"
  "$STAGE_TOOLS_DIR/pg-stage.sh" psql -At -d postgres -c "SELECT '  ' || datname || '  ' || pg_size_pretty(pg_database_size(datname)) FROM pg_database WHERE datname LIKE 'vin_central_demo%' ORDER BY 1" 2>/dev/null || echo "  (stage cluster not reachable)"
  [ -f "$DEMO_RUN/demo-db.stamp" ] && sed 's/^/  /' "$DEMO_RUN/demo-db.stamp"
  echo "== env files (key names only)"
  for f in "$ENV_API" "$ENV_MODELS" "$ENV_BATCH"; do [ -f "$f" ] && echo "  $(stat -c %a "$f") $(basename "$f"): $(env_keys "$f")" || echo "  missing $f"; done
  echo "== memory: $(mem_avail_mb) MB available; demo guard: $(cat "$DEMO_RUN/memguard.state" 2>/dev/null || echo 'no state')"
  echo "== cron: $(crontab -l 2>/dev/null | grep -c 'tools/demo/ensure.sh') ensure line(s) installed (tools/demo/40-demo.cron.pending)"
fi
exit $rc

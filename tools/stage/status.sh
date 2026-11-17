#!/usr/bin/env bash
# tools/stage/status.sh - what is up, what is bound. RUNS ON THE HOST ONLY. Read-only.
#   status.sh                 print the table; exit 0
#   status.sh --expect-down   exit 1 when any stage APPLICATION port (3101 3102 8199 3201 8299) is bound or a stage program runs
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=status
. "$HERE/lib.sh"

rc=0
echo "== stage ports"
for p in $STAGE_APP_PORTS $STAGE_PG_PORT; do
  if port_bound "$p"; then
    printf '  :%-5s BOUND   pid %s\n' "$p" "$(port_pids "$p" | tr '\n' ' ')"
    case " $STAGE_APP_PORTS " in *" $p "*) [ "${1:-}" = --expect-down ] && rc=1;; esac
  else
    printf '  :%-5s nothing bound\n' "$p"
  fi
done
echo "== stage listeners must be loopback only (Phase 0a review fix: main.ts defaults HOST to 0.0.0.0)"
wide=0
for p in $STAGE_APP_PORTS $STAGE_PG_PORT; do
  while read -r a; do
    case "$a" in 127.0.0.1:"$p"|"[::1]:$p") :;; *) printf '  FAIL :%s listens on %s, not on 127.0.0.1\n' "$p" "$a"; wide=1;; esac
  done < <(ss -Hltn | awk '{print $4}' | grep -E "[:.]$p\$")
done
[ "$wide" = 0 ] && echo "  ok: every bound stage port is on 127.0.0.1 only" || rc=1
echo "== live ports (read only; never touched by the stage tools)"
for p in $LIVE_PORTS; do
  if port_bound "$p"; then printf '  :%-5s bound   %s\n' "$p" "$(ss -Hltn | awk '{print $4}' | grep -E "[:.]$p\$" | head -1)"; else printf '  :%-5s NOT bound\n' "$p"; fi
done
echo "== listeners on all interfaces (0.0.0.0 / *), for the exposure probe"
ss -Hltn | awk '{print $4}' | grep -E '^(0\.0\.0\.0|\*|\[::\]):' | sed 's/^/  /'
echo "== stage cluster"
"$HERE/pg-stage.sh" status 2>&1 | sed 's/^/  /'
echo "== supervisord"
if [ -x "$PLATFORM/venv-tools/bin/supervisord" ]; then "$HERE/supervisor.sh" status 2>&1 | sed 's/^/  /'; else echo "  not set up"; fi
echo "== memory guard"
if pidfile_alive "$RUN/memguard.pid"; then echo "  running, pid $(cat "$RUN/memguard.pid")"; else echo "  not running"; fi
[ -f "$RUN/memguard.state" ] && sed 's/^/  state: /' "$RUN/memguard.state"
[ -e "$RUN/memguard.halt" ] && echo "  HALT FLAG UP: $(cat "$RUN/memguard.halt")"
[ -e "$RUN/stage.down" ] && echo "  stage.down flag present ($(cat "$RUN/stage.down")): ensure.sh will not restart anything"
echo "== stage processes carrying VIN_STAGE=1 and an application role (should be none while the stage is down)"
n=0
for f in $(grep -lazx 'VIN_STAGE=1' /proc/[0-9]*/environ 2>/dev/null); do
  pid=${f#/proc/}; pid=${pid%/environ}
  role=$(tr '\0' '\n' < "$f" 2>/dev/null | sed -n 's/^VIN_PLATFORM_ROLE=//p' | head -1)
  case "$role" in supervisor|memguard|"") continue;; esac
  pid_alive "$pid" || continue
  echo "  pid $pid role $role"; n=$((n+1))
done
[ "$n" = 0 ] && echo "  none" || { [ "${1:-}" = --expect-down ] && rc=1; }
"$HERE/stack.sh" status 2>&1 || true
echo "== resources"
echo "  MemAvailable $(mem_avail_mb) MB; disk free under ~: $(df -Pk "$HOME" | awk 'NR==2{printf "%.0f GB", $4/1048576}')"
for d in pg-stage data releases venv-tools; do [ -e "$PLATFORM/$d" ] && printf '  %-12s %s\n' "$d" "$(du -sh "$PLATFORM/$d" 2>/dev/null | cut -f1)"; done
exit $rc

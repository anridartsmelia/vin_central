#!/usr/bin/env bash
# tools/watchdog/rollback-p08.sh - undo install-p08.sh: put ~/watchdog.sh.orig back and restart the watchdog. HOST ONLY.
#   bash ~/platform/tools/watchdog/rollback-p08.sh
set -u
LIVE=$HOME/watchdog.sh; ORIG=$HOME/watchdog.sh.orig; PIDF=$HOME/logs/watchdog.pid; STATEF=$HOME/logs/watchdog.json
die() { echo "rollback-p08: $*" >&2; exit 1; }
[ "$(uname -s)" = Linux ] || die "host only"
[ -f "$ORIG" ] || die "no $ORIG"
pid=$(cat "$PIDF" 2>/dev/null)
if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
  [ "$(tr "\0" " " < "/proc/$pid/cmdline")" = "bash $LIVE " ] || die "pid $pid is not 'bash ~/watchdog.sh'; not touching it"
  grep -q '"paused":\[\]' "$STATEF" || echo "rollback-p08: WARNING: something is paused ($(grep -o '"paused":\[[^]]*\]' "$STATEF")); it stays SIGSTOPped when the watchdog is killed. SIGCONT it by hand."
fi
cp -p "$ORIG" "$LIVE.rb.$$" && mv -f "$LIVE.rb.$$" "$LIVE" || die "could not restore"
[ -n "$pid" ] && { kill -TERM "$pid" 2>/dev/null; for i in $(seq 1 20); do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done; kill -KILL "$pid" 2>/dev/null; }
( setsid nohup bash "$LIVE" > /dev/null 2>&1 < /dev/null & )
sleep 3
n=$(cat "$PIDF" 2>/dev/null); sh=$(sha256sum < "$LIVE")
kill -0 "$n" 2>/dev/null && echo "rollback-p08: original restored (sha ${sh%% *}), watchdog pid $n" || die "watchdog did not restart"

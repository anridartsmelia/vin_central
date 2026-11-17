#!/usr/bin/env bash
# tools/watchdog/install-p08.sh - P0.8 LIVE STEP: install the role allow-list watchdog and restart the watchdog. RUNS ON THE HOST ONLY.
# PREPARED, NOT APPLIED. It changes ONE live file (~/watchdog.sh) and restarts ONE live process (the watchdog, a few
# seconds, no effect on the apps). Run it only with the user's go-ahead; the original is saved first and rollback-p08.sh undoes it.
#
#   bash ~/platform/tools/watchdog/install-p08.sh [--dry-run]
#
# Refuses (changes nothing) unless: the new script passes `bash -n` and contains the allow-list; ~/watchdog.sh is byte-identical to
# ~/watchdog.sh.orig (so it never overwrites a change somebody else made); the running watchdog is `bash ~/watchdog.sh`
# (the command line start_all.sh's pgrep matches) and has NOTHING paused (killing it would strand a SIGSTOPped process).
# Method: write the new file next to the live one and rename it over (atomic; the running bash keeps its old inode), SIGTERM the old
# watchdog by the pid file, relaunch it exactly as start_all.sh does, and check the new pid and the 'role allow-list on' log line.
set -u
NEW=$(ls "$HOME/platform/tools/server-watchdog.sh" "$HOME/platform/tools/watchdog/server-watchdog.sh" 2>/dev/null | head -1)
LIVE=$HOME/watchdog.sh; ORIG=$HOME/watchdog.sh.orig; PIDF=$HOME/logs/watchdog.pid; LOGF=$HOME/logs/watchdog.log; STATEF=$HOME/logs/watchdog.json
NOTE=$HOME/platform/rollback/P0.8.md
DRY=0; [ "${1:-}" = --dry-run ] && DRY=1
die() { echo "install-p08: REFUSED: $*" >&2; exit 1; }
say() { echo "install-p08: $*"; }
[ "$(uname -s)" = Linux ] || die "host only"
[ -n "$NEW" ] && [ -f "$NEW" ] || die "new script not found (sync it with tools/sync-stage.sh --tools server-watchdog.sh watchdog)"
bash -n "$NEW" || die "new script has a syntax error"
grep -q 'role allow-list on' "$NEW" || die "new script has no allow-list"
[ -f "$ORIG" ] || cp -p "$LIVE" "$ORIG"
shaN=$(sha256sum < "$NEW"); shaL=$(sha256sum < "$LIVE"); shaO=$(sha256sum < "$ORIG")
if [ "$shaN" = "$shaL" ]; then
  say "~/watchdog.sh already is the new script"
elif [ "$shaL" != "$shaO" ]; then
  die "~/watchdog.sh differs from ~/watchdog.sh.orig and from the new script: someone changed it; look before overwriting"
fi
pid=$(cat "$PIDF" 2>/dev/null) || die "no pid file $PIDF"
cmd=$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null) || die "pid $pid (pid file) is not running"
[ "$cmd" = "bash $LIVE " ] || die "pid $pid is '$cmd', not 'bash $LIVE': not touching it"
grep -q '"paused":\[\]' "$STATEF" || die "the watchdog has something paused ($(grep -o '"paused":\[[^]]*\]' "$STATEF")): resume it first"
say "checks passed: new sha ${shaN:0:12}, live sha ${shaL:0:12}, orig sha ${shaO:0:12}, old watchdog pid $pid, nothing paused"
[ "$DRY" = 1 ] && { say "dry run: nothing changed"; exit 0; }
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p "$HOME/platform/rollback"
if [ "$shaN" != "$shaL" ]; then
  cp "$NEW" "$LIVE.new.$$" && chmod --reference="$LIVE" "$LIVE.new.$$" && mv -f "$LIVE.new.$$" "$LIVE" || die "could not write the new script"
  say "~/watchdog.sh replaced (atomic rename); original kept in ~/watchdog.sh.orig"
fi
kill -TERM "$pid" 2>/dev/null
for i in $(seq 1 20); do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
kill -0 "$pid" 2>/dev/null && { say "old watchdog $pid did not exit; sending SIGKILL"; kill -KILL "$pid" 2>/dev/null; sleep 1; }
( setsid nohup bash "$LIVE" > /dev/null 2>&1 < /dev/null & )
for i in $(seq 1 20); do n=$(cat "$PIDF" 2>/dev/null); [ -n "$n" ] && [ "$n" != "$pid" ] && kill -0 "$n" 2>/dev/null && break; sleep 0.5; done
n=$(cat "$PIDF" 2>/dev/null)
[ -n "$n" ] && [ "$n" != "$pid" ] && kill -0 "$n" 2>/dev/null || die "the new watchdog did not start; run rollback-p08.sh NOW"
[ "$(tr "\0" " " < "/proc/$n/cmdline")" = "bash $LIVE " ] || say "WARNING: new watchdog command line differs from the one start_all.sh's pgrep matches"
sleep 2
tail -n 5 "$LOGF" | grep -q 'role allow-list on' && say "log shows 'role allow-list on'" || say "WARNING: no 'role allow-list on' line in the last 5 log lines"
# the running process must be executing the CURRENT file (same inode as the open script descriptor)
fdi=$(stat -L -c %i "/proc/$n/fd/255" 2>/dev/null); lvi=$(stat -c %i "$LIVE")
[ -n "$fdi" ] && [ "$fdi" = "$lvi" ] && say "running watchdog executes the installed file (inode $lvi)" || say "WARNING: running watchdog's script inode ($fdi) differs from the installed file ($lvi)"
{ echo; echo "- APPLIED $STAMP: ~/watchdog.sh replaced by tools/server-watchdog.sh (sha256 ${shaN%% *}); old watchdog pid $pid replaced by pid $n."; } >> "$NOTE"
say "done: watchdog pid $n. Rollback: bash ~/platform/tools/watchdog/rollback-p08.sh"

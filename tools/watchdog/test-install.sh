#!/bin/bash
# tools/watchdog/test-install.sh - proves install-p08.sh and rollback-p08.sh in a SANDBOX HOME (HOST ONLY; run by tools/ci/P0.8.sh).
# The sandbox has its own ~/watchdog.sh, ~/watchdog.sh.orig, ~/logs and a sandbox watchdog process. In the sandbox the watchdog scripts
# are patched so that is_job never matches (no process on the host can be signalled). The real ~/watchdog.sh and the live watchdog are
# only READ (sha256 and pid before and after, to show they did not change).
T=$HOME/platform/tools
NEWSRC=$(ls "$T/server-watchdog.sh" "$T/watchdog/server-watchdog.sh" 2>/dev/null | head -1)
INST=$T/watchdog/install-p08.sh; RB=$T/watchdog/rollback-p08.sh
SB=$HOME/platform/scratch/p08-install-sandbox
fail=0; ok() { echo "PASS  $*"; }; bad() { echo "FAIL  $*"; fail=1; }
live_sha=$(sha256sum < ~/watchdog.sh); live_pid=$(cat ~/logs/watchdog.pid)
stop_sb() { [[ -s $SB/logs/watchdog.pid ]] && kill "$(cat "$SB/logs/watchdog.pid")" 2>/dev/null; }
trap 'stop_sb; sleep 1; rm -rf "$SB"' EXIT
rm -rf "$SB"; mkdir -p "$SB/logs" "$SB/platform/tools" "$SB/platform/rollback"
safe() { sed '/^is_job() {/a\  return 1' "$1"; }
safe "$HOME/watchdog.sh.orig" > "$SB/watchdog.sh"; chmod 755 "$SB/watchdog.sh"; cp -p "$SB/watchdog.sh" "$SB/watchdog.sh.orig"
safe "$NEWSRC" > "$SB/platform/tools/server-watchdog.sh"
grep -q 'role allow-list on' "$SB/platform/tools/server-watchdog.sh" || bad "sandbox new script lacks the allow-list line"
HOME=$SB WD_INTERVAL=2 setsid nohup bash "$SB/watchdog.sh" > /dev/null 2>&1 < /dev/null &
for i in $(seq 1 20); do [[ -s $SB/logs/watchdog.json ]] && break; sleep 0.5; done
OLDPID=$(cat "$SB/logs/watchdog.pid"); echo "# sandbox watchdog pid $OLDPID, cmdline: $(tr '\0' ' ' < /proc/$OLDPID/cmdline)"
run() { HOME=$SB bash "$1" "${@:2}" 2>&1; }
cs() { WATCHDOG_FILE="$SB/watchdog.sh" WATCHDOG_PIDFILE="$SB/logs/watchdog.pid" bash "$T/stage/can-start.sh" 2>&1; }

echo "== 1. refuses when ~/watchdog.sh is neither the original nor the new script"
cp -p "$SB/watchdog.sh" "$SB/keep"; echo '# edited by someone' >> "$SB/watchdog.sh"
out=$(run "$INST"); rc=$?; echo "$out" | sed 's/^/   /'
[[ $rc == 1 ]] && echo "$out" | grep -q 'someone changed it' && ok "refused (rc 1) and said why" || bad "did not refuse (rc $rc)"
[[ $(cat "$SB/logs/watchdog.pid") == "$OLDPID" ]] && ok "sandbox watchdog untouched" || bad "watchdog was restarted"
cp -p "$SB/keep" "$SB/watchdog.sh"

echo "== 2. refuses when the watchdog has something paused"
sleep 3; cp "$SB/logs/watchdog.json" "$SB/json.keep"
sed -i 's/"paused":\[\]/"paused":["99999"]/' "$SB/logs/watchdog.json"
out=$(run "$INST"); rc=$?; echo "$out" | sed 's/^/   /'
[[ $rc == 1 ]] && echo "$out" | grep -q 'paused' && ok "refused while something is paused" || bad "did not refuse (rc $rc)"
sleep 3   # the watchdog rewrites its state file every 2 s

echo "== 3. --dry-run changes nothing"
sha_before=$(sha256sum < "$SB/watchdog.sh")
out=$(run "$INST" --dry-run); rc=$?; echo "$out" | sed 's/^/   /'
[[ $rc == 0 ]] && [[ $(sha256sum < "$SB/watchdog.sh") == "$sha_before" ]] && [[ $(cat "$SB/logs/watchdog.pid") == "$OLDPID" ]] && ok "dry run: rc 0, nothing changed" || bad "dry run changed something or failed (rc $rc)"

echo "$(cs)" | grep -q 'no role allow-list' && ok "can-start.sh refuses stage python while the watchdog has no allow-list" || bad "can-start.sh did not refuse before the install"

echo "== 4. the real install (in the sandbox)"
out=$(run "$INST"); rc=$?; echo "$out" | sed 's/^/   /'
NEWPID=$(cat "$SB/logs/watchdog.pid")
[[ $rc == 0 ]] && ok "install exit 0" || bad "install exit $rc"
[[ $(sha256sum < "$SB/watchdog.sh") == $(sha256sum < "$SB/platform/tools/server-watchdog.sh") ]] && ok "~/watchdog.sh is now the new script" || bad "file not replaced"
[[ $(sha256sum < "$SB/watchdog.sh.orig") == "$sha_before" ]] && ok ".orig still holds the original" || bad ".orig changed"
[[ $NEWPID != "$OLDPID" ]] && kill -0 "$NEWPID" 2>/dev/null && ok "new watchdog pid $NEWPID is running" || bad "no new watchdog"
kill -0 "$OLDPID" 2>/dev/null && bad "old watchdog still running" || ok "old watchdog pid $OLDPID is gone"
grep -q 'role allow-list on' "$SB/logs/watchdog.log" && ok "log has the 'role allow-list on' line" || bad "no allow-list log line"
echo "$out" | grep -q 'executes the installed file' && ok "running process executes the installed file (inode check)" || bad "inode check did not pass"
[[ $(tr '\0' ' ' < /proc/$NEWPID/cmdline) == "bash $SB/watchdog.sh " ]] && ok "command line is exactly 'bash <path>/watchdog.sh' (what start_all.sh's pgrep matches)" || bad "unexpected command line"
grep -q "APPLIED" "$SB/platform/rollback/P0.8.md" 2>/dev/null && ok "rollback note records the install" || bad "note not updated"
csout=$(cs); echo "$csout" | grep -qi 'watchdog' && bad "can-start.sh still refuses on the watchdog after the install: $csout" || ok "can-start.sh no longer objects to the watchdog after the install"
out=$(run "$INST"); rc=$?
[[ $rc == 0 ]] && ok "second run is harmless (already installed)" || { bad "second run rc $rc"; echo "$out" | sed 's/^/   /'; }

echo "== 5. rollback"
OLDPID2=$(cat "$SB/logs/watchdog.pid")
out=$(run "$RB"); rc=$?; echo "$out" | sed 's/^/   /'
[[ $rc == 0 ]] && ok "rollback exit 0" || bad "rollback exit $rc"
[[ $(sha256sum < "$SB/watchdog.sh") == "$sha_before" ]] && ok "original restored byte for byte" || bad "original not restored"
n=$(cat "$SB/logs/watchdog.pid"); [[ $n != "$OLDPID2" ]] && kill -0 "$n" 2>/dev/null && ok "watchdog restarted (pid $n)" || bad "watchdog not restarted"
tail -n 1 "$SB/logs/watchdog.log" | grep -q "watchdog started (pid $n" && ok "the last log line is the plain start line (old code running, no allow-list line after it)" || bad "new code still running"

echo "$(cs)" | grep -q 'no role allow-list' && ok "can-start.sh refuses again after the rollback" || bad "can-start.sh did not refuse after the rollback"

echo "== 6. the live watchdog was not touched"
[[ $(sha256sum < ~/watchdog.sh) == "$live_sha" && $(cat ~/logs/watchdog.pid) == "$live_pid" ]] && ok "live ~/watchdog.sh and its pid ($live_pid) unchanged" || bad "LIVE watchdog file or pid changed"
(( fail )) && echo "RESULT: FAIL" || echo "RESULT: PASS"
exit $fail

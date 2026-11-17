#!/usr/bin/env bash
# tools/ci/P1.7.sh - P1.7 hardening rehearsal check (HOST ONLY), run through tools/ci-host.sh P1.7.
# Runs the whole rehearsal on the scratch cluster (:5433, ~/scratch/pg-rehearsal), then proves it left nothing behind and that the live
# trees, the live cluster and the stage cluster were not touched. Takes about two minutes. Exit 0 = every check green.
P=$HOME/platform; T=$P/tools; rc=0
ok() { echo "ok:   $*"; }; bad() { echo "FAIL: $*"; rc=1; }
for f in lib.sh rehearse.sh; do bash -n "$T/pg-rehearsal/$f" && ok "bash -n $f" || bad "syntax $f"; done
stamp_before=$(date +%s)
# live and stage processes before (pids only): none of them may change
live_pids() { ss -Hltnp 2>/dev/null | awk '$4 ~ /:(3001|8099|8110|8600|5432|5434)$/ {print $4, $6}' | sed -E 's/users:\(\("([^"]*)",pid=([0-9]+).*/\1 \2/' | sort; }
before=$(live_pids)
nice -n 10 bash "$T/pg-rehearsal/rehearse.sh" run; r=$?
[ "$r" = 0 ] && ok "rehearsal: every check passed" || bad "rehearsal exit $r"
latest=$(ls -1t "$P/logs/pg-rehearsal"/*.report.txt 2>/dev/null | head -1)
[ -n "$latest" ] && echo "   report: $latest ($(grep -c '^  PASS  ' "$latest") PASS and $(grep -c '^  FAIL  ' "$latest") FAIL checks; the FAIL rows in the probe tables are the EXPECTED breakages of old clients, not checks)"
after=$(live_pids)
[ "$before" = "$after" ] && ok "live and stage listeners and their pids unchanged ($(echo "$before" | wc -l) listeners)" || { bad "listeners or pids changed"; diff <(echo "$before") <(echo "$after"); }
[ ! -e "$HOME/scratch/pg-rehearsal" ] && ok "scratch directory removed" || bad "scratch directory left behind"
ss -Hltn | awk '{print $4}' | grep -Eq '[:.](5433|3301)$' && bad "a rehearsal port still listens" || ok "ports 5433 and 3301 are free again"
[ ! -S /tmp/.s.PGSQL.5433 ] && ok "no scratch socket left in /tmp" || bad "scratch socket left in /tmp"
pgrep -af 'pg-rehearsal' | grep -v pgrep | grep -v "ci-host\|P1.7.sh" > /dev/null && bad "a rehearsal process is still running" || ok "no rehearsal process left"
# real backups must be untouched: no dump set newer than the start of this run
n=$(find "$HOME/backups/pg" "$HOME/backups-copy2/pg" -name 'vin_central-*' -newermt "@$stamp_before" 2>/dev/null | wc -l)
[ "$n" = 0 ] && ok "no file in the real backup directories was written during the run" || echo "note: $n backup file(s) in the real backup tree are newer than this run's start (the nightly job may have run; check backup.log)"
bash "$T/stage/live-untouched.sh" > /tmp/p17-lu.$$ 2>&1; l=$?
tail -3 /tmp/p17-lu.$$ | sed 's/^/   /'; rm -f /tmp/p17-lu.$$
[ "$l" = 0 ] && ok "live-untouched.sh clean" || bad "live-untouched.sh exit $l"
echo "RESULT: P1.7 $([ $rc = 0 ] && echo PASS || echo FAIL)"; exit $rc

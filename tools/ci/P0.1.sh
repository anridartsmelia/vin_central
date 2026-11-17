#!/usr/bin/env bash
# tools/ci/P0.1.sh - P0.1 backups check (HOST ONLY): a verified restore into a scratch cluster, the cron block, the newest backups.
B=$HOME/backups; rc=0; ok() { echo "ok:   $*"; }; bad() { echo "FAIL: $*"; rc=1; }
nice -n 10 ionice -c3 bash "$HOME/platform/tools/backup/restore-test.sh" > /tmp/p01-restore.$$ 2>&1; r=$?
grep -E 'IDENTICAL|RESULT|headline|vehicles|vehicle_attributes|public.users|dealer_recommendations' /tmp/p01-restore.$$ | sed 's/^/   /'; rm -f /tmp/p01-restore.$$
[ "$r" = 0 ] && ok "restore-test PASS (restored copy identical to the dump snapshot on every table)" || bad "restore-test exit $r"
bash "$HOME/platform/tools/cron-install.sh" --status 2>&1 | sed 's/^/   /'
bash "$HOME/platform/tools/cron-install.sh" --status 2>&1 | grep -q 'pg-backup.sh' && ok "cron block holds the pg-backup job" || bad "no pg-backup cron line"
last=$(ls -1 "$B/pg/daily"/*.dump 2>/dev/null | tail -1); [ -n "$last" ] && ok "newest dump $(basename "$last") $(stat -c %s "$last") bytes, mode $(stat -c %a "$last")" || bad "no dump"
[ "$(stat -c %a "$last" 2>/dev/null)" = 600 ] && ok "dump is mode 600" || bad "dump mode"
age=$(( $(date +%s) - $(stat -c %Y "$last") )); [ "$age" -lt 93600 ] && ok "newest dump is $((age/3600)) h old (limit 26 h)" || bad "newest dump is $((age/3600)) h old: the nightly job has not run"
[ -d "$HOME/backups-copy2/pg/daily" ] && ok "second copy directory present (D3)" || bad "second copy missing"
bad_perm=$(find "$B" "$HOME/backups-copy2" ! -type l \( -perm /go+rwx \) 2>/dev/null | wc -l); [ "$bad_perm" = 0 ] && ok "no group- or other-accessible entry under the backup roots" || bad "$bad_perm entries are group/other accessible"
# a FAIL line in backup.log newer than the newest OK of the same tool would alarm a scraper
grep -c ' FAIL ' "$B/backup.log" | sed 's/^/   FAIL lines in backup.log (history, informational): /'
du -sh "$B" "$HOME/backups-copy2" | sed 's/^/   /'
echo "RESULT: P0.1 $([ $rc = 0 ] && echo PASS || echo FAIL)"; exit $rc

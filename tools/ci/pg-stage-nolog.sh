#!/usr/bin/env bash
# tools/ci/pg-stage-nolog.sh - proves the stage password step leaves no password text in the stage Postgres log (Phase 0a review fix).
# RUNS ON THE HOST ONLY. Uses a random CANARY string (not a credential) to show the leak path exists without the fix (control) and is
# closed with it, then runs the real `pg-stage.sh passwords` and searches the log for every stage role password (counted, never printed).
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
STAGE=$(cd "$HERE/../stage" 2>/dev/null && pwd || echo "$HOME/platform/tools/stage")
SCRIPT=pg-stage-nolog
. "$STAGE/lib.sh"
PGENV=$ENVDIR/stage-pg.env
PGLOG=$LOGS/pg-stage.log
FAIL=0
ok()  { echo "ok:   $*"; }
bad() { echo "FAIL: $*"; FAIL=1; }
pw=$(envget "$PGENV" STAGE_PG_SUPERUSER_PASSWORD) || { echo "no stage env file"; exit 2; }
run() { PGPASSWORD=$pw psql -X -q -At -h "$PG_SOCK" -p "$PG_PORT" -U postgres -d postgres -f - >/dev/null 2>&1; }
pg_isready -q -h "$PG_SOCK" -p "$PG_PORT" -U postgres -d postgres || { echo "stage cluster is not running"; exit 2; }

CTL=$(openssl rand -hex 8); SLOW=$(openssl rand -hex 8); CTL2=$(openssl rand -hex 8)
echo "-- control (the old behaviour must leak, otherwise this test proves nothing)"
printf "ALTER ROLE p0a_no_such_role WITH PASSWORD 'canary%s';\n" "$CTL" | run
printf "SELECT pg_sleep(1.2), 'canary%s';\n" "$CTL2" | run
sleep 1
[ "$(grep -c "canary$CTL" "$PGLOG")" -ge 1 ] && ok "control: an error without the fix writes the statement (STATEMENT line) to the log" || bad "control did not leak: the test cannot show anything"
[ "$(grep -c "canary$CTL2" "$PGLOG")" -ge 1 ] && ok "control: a slow statement without the fix is logged by log_min_duration_statement" || bad "control: slow statement not logged (threshold changed?)"

echo "-- with the fix (the same SET prefix cmd_passwords uses)"
PFX="SET log_statement = 'none';\nSET log_min_error_statement = 'panic';\nSET log_min_duration_statement = -1;\n"
printf "${PFX}ALTER ROLE p0a_no_such_role WITH PASSWORD 'canary%s';\n" "$SLOW" | run
printf "${PFX}SELECT pg_sleep(1.2), 'canary%s';\n" "$SLOW" | run
sleep 1
[ "$(grep -c "canary$SLOW" "$PGLOG")" = 0 ] && ok "with the SET prefix: 0 occurrences of the canary (failing statement and slow statement)" || bad "the canary reached the log even with the fix"
grep -q 'cmd_passwords\|SET log_statement' "$STAGE/pg-stage.sh" && grep -q "log_min_error_statement = 'panic'" "$STAGE/pg-stage.sh" && ok "pg-stage.sh contains the prefix" || bad "pg-stage.sh does not contain the prefix"

echo "-- the real step"
bash "$STAGE/pg-stage.sh" passwords >/dev/null 2>&1; rc=$?
[ "$rc" = 0 ] && ok "pg-stage.sh passwords exit 0" || bad "pg-stage.sh passwords exit $rc"
sleep 1
n=0; bad_n=0
while IFS= read -r line; do
  case "$line" in STAGE_PG_*PASSWORD=*) v=${line#*=}; [ -n "$v" ] || continue; n=$((n+1)); [ "$(grep -cF -- "$v" "$PGLOG")" = 0 ] || bad_n=$((bad_n+1));; esac
done < "$PGENV"
[ "$n" -gt 0 ] && [ "$bad_n" = 0 ] && ok "searched the log for $n stage role passwords: 0 found" || bad "$bad_n of $n stage role passwords appear in $PGLOG"
pw=""
[ "$FAIL" = 0 ] && echo "RESULT: pg-stage nolog PASS" || echo "RESULT: pg-stage nolog FAIL"
exit $FAIL

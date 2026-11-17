#!/usr/bin/env bash
# tools/ci/P2.7.sh - verification of P2.7 "Oracle fold-in router" (plan section 9). RUNS ON THE GPU HOST ONLY, through tools/ci-host.sh P2.7
# (log and exit file in ~/platform/logs/ci; about 25 minutes: use --detach). Stage only: the live trees, ports, databases and the live data root are only READ.
#
# The code under test is the release synced by tools/sync-stage.sh --label p27 --what platform (override: P27_LABEL); the helpers are ~/platform/tools/ci/p27/*
# (tools/sync-stage.sh --tools ci/p27 ci/P2.7.sh). The library is the staged lab copy of P1.4, UNMODIFIED. The stage app runs ONLY while this script tests it:
# behind the start gate and the memory guard, nice 10, VIN_STAGE=1 VIN_PLATFORM_ROLE=api, loopback only, VIN_ORACLE_URL a CLOSED port.
#
#   0  preconditions; live-untouched before; the live Oracle's process noted; database fingerprints before
#   1  the staged lab and Oracle copies equal the live mirrors (so the reference code IS the live Oracle's and the library is unmodified), the fit-key modules hash alike
#   2  unit tests (resolver against the Oracle's algorithm, bid decision, verdict, routes, pool, shim, static rules) plus the P2.6 policy and mount tests
#   3  the pooled connection against the real stage database: role, read-only, no base table, indexes, pool bounds
#   4  the new resolver against the OLD Oracle's resolver, in-process on the stage database: the 100 baseline VINs and every VIN of the stage copy
#   5  the stage app on the stage database: /m/lab/vinprice equals the baseline for 100 VINs through the shim; /m/vin for the same VINs; no connection to an Oracle is ever made
#   6  the stage app on a clone of the stage database with prepared lots: fresh, stale, closed and mid-sale bids end to end; Postgres refusing connections (503, not a trace); recovery
#   7  what the run left behind: the stage database unchanged, live-untouched, the live Oracle's process unchanged, no stage process left running
# No credential is printed: DSNs and the assertion key are read from the mode-600 env files into variables of subshells; the helpers pass them by environment.
SCRIPT=ci-p27
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
LABEL=${P27_LABEL:-p27}
R=$P/releases/$LABEL/platform
SRC=$R/apps/models
LAB=${P27_LAB:-$P/releases/${P14_LABEL:-p14}/lab/backend}
PY=$P/venv-models/bin/python
H=$P/tools/ci/p27
PGS=$P/tools/stage/pg-stage.sh
OUT=$LOGS/p27
SCR=p27_scratch
W=$P/scratch/p27
FAIL=0
T0=$(date +%s)
mkdir -p "$OUT" "$W" "$P/run/no-vin-central"
ok()   { echo "ok:   $*"; }
bad()  { echo "FAIL: $*"; FAIL=1; }
head1() { echo; echo "== $*"; }
step_rc() { if [ "$2" = 0 ]; then ok "$1"; else bad "$1 (exit $2)"; fi; }
sql() { "$PGS" psql -d "$STAGE_DB" -At -F $'\t' "$@"; }
export VIN_STAGE=1 VIN_PLATFORM_ROLE=batch PYTHONDONTWRITEBYTECODE=1
# P27_STEPS="6" runs only that step (iteration while building; a green exit file needs all of them)
STEPS=${P27_STEPS:-"1 2 3 4 5 6"}
want() { case " $STEPS " in *" $1 "*) return 0;; esac; return 1; }
SAMPLER_PID=""
stop_sampler() { touch "$OUT/sample.stop"; [ -n "$SAMPLER_PID" ] && wait "$SAMPLER_PID" 2>/dev/null; SAMPLER_PID=""; }
cleanup() { stop_sampler; bash "$H/app.sh" stop > /dev/null 2>&1; "$PGS" psql -d postgres -c "DROP DATABASE IF EXISTS $SCR WITH (FORCE)" > /dev/null 2>&1; }
trap cleanup EXIT

head1 "0. preconditions"
[ -d "$SRC/platform_models/server/vin" ] || { echo "no release at $R (laptop: tools/sync-stage.sh --label $LABEL --what platform)"; exit 2; }
[ -x "$PY" ] || { echo "no venv at $P/venv-models"; exit 2; }
[ -d "$LAB/demandlab" ] || { echo "no staged library at $LAB (tools/ci/models.sh stage-lab)"; exit 2; }
for f in app.sh itest.sh unit.sh refcmp.sh dbcheck.sh; do [ -f "$H/$f" ] || { echo "helper $H/$f is missing (laptop: tools/sync-stage.sh --tools ci/p27 ci/P2.7.sh)"; exit 2; }; done
[ -d "$P/baseline/vins100" ] || { echo "no P0.7 baseline at $P/baseline"; exit 2; }
"$PGS" status > /dev/null 2>&1 || { echo "the stage cluster is not running"; exit 2; }
pidfile_alive "$RUN/memguard.pid" || { echo "the memory guard is not running (tools/stage/up.sh)"; exit 2; }
"$STAGE_TOOLS_DIR/can-start.sh" || { echo "the start gate refused"; exit 2; }
echo "release: $(cat "$R/.release-info" 2>/dev/null)"
echo "python $("$PY" -V 2>&1), fastapi $("$PY" -c 'import fastapi; print(fastapi.__version__)'), psycopg $("$PY" -c 'import psycopg; print(psycopg.__version__)')"
echo "MemAvailable $(mem_avail_mb) MB"
bash "$P/tools/stage/live-untouched.sh" > "$OUT/live-untouched-before.log" 2>&1; step_rc "live-untouched before" $?
ORA_PID=$(port_pids 8110 | head -1)
ORA_START=$([ -n "$ORA_PID" ] && ps -o lstart= -p "$ORA_PID" 2>/dev/null)
echo "   the live Oracle: pid ${ORA_PID:-none}, started $ORA_START (noted, never requested)"
fingerprint() {
  sql -c "select 'rows ' || (select count(*) from public.vehicles) || ' ' || (select count(*) from public.vehicle_attributes) || ' ' || (select count(*) from public.copart_lots) || ' ' || (select count(*) from public.iaai_lots)" \
      -c "select 'writes ' || sum(n_tup_ins + n_tup_upd + n_tup_del) from pg_stat_user_tables where schemaname = 'public' and relname in ('vehicles', 'vehicle_attributes', 'copart_lots', 'iaai_lots')" \
      -c "select 'pointer ' || coalesce(string_agg(name || '=' || snapshot_set_id, ',' order by name), '-') from models.pointer" \
      -c "select 'sets ' || count(*) from models.snapshot_set" -c "select 'fits ' || count(*) from models.model_version" 2>&1; }
fingerprint > "$OUT/db-before.txt" 2>&1; sed 's/^/   /' "$OUT/db-before.txt"

if want 1; then
head1 "1. the staged copies equal the live mirrors: the reference Oracle code is the live Oracle's, the library is unmodified"
( export P14_LABEL=${P14_LABEL:-p14} MODELS_SRC=$SRC; bash "$P/tools/ci/models.sh" hashes ) > "$OUT/hashes.log" 2>&1; rc=$?
tail -5 "$OUT/hashes.log" | cut -c1-200 | sed 's/^/   /'
step_rc "staged lab + Oracle files == live mirror; the fit-key modules hash alike (tools/ci/models.sh hashes)" $rc
( cd "$LAB" && sha256sum -c "$LAB/../SOURCE.sha256" 2>&1 | grep -vc ': OK$' ) > "$OUT/lab-self.txt" 2>&1
[ "$(cat "$OUT/lab-self.txt")" = 0 ] && ok "every file of the staged lab copy still has the sha256 recorded when it was copied (the shim and the tests changed no library file)" || bad "the staged lab copy differs from its own SOURCE.sha256"
( cd "$LAB/../../oracle/backend" && sha256sum -c "$LAB/../../oracle/SOURCE.sha256" 2>&1 | grep -vc ': OK$' ) > "$OUT/ora-self.txt" 2>&1
[ "$(cat "$OUT/ora-self.txt")" = 0 ] && ok "every file of the staged Oracle copy (the reference) still has its recorded sha256" || bad "the staged Oracle copy differs from its SOURCE.sha256"

fi
if want 2; then
head1 "2. unit tests"
bash "$H/unit.sh" > "$OUT/unit.log" 2>&1; rc=$?
grep -E "^Ran |^OK|^FAILED" "$OUT/unit.log" | sed 's/^/   /'
step_rc "unit tests (tests.vin.*, tests.server.test_policy/mount/misc/identity/limits)" $rc
[ $rc = 0 ] || grep -E "^(FAIL|ERROR):" -A14 "$OUT/unit.log" | cut -c1-260 | head -80

fi
if want 3; then
head1 "3. the pooled connection, against the real stage database"
bash "$H/dbcheck.sh" > "$OUT/dbcheck.log" 2>&1; rc=$?
grep -E "^(ok|FAIL)|dbcheck:" "$OUT/dbcheck.log" | cut -c1-260 | sed 's/^/   /'
step_rc "dbcheck: role vin_models, read-only, no base table, indexed lookups, bounded pool" $rc

fi
if want 4; then
head1 "4. the new resolver against the OLD Oracle's resolver (the live Oracle's own code, in-process, on the stage copy of vin-central)"
nice -n 10 bash "$H/refcmp.sh" --all > "$OUT/refcmp.log" 2>&1; rc=$?
grep -vE "^   is_car delta" "$OUT/refcmp.log" | cut -c1-260 | sed 's/^/   /'
echo "   is_car deltas (the library's CAR_MAKES decides now; the Oracle's blacklist is gone): $(grep -c '^   is_car delta' "$OUT/refcmp.log") distinct makes, listed in $OUT/refcmp.log"
step_rc "refcmp: every profile equal field by field, claim by claim; the only differences are the plan's" $rc

fi
if want 5; then
head1 "5. the stage app on the stage database"
# wait for a free stage port for the Python API (another stage package may be testing on 8199 at the same time)
for i in $(seq 1 180); do port_bound "$STAGE_PY_PORT" && port_bound "$STAGE_CUTOVER_PY_PORT" || break; sleep 10; done
RUNLOG=$OUT/app.main.log
export P27_APP_LOG=$RUNLOG
: > "$RUNLOG"
rm -f "$OUT/sample.stop" "$OUT/sample.result"
bash "$H/app.sh" start; rc=$?; step_rc "app started (VIN_STAGE=1 VIN_PLATFORM_ROLE=api, closed Oracle port)" $rc
[ $rc = 0 ] || { echo "cannot continue"; exit 1; }
PYPORT=$(cat "$RUN/p27-api.port")
echo "   the app listens on 127.0.0.1:$PYPORT"
nonloop=$(ss -Hltn | awk '{print $4}' | grep -E ":$PYPORT\$" | grep -vc '^127\.0\.0\.1:')
[ "$nonloop" = 0 ] && ok "the app listens on 127.0.0.1 only" || bad "the app listens beyond loopback"
APPPID=$(cat "$RUN/p27-api.pid")
grep -qazx "VIN_ORACLE_URL=http://127.0.0.1:9" "/proc/$APPPID/environ" && ok "the app's VIN_ORACLE_URL is the closed port 9 (a leak would fail loudly)" || bad "VIN_ORACLE_URL is not the closed port in the app's environment"
for i in $(seq 1 120); do curl -s -m 3 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PYPORT/readyz" | grep -q 200 && break; sleep 2; done
echo "   RECORDED: RSS of the app when /readyz turned true: $(awk '/^VmRSS:/{printf "%d MB", $2/1024}' /proc/$APPPID/status)"
grep -E '"event":"(compat_installed|vin_router_mounted|store_ready|legacy_mounted)"' "$RUNLOG" | cut -c1-260 | sed 's/^/   /'
grep -q '"event":"compat_installed"' "$RUNLOG" && ok "the in-process resolver shim was installed at startup" || bad "no compat_installed event: the shim is not installed"
grep -q '"event":"vin_router_mounted"' "$RUNLOG" && ok "/m/vin is mounted" || bad "/m/vin is not mounted"
# every 0.2 s: does the app hold a connection (or a connection attempt) to the live Oracle's port 8110 or to the closed port 9?
( n=0; hit=0; while [ ! -e "$OUT/sample.stop" ]; do n=$((n+1)); if ss -Htnap 2>/dev/null | awk '$5 ~ /:(8110|9)$/' | grep -q "pid=$APPPID,"; then hit=$((hit+1)); fi; sleep 0.2; done; echo "$n $hit" > "$OUT/sample.result" ) &
SAMPLER_PID=$!
bash "$H/itest.sh" main --log "$RUNLOG" > "$OUT/itest-main.log" 2>&1; rc=$?
grep -E "^(ok|FAIL)|RECORDED|PROBLEM|DIFF|^==|main:" "$OUT/itest-main.log" | cut -c1-330 | sed 's/^/   /'
step_rc "main: shim parity with the baseline, /m/vin end to end, contract, states, concurrency, log" $rc
stop_sampler
read -r SN SH < "$OUT/sample.result"
[ "${SH:-1}" = 0 ] && ok "no connection to port 8110 (the live Oracle) or to the closed port 9 was ever seen from the app in $SN samples taken every 0.2 s" || bad "the app held a connection to 8110 or 9 in ${SH:-?} of ${SN:-?} samples"
MAXCONN=$("$PGS" psql -d "$STAGE_DB" -At -c "select count(*) from pg_stat_activity where application_name = 'platform-models-vin'")
ROLEOK=$("$PGS" psql -d "$STAGE_DB" -At -c "select string_agg(distinct usename, ',') from pg_stat_activity where application_name = 'platform-models-vin'")
echo "   RECORDED: the router holds $MAXCONN database connection(s), as role(s) ${ROLEOK:-none} (pool size 4)"
if [ "${MAXCONN:-9}" -le 4 ] && { [ "${MAXCONN:-9}" = 0 ] || [ "${ROLEOK:-x}" = vin_models ]; }; then ok "at most 4 connections, all as vin_models"; else bad "the router's connections are not as expected: $MAXCONN as $ROLEOK"; fi
echo "   RECORDED: RSS of the app after the run: $(awk '/^VmRSS:/{printf "%d MB", $2/1024}' /proc/$APPPID/status); MemAvailable $(mem_avail_mb) MB"
grep -q '"state":"ok"' "$RUN/memguard.state" 2>/dev/null && ok "the memory guard stayed in state ok" || bad "the memory guard is not in state ok: $(cat "$RUN/memguard.state" 2>/dev/null | cut -c1-150)"
errs=$(grep -c '"level":"error"' "$RUNLOG"); [ "$errs" = 0 ] && ok "no error-level line in the app log" || bad "$errs error-level line(s) in the app log"
bash "$H/app.sh" stop; step_rc "app stopped, port free" $?

fi
if want 6; then
head1 "6. the stage app on a clone of the stage database: bids of every age, and Postgres refusing connections"
SPW=$(envget "$ENVDIR/stage-pg.env" STAGE_PG_SUPERUSER_PASSWORD) || exit 2
"$PGS" psql -d postgres -c "DROP DATABASE IF EXISTS $SCR WITH (FORCE)" -c "CREATE DATABASE $SCR" > /dev/null; step_rc "scratch database $SCR created on the stage cluster" $?
( export PGPASSWORD=$SPW; pg_dump -h "$PG_SOCK" -p "$PG_PORT" -U postgres -Fc -d "$STAGE_DB" -f "$W/clone.dump" ) 2> "$OUT/clone-dump.log"; step_rc "the stage database dumped (read only)" $?
( export PGPASSWORD=$SPW; pg_restore -h "$PG_SOCK" -p "$PG_PORT" -U postgres -d "$SCR" "$W/clone.dump" ) > "$OUT/clone-restore.log" 2>&1
SPW=""
n_src=$(sql -c "select count(*) from public.vehicles"); n_dst=$("$PGS" psql -d "$SCR" -At -c "select count(*) from public.vehicles")
[ -n "$n_src" ] && [ "$n_src" = "$n_dst" ] && ok "the clone holds the same vehicles ($n_dst) and the same views" || bad "the clone differs: $n_src vs $n_dst"
"$PGS" psql -d "$SCR" -At -c "select count(*) from public.v_vehicle_profile_v1 where vin = '4T1BF1FK2EU336816'" | grep -qx 1 && ok "the profile view works on the clone" || bad "the profile view does not work on the clone"
# four cars of the baseline that have a Copart bid and a usable max bid before repair
"$PY" - "$P/baseline/vins100" "$W/scratch-vins.json" <<'PYEOF'
import json, sys, pathlib
d = pathlib.Path(sys.argv[1]); out = []
for f in sorted(d.glob("*.json")):
    x = json.loads(f.read_text())
    if x.get("ok") and (x.get("car") or {}).get("current_bid") and (x["car"].get("source") == "copart") and ((x.get("max_bid") or {}).get("before_repair") or 0) >= 4000:
        out.append(f.stem)
assert len(out) >= 4, out
json.dump(dict(zip(("fresh", "stale", "closed", "midsale"), out[:4])), open(sys.argv[2], "w"))
PYEOF
step_rc "four cars chosen from the baseline (a Copart bid and a usable max bid before repair)" $?
FRESH=$("$PY" -c "import json;print(json.load(open('$W/scratch-vins.json'))['fresh'])"); STALE=$("$PY" -c "import json;print(json.load(open('$W/scratch-vins.json'))['stale'])")
CLOSED=$("$PY" -c "import json;print(json.load(open('$W/scratch-vins.json'))['closed'])"); MID=$("$PY" -c "import json;print(json.load(open('$W/scratch-vins.json'))['midsale'])")
cat > "$W/prep.sql" <<'SQL'
-- all times UTC; the lot text is the one the Copart export writes ('MM/DD/YYYY hh:mm am/pm GMT+n'), which public.copart_sale_at() parses
\set tomorrow `date -u -d tomorrow +%m/%d/%Y`
\set yesterday `date -u -d yesterday +%m/%d/%Y`
UPDATE public.copart_lots SET sale_date = :'tomorrow' || ' 06:00 pm GMT+0', imported_at = (now() AT TIME ZONE 'UTC') - interval '1 hour' WHERE vin = :'fresh';
UPDATE public.vehicle_attributes SET value = '$100', observed_at = (now() AT TIME ZONE 'UTC') - interval '1 hour' WHERE vin = :'fresh' AND name = 'current_bid' AND source = 'copart';
UPDATE public.copart_lots SET sale_date = :'tomorrow' || ' 06:00 pm GMT+0', imported_at = (now() AT TIME ZONE 'UTC') - interval '2 days' WHERE vin = :'stale';
UPDATE public.vehicle_attributes SET value = '$99999', observed_at = (now() AT TIME ZONE 'UTC') - interval '2 days' WHERE vin = :'stale' AND name = 'current_bid' AND source = 'copart';
UPDATE public.copart_lots SET sale_date = :'yesterday' || ' 06:00 pm GMT+0', imported_at = (now() AT TIME ZONE 'UTC') - interval '3 days' WHERE vin = :'closed';
UPDATE public.vehicle_attributes SET value = '$99999', observed_at = (now() AT TIME ZONE 'UTC') - interval '1 minute' WHERE vin = :'closed' AND name = 'current_bid' AND source = 'copart';
UPDATE public.copart_lots SET sale_date = :'yesterday' || ' 06:00 pm GMT+0', imported_at = (now() AT TIME ZONE 'UTC') - interval '3 days' WHERE vin = :'midsale';
UPDATE public.vehicle_attributes SET value = '$500', observed_at = (date_trunc('day', now() AT TIME ZONE 'UTC') - interval '1 day') + interval '19 hours' WHERE vin = :'midsale' AND name = 'current_bid' AND source = 'copart';
SELECT 'prepared ' || vin || ' ' || source || ' auction_at ' || coalesce(auction_at::text, 'NULL') || ' imported ' || imported_at FROM public.v_lots WHERE vin IN (:'fresh', :'stale', :'closed', :'midsale') ORDER BY vin;
SQL
"$PGS" psql -d "$SCR" -v ON_ERROR_STOP=1 -v fresh="$FRESH" -v stale="$STALE" -v closed="$CLOSED" -v midsale="$MID" -f "$W/prep.sql" > "$OUT/prep.log" 2>&1; rc=$?
sed 's/^/   /' "$OUT/prep.log" | cut -c1-200
step_rc "the four cars' lots and bids prepared on the clone (fresh, stale, closed, seen mid-sale); the clone is dropped at the end" $rc
RUNLOG2=$OUT/app.scratch.log
export P27_APP_LOG=$RUNLOG2 P27_SCRATCH_VINS=$W/scratch-vins.json
: > "$RUNLOG2"
bash "$H/app.sh" start --db "$SCR"; rc=$?; step_rc "app started on the clone" $rc
if [ $rc = 0 ]; then
  PYPORT=$(cat "$RUN/p27-api.port")
  for i in $(seq 1 120); do curl -s -m 3 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PYPORT/readyz" | grep -q 200 && break; sleep 2; done
  bash "$H/itest.sh" scratch > "$OUT/itest-scratch.log" 2>&1; rc=$?
  grep -E "^(ok|FAIL)|RECORDED|^==|scratch:" "$OUT/itest-scratch.log" | cut -c1-330 | sed 's/^/   /'
  step_rc "scratch: a fresh bid is used, a stale or mid-sale bid is shown and never used, a bid after the auction is the final price" $rc
  # Postgres refuses new connections to the database the app reads, and the app's own connections are cut
  "$PGS" psql -d postgres -c "ALTER DATABASE $SCR ALLOW_CONNECTIONS false" -c "SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE datname = '$SCR' AND usename = 'vin_models'" > "$OUT/down.log" 2>&1
  step_rc "the clone refuses connections and the app's sessions are terminated (Postgres 'down' for the router)" $?
  bash "$H/itest.sh" down > "$OUT/itest-down.log" 2>&1; rc=$?
  grep -E "^(ok|FAIL)|RECORDED|^==|down:" "$OUT/itest-down.log" | cut -c1-330 | sed 's/^/   /'
  step_rc "down: 503 db_unavailable with the one error body on every route, the rest of the app unaffected" $rc
  "$PGS" psql -d postgres -c "ALTER DATABASE $SCR ALLOW_CONNECTIONS true" > /dev/null; step_rc "connections allowed again" $?
  bash "$H/itest.sh" recover > "$OUT/itest-recover.log" 2>&1; rc=$?
  grep -E "^(ok|FAIL)|^==|recover:" "$OUT/itest-recover.log" | cut -c1-330 | sed 's/^/   /'
  step_rc "recover: the pool recovers without a restart" $rc
  errs=$(grep -c '"level":"error"' "$RUNLOG2"); [ "$errs" = 0 ] && ok "no error-level line in the app log (a 503 from a refused connection is a warning, never an unhandled error)" || { bad "$errs error-level line(s) in the app log"; grep '"level":"error"' "$RUNLOG2" | head -3 | cut -c1-300; }
  bash "$H/app.sh" stop; step_rc "app stopped, port free" $?
fi
"$PGS" psql -d postgres -c "DROP DATABASE IF EXISTS $SCR WITH (FORCE)" > /dev/null; step_rc "scratch database dropped" $?

fi
head1 "7. what the run left behind"
fingerprint > "$OUT/db-after.txt" 2>&1
if cmp -s "$OUT/db-before.txt" "$OUT/db-after.txt"; then ok "the stage database is unchanged: the four legacy tables (rows and write counters), the pointer, the sets and the fits equal what they were"; else bad "the stage database changed"; diff "$OUT/db-before.txt" "$OUT/db-after.txt" | sed 's/^/   /'; fi
bash "$P/tools/stage/live-untouched.sh" > "$OUT/live-untouched-after.log" 2>&1; step_rc "live-untouched after" $?
tail -2 "$OUT/live-untouched-after.log" | sed 's/^/   /'
ORA_PID2=$(port_pids 8110 | head -1)
ORA_START2=$([ -n "$ORA_PID2" ] && ps -o lstart= -p "$ORA_PID2" 2>/dev/null)
[ "$ORA_PID" = "$ORA_PID2" ] && [ "$ORA_START" = "$ORA_START2" ] && ok "the live Oracle is the same process it was (pid $ORA_PID, started $ORA_START): not restarted, not touched" || bad "the live Oracle process changed: $ORA_PID/$ORA_START -> $ORA_PID2/$ORA_START2"
[ ! -e "$RUN/p27-api.pid" ] && ok "no p27 stage app is left running" || bad "the p27 pid file is still there"
{ grep -h "RECORDED" "$OUT/itest-main.log" "$OUT/itest-scratch.log" "$OUT/itest-down.log" 2>/dev/null; grep -h "seconds:" "$OUT/refcmp.log" 2>/dev/null | sed 's/^ */RECORDED: refcmp /'; } > "$OUT/recorded-figures.txt"
echo "   recorded figures: $OUT/recorded-figures.txt ($(wc -l < "$OUT/recorded-figures.txt") lines)"

echo
echo "elapsed $(( $(date +%s) - T0 )) s"
if [ "$FAIL" = 0 ]; then echo "P2.7: ALL GREEN"; else echo "P2.7: FAILED"; fi
exit $FAIL

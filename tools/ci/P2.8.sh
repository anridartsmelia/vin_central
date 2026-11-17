#!/usr/bin/env bash
# tools/ci/P2.8.sh - verification of P2.8 "Compute path and workers" (plan section 9). RUNS ON THE GPU HOST ONLY, through tools/ci-host.sh P2.8
# (log and exit file in ~/platform/logs/ci; about 30 minutes: use --detach). Stage only: the live trees, ports, databases and the live data root are only READ.
#
# The code under test is the release synced by tools/ci/p28/sync.sh (label p28; override P28_LABEL); helpers are ~/platform/tools/ci/p28/*.sh (tools/sync-stage.sh --tools ci/p28
# ci/P2.8.sh). The library is the staged lab copy of P1.4, UNMODIFIED. Every database write of the tests goes to SCRATCH databases of the stage cluster (p28_scratch, p28_refit):
# vin_central_stage is only read (pg_dump) and a fingerprint of the tables this package writes proves that it is unchanged. The Python API under test listens on 127.0.0.1:$P28_PORT
# (default 8198; the product's stage port 8199 may be held by another package of the phase). Every process carries VIN_STAGE=1 and VIN_PLATFORM_ROLE; the memory guard runs.
#
#   0  preconditions; live-untouched before; fingerprint of what this package could write
#   1  syntax and unit tests (shell helpers, python modules, tests/compute and tests/worker: keys, routes with a fake library and store, pool, waiter, configuration)
#   2  workers refuse a wrong configuration (exit 78, key names only)
#   3  the main stack on the scratch database: API with the compute path, two estimate workers (lease 20 s), a batch worker
#        warming   no worker holds the fits: 202 warming, never a price, nothing enqueued
#        main      golden Camry equals the P0.7 baseline through worker + cache + API; VIN and hand-described car equal the library's own answer; 8 identical lookups = 1 job;
#                  8 different cars = 8 priced answers (some via 202); errors and early answers; the warm job: zero refits
#        restart   an estimate worker stopped and started again: zero refits, ready in seconds
#        kill      kill -9 of the estimate worker that holds a job: taken over after the lease, completed once
#        load      light-route latency while a market backtest runs niced on cores 8-39 (RECORDED)
#        tailer    progress.jsonl -> models.run_event, idempotent
#        jobs      batch and gpu workers: takeover, drain, drain timeout, cancel, capabilities, failures, run rows, registry jobs (golden gate)
#   4  the REFIT scenario on a scratch library whose fit keys differ: warm job refits the champion set (cold fit time recorded), a second warm refits nothing
#   5  what the run left behind: stage database unchanged, registry verify (every registered tree and fit still hashes as registered), live-untouched, nothing running
# No credential is printed: DSNs and the assertion key are read from the mode-600 env files by the helpers and passed by environment only.
SCRIPT=ci-p28
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
LABEL=${P28_LABEL:-p28}
R=$P/releases/$LABEL/platform
SRC=$R/apps/models
LAB=${P28_LAB:-$P/releases/${P14_LABEL:-p14}/lab/backend}
PY=$P/venv-models/bin/python
H=$P/tools/ci/p28
PGS=$P/tools/stage/pg-stage.sh
OUT=$LOGS/p28
export P28_PORT=${P28_PORT:-8198}
FAIL=0
T0=$(date +%s)
mkdir -p "$OUT" "$P/run/no-vin-central" "$P/scratch/p28"
for f in app estimate-a estimate-b batch-1 gpu-1 tailer-1; do : > "$OUT/$f.log"; done      # this run's logs only
ok()   { echo "ok:   $*"; }
bad()  { echo "FAIL: $*"; FAIL=1; }
head1() { echo; echo "== $*"; }
step_rc() { if [ "$2" = 0 ]; then ok "$1"; else bad "$1 (exit $2)"; fi; }
sql() { "$PGS" psql -d "${SQLDB:-$STAGE_DB}" -At -F $'\t' "$@"; }      # the stage database unless SQLDB names a scratch database
export VIN_STAGE=1 VIN_PLATFORM_ROLE=batch PYTHONDONTWRITEBYTECODE=1
EST_SETS=(--set WORKER_LEASE_S=20 --set WORKER_HEARTBEAT_S=5)
BATCH_SETS=(--set WORKER_LEASE_S=30 --set WORKER_HEARTBEAT_S=5 --set PLATFORM_TEST_KINDS=1)
MEMLOG=$OUT/memavail.log
cleanup() {
  "$H/workers.sh" stopall > /dev/null 2>&1; "$H/app.sh" stop > /dev/null 2>&1
  [ -n "${SAMPLER:-}" ] && kill "$SAMPLER" 2> /dev/null
  "$PGS" psql -d postgres -c "DROP DATABASE IF EXISTS p28_scratch WITH (FORCE)" -c "DROP DATABASE IF EXISTS p28_refit WITH (FORCE)" > /dev/null 2>&1
  "$H/refit-env.sh" drop > /dev/null 2>&1
  case "$(realpath -m "$P/data/scratch-p28")" in "$P/data/scratch-p28") rm -rf "$P/data/scratch-p28";; esac
  # the library's backtest appends to <data root>/checkpoints/progress.jsonl (its default log): the stage data root had no checkpoints directory (P1.3), this run's file goes
  [ -d "$P/data/checkpoints" ] && [ "$(ls -A "$P/data/checkpoints" | tr '\n' ' ')" = "progress.jsonl " ] && rm -rf "$P/data/checkpoints"
  return 0
}
trap cleanup EXIT
run_mode() { # MODE DB TIMEOUT [ENV...] -> log in $OUT/itest-MODE.log; prints ok/FAIL/RECORDED lines
  local mode=$1 db=$2 to=$3; shift 3
  timeout "$to" env "$@" "$H/itest.sh" "$mode" --db "$db" > "$OUT/itest-$mode.log" 2>&1; local rc=$?
  grep -E "^(ok|FAIL)|RECORDED|^   (started|stopped)|^[a-z]+: (ALL|[0-9]+ CHECK)" "$OUT/itest-$mode.log" | cut -c1-330 | sed 's/^/   /'
  [ "$rc" = 124 ] && echo "   (timed out after $to s)"
  grep -q "Traceback" "$OUT/itest-$mode.log" && { echo "   TRACEBACK:"; grep -A12 "Traceback" "$OUT/itest-$mode.log" | tail -14 | cut -c1-240 | sed 's/^/   /'; }
  step_rc "mode $mode" $rc
}

head1 "0. preconditions"
[ -d "$SRC/platform_models/worker" ] && [ -d "$SRC/platform_models/server/compute" ] || { echo "no release at $R (laptop: tools/ci/p28/sync.sh)"; exit 2; }
[ -x "$PY" ] || { echo "no venv at $P/venv-models"; exit 2; }
[ -d "$LAB/demandlab" ] || { echo "no staged library at $LAB (tools/ci/models.sh stage-lab)"; exit 2; }
for f in app.sh workers.sh itest.sh unit.sh scratch.sh refit-env.sh mismatch.sh; do [ -x "$H/$f" ] || { echo "helper $H/$f missing or not executable (laptop: tools/sync-stage.sh --tools ci/p28 ci/P2.8.sh)"; exit 2; }; done
"$PGS" status > /dev/null 2>&1 || { echo "the stage cluster is not running"; exit 2; }
pidfile_alive "$RUN/memguard.pid" || { echo "the memory guard is not running (tools/stage/up.sh)"; exit 2; }
"$STAGE_TOOLS_DIR/can-start.sh" || { echo "the start gate refused"; exit 2; }
port_bound "$P28_PORT" && { echo "port $P28_PORT is already bound by pid $(port_pids "$P28_PORT" | tr '\n' ' ') (set P28_PORT to a free loopback port)"; exit 2; }
echo "release: $(cat "$R/.release-info" 2>/dev/null)"
echo "python $("$PY" -V 2>&1), psycopg $("$PY" -c 'import psycopg; print(psycopg.__version__)'), FastAPI $("$PY" -c 'import fastapi; print(fastapi.__version__)'); API port $P28_PORT"
echo "MemAvailable $(mem_avail_mb) MB; cores $(nproc)"
bash "$P/tools/stage/live-untouched.sh" > "$OUT/live-untouched-before.log" 2>&1; step_rc "live-untouched before" $?
fingerprint() { sql -c "select 'pointer ' || coalesce(string_agg(name || '=' || snapshot_set_id, ',' order by name), '-') from models.pointer" \
                    -c "select 'sets ' || count(*) from models.snapshot_set" -c "select 'fits ' || count(*) from models.model_version" \
                    -c "select 'estimate_cache ' || count(*) from models.estimate_cache" \
                    -c "select 'my runs ' || count(*) from models.run where kind in ('estimate.worker', 'vinprice.warm', 'backtest.market', 'backtest.segment', 'registry.promote', 'registry.rollback') or kind like 'progress.%' or kind like 'test.%'" \
                    -c "select 'my jobs ' || count(*) from ops.job where kind in ('price.estimate', 'vinprice.warm', 'backtest.market', 'backtest.segment', 'registry.promote', 'registry.rollback') or kind like 'test.%'" 2>&1; }
fingerprint > "$OUT/db-before.txt" 2>&1; sed 's/^/   /' "$OUT/db-before.txt"
( while true; do echo "$(date +%s) $(mem_avail_mb)" >> "$MEMLOG"; sleep 5; done ) &
SAMPLER=$!
: > "$MEMLOG"

head1 "1. syntax and unit tests"
bad_sh=0; for f in "$H"/*.sh "$P/tools/ci/P2.8.sh"; do bash -n "$f" 2> "$OUT/bash-n.err" || { bad_sh=1; echo "   syntax error in $f: $(head -2 "$OUT/bash-n.err")"; }; done
step_rc "bash -n of the shell helpers" $bad_sh
( cd "$SRC" && "$PY" -m compileall -q platform_models/worker platform_models/server/compute tests/compute tests/worker ) > "$OUT/compileall.log" 2>&1; step_rc "python compiles (worker, server/compute, tests)" $?
"$H/unit.sh" > "$OUT/unit.log" 2>&1; rc=$?
grep -E "^Ran |^OK|^FAILED" "$OUT/unit.log" | sed 's/^/   /'
step_rc "unit tests (tests.compute, tests.worker)" $rc
[ $rc = 0 ] || grep -E "^(FAIL|ERROR):" -A14 "$OUT/unit.log" | head -80
( cd "$SRC" && env -i PATH=/usr/bin:/bin HOME="$HOME" LANG=C PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$LAB:$SRC" DEMAND_LAB_HOME="$LAB" VIN_CENTRAL_HOME="$P/run/no-vin-central" VINCENTRAL_ENV="$P/run/no-vin-central/absent.env" \
    VIN_ORACLE_URL=http://127.0.0.1:9 nice -n 10 taskset -c 8-39 "$PY" -m unittest discover -s tests/server -t . -p 'test_*.py' ) > "$OUT/unit-p26.log" 2>&1; rc=$?
tail -3 "$OUT/unit-p26.log" | sed 's/^/   /'
step_rc "P2.6's unit tests (tests.server) still pass beside the compute path" $rc

head1 "2. workers refuse a wrong configuration (exit 78; key names only)"
refuse() { # NAME ROLE WANT_TEXT -- ENV...
  local name=$1 role=$2 want=$3; shift 4
  local out rc
  out=$(cd "$SRC" && env -i PATH=/usr/bin:/bin HOME="$HOME" LANG=C PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$LAB:$SRC" DEMAND_LAB_HOME="$LAB" "$@" "$PY" -m platform_models.worker.runner "$role" --check 2>&1); rc=$?
  if [ "$rc" = 78 ] && echo "$out" | grep -q -- "$want" && ! echo "$out" | grep -q 'DUMMYVALUE'; then ok "$name (exit 78, names $want, no value echoed)"; else bad "$name: exit $rc, wanted 78 and '$want'"; echo "$out" | head -3 | sed 's/^/        /'; fi
}
DSNM="postgresql://u:DUMMYVALUE@127.0.0.1:5434/d"
refuse "no VIN_PLATFORM_ROLE" estimate VIN_PLATFORM_ROLE -- VIN_STAGE=1 DATABASE_URL_MODELS="$DSNM"
refuse "wrong role marker (batch for an estimate worker)" estimate VIN_PLATFORM_ROLE -- VIN_STAGE=1 VIN_PLATFORM_ROLE=batch DATABASE_URL_MODELS="$DSNM"
refuse "no DSN" estimate DATABASE_URL_MODELS -- VIN_STAGE=1 VIN_PLATFORM_ROLE=estimate
refuse "the other role's DSN present" estimate DATABASE_URL_BATCH -- VIN_STAGE=1 VIN_PLATFORM_ROLE=estimate DATABASE_URL_MODELS="$DSNM" DATABASE_URL_BATCH="$DSNM"
refuse "the batch worker holding the models DSN" batch DATABASE_URL_MODELS -- VIN_STAGE=1 VIN_PLATFORM_ROLE=batch DATABASE_URL_BATCH="$DSNM" DATABASE_URL_MODELS="$DSNM"
refuse "ASSERTION_PRIVATE_KEY in the environment" estimate ASSERTION_PRIVATE_KEY -- VIN_STAGE=1 VIN_PLATFORM_ROLE=estimate DATABASE_URL_MODELS="$DSNM" ASSERTION_PRIVATE_KEY=DUMMYVALUE
refuse "JWT_SECRET in the environment" gpu JWT_SECRET -- VIN_STAGE=1 VIN_PLATFORM_ROLE=gpu DATABASE_URL_BATCH="$DSNM" JWT_SECRET=DUMMYVALUE
refuse "a DSN that is not the stage cluster (port 5432)" estimate "stage cluster" -- VIN_STAGE=1 VIN_PLATFORM_ROLE=estimate DATABASE_URL_MODELS="postgresql://u:DUMMYVALUE@127.0.0.1:5432/d"
refuse "the live Oracle URL" estimate 8110 -- VIN_STAGE=1 VIN_PLATFORM_ROLE=estimate DATABASE_URL_MODELS="$DSNM" VIN_ORACLE_URL=http://127.0.0.1:8110
refuse "an unknown role" api "unknown worker role" -- VIN_STAGE=1 VIN_PLATFORM_ROLE=api DATABASE_URL_MODELS="$DSNM"
out=$(cd "$SRC" && env -i PATH=/usr/bin:/bin HOME="$HOME" LANG=C PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$LAB:$SRC" DEMAND_LAB_HOME="$LAB" VIN_CENTRAL_HOME="$P/run/no-vin-central" VINCENTRAL_ENV="$P/run/no-vin-central/absent.env" \
      VIN_STAGE=1 VIN_PLATFORM_ROLE=estimate DATABASE_URL_MODELS="$DSNM" "$PY" -m platform_models.worker.runner estimate --check 2>&1); rc=$?
echo "$out" | cut -c1-260 | sed 's/^/   /'
[ "$rc" = 0 ] && echo "$out" | grep -q '"check_ok"' && ! echo "$out" | grep -q DUMMYVALUE && ok "a good configuration passes --check (no database connection is made)" || bad "a good configuration failed --check (exit $rc)"
out=$(cd "$SRC" && env -i PATH=/usr/bin:/bin HOME="$HOME" LANG=C PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$LAB:$SRC" DEMAND_LAB_HOME="$LAB" VIN_CENTRAL_HOME="$P/run/no-vin-central" VINCENTRAL_ENV="$P/run/no-vin-central/absent.env" \
      VIN_STAGE=1 VIN_PLATFORM_ROLE=gpu DATABASE_URL_BATCH="$DSNM" "$PY" -m platform_models.worker.runner --queue gpu --check 2>&1); rc=$?
[ "$rc" = 0 ] && echo "$out" | grep -q '"capabilities":\["gpu"\]' && ok "the spelling of deploy/services.yaml works: runner --queue gpu (queue gpu, capability gpu)" || { bad "runner --queue gpu --check failed (exit $rc)"; echo "$out" | head -3 | cut -c1-200; }

head1 "3. the main stack on the scratch database"
DB=p28_scratch
"$H/scratch.sh" create $DB; step_rc "scratch database $DB created from the stage catalogue and registry rows" $?
ROOT_D=$P/data/scratch-p28; mkdir -p "$ROOT_D"
cp -a "$P/data/derived/2026-10-11T09-07Z" "$ROOT_D/d-bt" 2> /dev/null; step_rc "scratch copy of the serving derived directory for the backtest (never the serving one itself)" $?
"$H/app.sh" start --db $DB; rc=$?; step_rc "the API with the compute path started on 127.0.0.1:$P28_PORT (VIN_STAGE=1 VIN_PLATFORM_ROLE=api)" $rc
[ $rc = 0 ] || { echo "cannot continue"; exit 1; }
for i in $(seq 1 90); do curl -s -m 3 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$P28_PORT/readyz" | grep -q 200 && break; sleep 2; done
nonloop=$(ss -Hltn | awk '{print $4}' | grep -E ":$P28_PORT\$" | grep -vc '^127\.0\.0\.1:')
[ "$nonloop" = 0 ] && ok "the API listens on 127.0.0.1 only" || bad "the API listens beyond loopback"
grep -E '"event":"(compute_installed|store_ready|legacy_mounted)"' "$OUT/app.log" | tail -3 | cut -c1-300 | sed 's/^/   /'
echo "   RECORDED: API RSS after startup $(awk '/^VmRSS:/{printf "%d MB", $2/1024}' /proc/$(cat "$RUN/p28-api.pid")/status) (store built, no request served yet)"

run_mode warming $DB 180
for w in estimate-a estimate-b; do "$H/workers.sh" start estimate $w --db $DB "${EST_SETS[@]}" | tail -1; done
"$H/workers.sh" start batch batch-1 --db $DB "${BATCH_SETS[@]}" | tail -1
for i in $(seq 1 60); do [ "$(SQLDB=$DB sql -c "select count(*) from models.run where kind = 'estimate.worker' and status = 'running' and summary->>'fits_ready' = 'true'" 2> /dev/null | tail -1)" = 2 ] && break; sleep 2; done
"$H/workers.sh" status | sed 's/^/   /'
for p in estimate-a estimate-b batch-1; do
  pid=$(cat "$RUN/p28-$p.pid"); role=$(tr '\0' '\n' < /proc/$pid/environ | sed -n 's/^VIN_PLATFORM_ROLE=//p')
  [ -n "$role" ] && ok "$p carries VIN_PLATFORM_ROLE=$role (the watchdog and the memory guard recognise it)" || bad "$p has no VIN_PLATFORM_ROLE"
done
run_mode main $DB 900
echo "   RECORDED: RSS after the main run: API $(awk '/^VmRSS:/{printf "%d MB", $2/1024}' /proc/$(cat "$RUN/p28-api.pid")/status), estimate-a $(awk '/^VmRSS:/{printf "%d MB", $2/1024}' /proc/$(cat "$RUN/p28-estimate-a.pid")/status), estimate-b $(awk '/^VmRSS:/{printf "%d MB", $2/1024}' /proc/$(cat "$RUN/p28-estimate-b.pid")/status)"
run_mode restart $DB 300
run_mode kill $DB 400
run_mode load $DB 900
run_mode tailer $DB 300
run_mode jobs $DB 1800
grep -c '"level":"error"' "$OUT/app.log" | sed 's/^/   error-level lines in the API log: /'
errs=$(grep -c '"level":"error"' "$OUT/app.log")
[ "$errs" = 0 ] && ok "no error-level line in the API log (the unhandled-exception handler never ran)" || { bad "$errs error-level line(s) in the API log"; grep '"level":"error"' "$OUT/app.log" | head -3 | cut -c1-300; }
for f in "$OUT"/estimate-a.log "$OUT"/estimate-b.log "$OUT"/batch-1.log; do
  n=$(grep -c '"event":"handler_exception"\|"event":"worker_error"' "$f"); echo "   $(basename "$f"): handler_exception/worker_error lines $n"
done
minmem=$(awk 'NR==1||$2<m{m=$2} END{print m}' "$MEMLOG")
echo "   RECORDED: MemAvailable minimum during the main stack $minmem MB (the memory guard stops stage processes at 12288)"
[ "${minmem:-0}" -gt 12288 ] && ok "MemAvailable never fell to the memory guard's stop level" || bad "MemAvailable fell to $minmem MB"
grep -q '"state":"ok"' "$RUN/memguard.state" 2>/dev/null && ok "the memory guard is in state ok" || bad "memory guard state: $(cat "$RUN/memguard.state" 2>/dev/null)"
"$H/workers.sh" stopall | sed 's/^/   /'
"$H/app.sh" stop | sed 's/^/   /'
"$H/scratch.sh" drop $DB | sed 's/^/   /'

head1 "3b. Phase 2 review: a pointer on a set the library cannot serve (scratch database with the alias set): 503 models_unavailable, a rollback to such a set is refused"
bash "$H/mismatch.sh" > "$OUT/mismatch.log" 2>&1; rc=$?
tail -25 "$OUT/mismatch.log" | cut -c1-300 | sed 's/^/   /'
step_rc "mismatch (the pointer names a set the library cannot serve)" $rc

head1 "4. the REFIT scenario: fits missing because the library's source hash differs"
"$H/refit-env.sh" create; step_rc "scratch library and data root created (one comment line differs)" $?
DB=p28_refit
"$H/scratch.sh" create $DB; step_rc "scratch database $DB created" $?
run_mode refit $DB 3000 P28_LAB="$P/releases/p28lab/lab/backend" P28_DATA="$P/data/scratch-p28/refit-root"
"$H/workers.sh" stopall | sed 's/^/   /'
"$H/app.sh" stop | sed 's/^/   /'
"$H/scratch.sh" drop $DB | sed 's/^/   /'
"$H/refit-env.sh" drop | sed 's/^/   /'
rm -rf "$P/data/scratch-p28"

head1 "5. what the run left behind"
fingerprint > "$OUT/db-after.txt" 2>&1
if cmp -s "$OUT/db-before.txt" "$OUT/db-after.txt"; then ok "the stage database is unchanged where this package could write: pointer, sets, fits, estimate cache, its runs and jobs"; else bad "the stage database changed"; diff "$OUT/db-before.txt" "$OUT/db-after.txt" | sed 's/^/   /'; fi
BATCH_DSN=$(envget "$ENVDIR/stage-batch.env" DATABASE_URL_BATCH) || exit 2
( export DATABASE_URL_BATCH=$BATCH_DSN REGISTRY_REQUIRE_PORT=5434 PYTHONPATH="$SRC" DEMAND_LAB_HOME="$LAB"; cd "$SRC" && nice -n 10 taskset -c 8-39 "$PY" -m platform_models.registry --root "$P/data" verify ) > "$OUT/registry-verify.log" 2>&1; rc=$?
BATCH_DSN=""
tail -3 "$OUT/registry-verify.log" | cut -c1-200 | sed 's/^/   /'
step_rc "registry verify: every registered directory and fit still hashes as registered (no test wrote into the stage data root's registered trees)" $rc
bash "$P/tools/stage/live-untouched.sh" > "$OUT/live-untouched-after.log" 2>&1; step_rc "live-untouched after" $?
tail -2 "$OUT/live-untouched-after.log" | sed 's/^/   /'
left=$(ps -eo pid,args | grep -E "[p]latform_models\.(worker|server\.compute)" | wc -l)
[ "$left" = 0 ] && ok "no stage worker or compute API is left running" || { bad "$left stage process(es) left"; ps -eo pid,args | grep -E "[p]latform_models\.(worker|server\.compute)" | cut -c1-160; }
port_bound "$P28_PORT" && bad "port $P28_PORT is still bound" || ok "port $P28_PORT is free"
[ -e "$P/data/scratch-p28" ] && bad "scratch data left under the stage data root" || ok "no scratch data left under the stage data root"
kill "$SAMPLER" 2> /dev/null; SAMPLER=""
{ grep -h "RECORDED" "$OUT"/itest-*.log 2>/dev/null; } > "$OUT/recorded-figures.txt"
echo "   recorded figures: $OUT/recorded-figures.txt ($(wc -l < "$OUT/recorded-figures.txt") lines)"

echo
echo "elapsed $(( $(date +%s) - T0 )) s"
if [ "$FAIL" = 0 ]; then echo "P2.8: ALL GREEN"; else echo "P2.8: FAILED"; fi
exit $FAIL

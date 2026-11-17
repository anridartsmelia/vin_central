#!/usr/bin/env bash
# tools/ci/P2.6.sh - verification of P2.6 "Python app core on :8199" (plan section 9). RUNS ON THE GPU HOST ONLY, through tools/ci-host.sh P2.6
# (log and exit file in ~/platform/logs/ci; about 8 minutes: use --detach). Stage only: the live trees, ports, databases and the live data root are only READ.
#
# The code under test is the release synced by tools/sync-stage.sh --label p26 --what platform (override: P26_LABEL); the helpers are
# ~/platform/tools/ci/p26/*.sh (tools/sync-stage.sh --tools ci/p26 ci/P2.6.sh). The library is the staged lab copy of P1.4. The stage app runs ONLY
# while this script tests it: behind the start gate and the memory guard, nice 10, VIN_STAGE=1 VIN_PLATFORM_ROLE=api, loopback only.
#
#   0  preconditions; live-untouched before; registry and job-table fingerprints of the stage database before
#   1  the staged lab copy's hashed modules equal the live mirror's sha256 (plan precondition) and the startup assert holds
#   2  unit tests (verifier, guard, error envelope, limits, hot-swap shim, policy equals contract, mount unchanged, legacy page rewrite)
#   3  the process refuses to start on a wrong configuration (exit 78, key names only)
#   4  the stage app on the real stage database:
#        early      /readyz false until the store is loaded; 503 for a signed request meanwhile; 401 for an unsigned one
#        main       identity over HTTP, baseline parity of every Demand Lab route through the signed-assertion path, headers, cards and ETag,
#                   error envelopes, ops, legacy pages, class limits, logs, no fit written; RSS and torch recorded
#        pages      the rewritten ops pages in headless chromium: every fetch 200 through a gateway stand-in, framing policy, no console error
#   5  the stage app on a scratch database of the stage cluster: the pointer flips under a 50 req/s probe, and the run actions enqueue
#   6  the stage database is unchanged (registry rows, pointer, job table), every registered tree still hashes as registered (registry verify),
#      live-untouched after, no stage process left running
# No credential is printed: DSNs and the assertion key are read from the mode-600 env files into variables of subshells; the helpers pass them by environment.
SCRIPT=ci-p26
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
LABEL=${P26_LABEL:-p26}
R=$P/releases/$LABEL/platform
SRC=$R/apps/models
LAB=${P26_LAB:-$P/releases/${P14_LABEL:-p14}/lab/backend}
PY=$P/venv-models/bin/python
H=$P/tools/ci/p26
PGS=$P/tools/stage/pg-stage.sh
OUT=$LOGS/p26
SCR=p26_scratch
W=$P/scratch/p26
FAIL=0
T0=$(date +%s)
mkdir -p "$OUT" "$W" "$P/run/no-vin-central"
ok()   { echo "ok:   $*"; }
bad()  { echo "FAIL: $*"; FAIL=1; }
head1() { echo; echo "== $*"; }
step_rc() { if [ "$2" = 0 ]; then ok "$1"; else bad "$1 (exit $2)"; fi; }
sql() { "$PGS" psql -d "$STAGE_DB" -At -F $'\t' "$@"; }
export VIN_STAGE=1 VIN_PLATFORM_ROLE=batch PYTHONDONTWRITEBYTECODE=1
cleanup() { "$H/app.sh" stop > /dev/null 2>&1; "$PGS" psql -d postgres -c "DROP DATABASE IF EXISTS $SCR WITH (FORCE)" > /dev/null 2>&1; }
trap cleanup EXIT

head1 "0. preconditions"
[ -d "$SRC/platform_models/server" ] || { echo "no release at $R (laptop: tools/sync-stage.sh --label $LABEL --what platform)"; exit 2; }
[ -x "$PY" ] || { echo "no venv at $P/venv-models"; exit 2; }
[ -d "$LAB/demandlab" ] || { echo "no staged library at $LAB (tools/ci/models.sh stage-lab)"; exit 2; }
[ -x "$H/app.sh" ] && [ -x "$H/itest.sh" ] && [ -x "$H/unit.sh" ] && [ -x "$H/pages.sh" ] || { echo "helpers missing or not executable in $H (laptop: tools/sync-stage.sh --tools ci/p26 ci/P2.6.sh)"; exit 2; }
"$PGS" status > /dev/null 2>&1 || { echo "the stage cluster is not running"; exit 2; }
pidfile_alive "$RUN/memguard.pid" || { echo "the memory guard is not running (tools/stage/up.sh)"; exit 2; }
"$STAGE_TOOLS_DIR/can-start.sh" || { echo "the start gate refused"; exit 2; }
port_bound "$STAGE_PY_PORT" && { echo "port $STAGE_PY_PORT is already bound by pid $(port_pids "$STAGE_PY_PORT" | tr '\n' ' ')"; exit 2; }
echo "release: $(cat "$R/.release-info" 2>/dev/null)"
echo "python $("$PY" -V 2>&1), fastapi $("$PY" -c 'import fastapi; print(fastapi.__version__)'), starlette $("$PY" -c 'import starlette; print(starlette.__version__)'), PyJWT $("$PY" -c 'import jwt; print(jwt.__version__)'), cryptography $("$PY" -c 'import cryptography; print(cryptography.__version__)')"
echo "MemAvailable $(mem_avail_mb) MB"
bash "$P/tools/stage/live-untouched.sh" > "$OUT/live-untouched-before.log" 2>&1; step_rc "live-untouched before" $?
fingerprint() { sql -c "select 'pointer ' || coalesce(string_agg(name || '=' || snapshot_set_id || '@' || updated_at, ',' order by name), '-') from models.pointer" \
                    -c "select 'sets ' || count(*) || ' ' || coalesce(string_agg(id || ':' || status, ',' order by id), '-') from models.snapshot_set" \
                    -c "select 'snapshots ' || count(*) from models.snapshot" -c "select 'fits ' || count(*) from models.model_version" \
                    -c "select 'ops.job ' || (select count(*) from ops.job) || ' events ' || (select count(*) from ops.job_event)" \
                    -c "select 'run ' || (select count(*) from models.run) || ' run_event ' || (select count(*) from models.run_event)" 2>&1; }
fingerprint > "$OUT/db-before.txt" 2>&1; cat "$OUT/db-before.txt" | sed 's/^/   /'

head1 "1. the staged lab copy equals the live mirror (the 13 hashed modules), and the startup assert holds"
( export P14_LABEL=${P14_LABEL:-p14} MODELS_SRC=$SRC; bash "$P/tools/ci/models.sh" hashes ) > "$OUT/hashes.log" 2>&1; rc=$?
tail -6 "$OUT/hashes.log" | cut -c1-200 | sed 's/^/   /'
step_rc "fit-key module hashes: staged == live mirror (tools/ci/models.sh hashes)" $rc
( cd "$SRC" && env -i PATH=/usr/bin:/bin HOME="$HOME" PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$LAB:$SRC" VIN_CENTRAL_HOME="$P/run/no-vin-central" VINCENTRAL_ENV="$P/run/no-vin-central/absent.env" "$PY" -m platform_models.startup_assert ) 2>&1 | sed 's/^/   /'
step_rc "startup assert on the staged layout" "${PIPESTATUS[0]}"

head1 "2. unit tests"
"$H/unit.sh" > "$OUT/unit.log" 2>&1; rc=$?
grep -E "^Ran |^OK|^FAILED" "$OUT/unit.log" | sed 's/^/   /'
step_rc "unit tests (tests.server.*)" $rc
[ $rc = 0 ] || grep -E "^(FAIL|ERROR):" -A12 "$OUT/unit.log" | head -80

head1 "3. the process refuses to start on a wrong configuration (exit 78; key names only)"
refuse() { # NAME WANT_TEXT -- ENV... ; the dummy values are not secrets
  local name=$1 want=$2; shift 3
  local out rc
  out=$(cd "$SRC" && env -i PATH=/usr/bin:/bin HOME="$HOME" LANG=C PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$LAB:$SRC" DEMAND_LAB_HOME="$LAB" VIN_STAGE=1 VIN_PLATFORM_ROLE=api \
        VIN_CENTRAL_HOME="$P/run/no-vin-central" VINCENTRAL_ENV="$P/run/no-vin-central/absent.env" "$@" "$PY" -c 'import platform_models.server.app as a; a.create_app()' 2>&1); rc=$?
  if [ "$rc" = 78 ] && echo "$out" | grep -q -- "$want" && ! echo "$out" | grep -q 'DUMMYVALUE'; then ok "$name (exit 78, names $want, no value echoed)"; else bad "$name: exit $rc, wanted 78 and '$want'"; echo "$out" | head -4 | sed 's/^/        /'; fi
}
GOODK=$(envget "$ENVDIR/stage-models.env" PYTHON_TRUSTED_KEYS)
refuse "no PYTHON_TRUSTED_KEYS" PYTHON_TRUSTED_KEYS -- DATABASE_URL_MODELS=postgresql://u:DUMMYVALUE@127.0.0.1:5434/d
refuse "no DATABASE_URL_MODELS" DATABASE_URL_MODELS -- PYTHON_TRUSTED_KEYS="$GOODK"
refuse "ASSERTION_PRIVATE_KEY in the environment" ASSERTION_PRIVATE_KEY -- PYTHON_TRUSTED_KEYS="$GOODK" DATABASE_URL_MODELS=postgresql://u:x@127.0.0.1:5434/d ASSERTION_PRIVATE_KEY=DUMMYVALUE
refuse "JWT_SECRET in the environment" JWT_SECRET -- PYTHON_TRUSTED_KEYS="$GOODK" DATABASE_URL_MODELS=postgresql://u:x@127.0.0.1:5434/d JWT_SECRET=DUMMYVALUE
refuse "VIN_ORACLE_URL naming the live Oracle" 8110 -- PYTHON_TRUSTED_KEYS="$GOODK" DATABASE_URL_MODELS=postgresql://u:x@127.0.0.1:5434/d VIN_ORACLE_URL=http://127.0.0.1:8110
refuse "HOST beyond loopback on stage" loopback -- PYTHON_TRUSTED_KEYS="$GOODK" DATABASE_URL_MODELS=postgresql://u:x@127.0.0.1:5434/d HOST=0.0.0.0
refuse "a trusted-key entry that is not a public key" PYTHON_TRUSTED_KEYS -- PYTHON_TRUSTED_KEYS="vin-nest-202610:$(printf 'not a key' | base64)" DATABASE_URL_MODELS=postgresql://u:x@127.0.0.1:5434/d
GOODK=""

head1 "4. the stage app on the real stage database"
RUNLOG=$OUT/app.main.log
export P26_APP_LOG=$RUNLOG
: > "$RUNLOG"
( "$H/itest.sh" early --timeout 180 > "$OUT/itest-early.log" 2>&1; echo $? > "$OUT/itest-early.rc" ) &
EARLY=$!
"$H/app.sh" start; rc=$?; step_rc "app started on 127.0.0.1:$STAGE_PY_PORT (VIN_STAGE=1 VIN_PLATFORM_ROLE=api)" $rc
[ $rc = 0 ] || { echo "cannot continue"; wait $EARLY 2>/dev/null; exit 1; }
wait $EARLY
cat "$OUT/itest-early.log" | grep -v '^$' | sed 's/^/   /'
step_rc "early: /readyz is false before the store is loaded" "$(cat "$OUT/itest-early.rc")"
ss -Hltn | awk '{print $4}' | grep -E ":($STAGE_PY_PORT)\$" | sed 's/^/   listening: /'
nonloop=$(ss -Hltn | awk '{print $4}' | grep -E ":$STAGE_PY_PORT\$" | grep -vc '^127\.0\.0\.1:')
[ "$nonloop" = 0 ] && ok "the app listens on 127.0.0.1 only" || bad "the app listens beyond loopback"
grep -E '"event":"(store_ready|legacy_mounted|starting)"' "$RUNLOG" | cut -c1-330 | sed 's/^/   /'
"$H/itest.sh" main --log "$RUNLOG" > "$OUT/itest-main.log" 2>&1; rc=$?
grep -E "^(ok|FAIL)|RECORDED|note:|skip|routes in the policy|main:" "$OUT/itest-main.log" | cut -c1-330 | sed 's/^/   /'
step_rc "main: identity, parity, headers, cards, errors, ops, legacy pages, limits, logs" $rc
"$H/pages.sh" > "$OUT/pages.log" 2>&1; rc=$?
grep -E "^(ok|FAIL)|note:|ops_pages:" "$OUT/pages.log" | cut -c1-300 | sed 's/^/   /'
step_rc "pages: the rewritten ops pages in headless chromium, every fetch 200 through the gateway stand-in" $rc
echo "   screenshots: $OUT/shots (copy with scp for a human look)"
pid=$(cat "$RUN/p26-api.pid" 2>/dev/null)
echo "   RECORDED: final RSS of the app $(awk '/^VmRSS:/{printf "%d MB", $2/1024}' /proc/$pid/status 2>/dev/null); MemAvailable $(mem_avail_mb) MB; memguard $(cut -c1-150 "$RUN/memguard.state" 2>/dev/null)"
grep -q '"state":"ok"' "$RUN/memguard.state" 2>/dev/null && ok "the memory guard stayed in state ok" || bad "the memory guard is not in state ok: $(cat "$RUN/memguard.state" 2>/dev/null)"
errs=$(grep -c '"level":"error"' "$RUNLOG"); [ "$errs" = 0 ] && ok "no error-level line in the app log (the unhandled-exception handler never ran)" || bad "$errs error-level line(s) in the app log"
grep -E '"level":"error"' "$RUNLOG" | head -3 | cut -c1-300
"$H/app.sh" stop; step_rc "app stopped, port free" $?

head1 "5. the stage app on a scratch database: pointer flip under a 50 req/s probe, and the run actions"
SPW=$(envget "$ENVDIR/stage-pg.env" STAGE_PG_SUPERUSER_PASSWORD) || exit 2
"$PGS" psql -d postgres -c "DROP DATABASE IF EXISTS $SCR WITH (FORCE)" -c "CREATE DATABASE $SCR OWNER vin_core" > /dev/null; step_rc "scratch database $SCR created on the stage cluster" $?
( export PGPASSWORD=$SPW; pg_dump -h "$PG_SOCK" -p "$PG_PORT" -U postgres -d "$STAGE_DB" -s -n ops -n models -T ops.v_jobs -T ops.v_jobs_api ) > "$W/schema.sql" 2> "$OUT/schema-dump.log"; step_rc "schemas ops and models (catalogue only) dumped" $?
( export PGPASSWORD=$SPW; pg_dump -h "$PG_SOCK" -p "$PG_PORT" -U postgres -d "$STAGE_DB" -a -t models.snapshot -t models.snapshot_set -t models.pointer -t models.model_version -t ops.queue_grant ) > "$W/data.sql" 2>> "$OUT/schema-dump.log"; step_rc "registry rows and queue grants dumped" $?
SPW=""
"$PGS" psql -d "$SCR" -v ON_ERROR_STOP=1 -f "$W/schema.sql" > "$OUT/schema-load.log" 2>&1; step_rc "schema loaded into $SCR" $?
"$PGS" psql -d "$SCR" -v ON_ERROR_STOP=1 -f "$W/data.sql" > "$OUT/data-load.log" 2>&1; rc=$?; step_rc "registry rows loaded into $SCR" $rc
[ $rc = 0 ] || tail -5 "$OUT/data-load.log"
"$PGS" psql -d "$SCR" -v ON_ERROR_STOP=1 > "$OUT/alias.log" 2>&1 <<'SQL'
SELECT setval(pg_get_serial_sequence('models.snapshot', 'id'), (SELECT max(id) FROM models.snapshot));
SELECT setval(pg_get_serial_sequence('models.snapshot_set', 'id'), (SELECT max(id) FROM models.snapshot_set));
-- a second set that names the SAME directories under another set id: stage has one real derived snapshot, so the flip proves the mechanism
-- (a new store is built and swapped, answers move to the new set id), not a difference in data
INSERT INTO models.snapshot (kind, label, rel_path, sha256, n_files, bytes, row_signature, manifest, data_date, status, created_at)
  SELECT s.kind, 'p26-alias-' || s.label, s.rel_path, s.sha256, s.n_files, s.bytes, s.row_signature, s.manifest, s.data_date, s.status, s.created_at
    FROM models.snapshot s WHERE s.id = (SELECT derived_id FROM models.snapshot_set WHERE id = (SELECT snapshot_set_id FROM models.pointer WHERE name = 'serving'));
INSERT INTO models.snapshot_set (warehouse_id, central_id, derived_id, reference_hash, status, note)
  SELECT warehouse_id, central_id, (SELECT id FROM models.snapshot WHERE label LIKE 'p26-alias-%'), reference_hash, 'candidate', 'p26 scratch: same directories, another set id'
    FROM models.snapshot_set WHERE id = (SELECT snapshot_set_id FROM models.pointer WHERE name = 'serving');
SELECT 'scratch sets: ' || string_agg(id || ':' || status, ', ' ORDER BY id) FROM models.snapshot_set;
SQL
step_rc "the alias set added to the scratch database" $?
tail -2 "$OUT/alias.log" | sed 's/^/   /'
RUNLOG2=$OUT/app.hotswap.log
export P26_APP_LOG=$RUNLOG2
: > "$RUNLOG2"
"$H/app.sh" start --db "$SCR"; rc=$?; step_rc "app started on the scratch database" $rc
if [ $rc = 0 ]; then
  for i in $(seq 1 60); do curl -s -m 3 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$STAGE_PY_PORT/readyz" | grep -q 200 && break; sleep 1; done
  "$H/itest.sh" hotswap --log "$RUNLOG2" --scratch-db "$SCR" > "$OUT/itest-hotswap.log" 2>&1; rc=$?
  grep -E "^(ok|FAIL)|RECORDED|serving set|scratch ops|hotswap:" "$OUT/itest-hotswap.log" | cut -c1-330 | sed 's/^/   /'
  step_rc "hotswap: the flip under a 50 req/s probe, and the enqueue routes" $rc
  grep -E '"event":"(swap_building|swap_done|swap_failed|swap_refused)"' "$RUNLOG2" | cut -c1-260 | sed 's/^/   /'
  "$PGS" psql -d "$SCR" -At -c "select 'scratch ops.job: ' || id || ' ' || kind || ' ' || queue || ' ' || status || ' ' || coalesce(dedupe_key,'-') from ops.job order by id" | sed 's/^/   /'
  "$H/app.sh" stop; step_rc "app stopped, port free" $?
fi
"$PGS" psql -d postgres -c "DROP DATABASE IF EXISTS $SCR WITH (FORCE)" > /dev/null; step_rc "scratch database dropped" $?

head1 "6. what the run left behind"
fingerprint > "$OUT/db-after.txt" 2>&1
if cmp -s "$OUT/db-before.txt" "$OUT/db-after.txt"; then ok "the stage database is unchanged: pointer, sets, snapshots, fits and job table equal what they were"; else bad "the stage database changed"; diff "$OUT/db-before.txt" "$OUT/db-after.txt" | sed 's/^/   /'; fi
BATCH_DSN=$(envget "$ENVDIR/stage-batch.env" DATABASE_URL_BATCH) || exit 2
( export DATABASE_URL_BATCH=$BATCH_DSN REGISTRY_REQUIRE_PORT=5434 PYTHONPATH="$SRC" DEMAND_LAB_HOME="$LAB"; cd "$SRC" && nice -n 10 taskset -c 8-39 "$PY" -m platform_models.registry --root "$P/data" verify ) > "$OUT/registry-verify.log" 2>&1; rc=$?
BATCH_DSN=""
tail -3 "$OUT/registry-verify.log" | cut -c1-200 | sed 's/^/   /'
step_rc "registry verify: every registered directory and fit still hashes as registered (the app wrote nothing into them)" $rc
bash "$P/tools/stage/live-untouched.sh" > "$OUT/live-untouched-after.log" 2>&1; step_rc "live-untouched after" $?
tail -2 "$OUT/live-untouched-after.log" | sed 's/^/   /'
port_bound "$STAGE_PY_PORT" && bad "port $STAGE_PY_PORT is still bound" || ok "port $STAGE_PY_PORT is free: no stage app is left running"
# the recorded figures
{ grep -h "RECORDED" "$OUT/itest-main.log" "$OUT/itest-hotswap.log" 2>/dev/null; } > "$OUT/recorded-figures.txt"
echo "   recorded figures: $OUT/recorded-figures.txt ($(wc -l < "$OUT/recorded-figures.txt") lines)"

echo
echo "elapsed $(( $(date +%s) - T0 )) s"
if [ "$FAIL" = 0 ]; then echo "P2.6: ALL GREEN"; else echo "P2.6: FAILED"; fi
exit $FAIL

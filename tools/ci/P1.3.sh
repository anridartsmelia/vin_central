#!/usr/bin/env bash
# tools/ci/P1.3.sh - verification of P1.3 "Registry adoption and pointer" (plan section 9). RUNS ON THE GPU HOST ONLY, through
# tools/ci-host.sh P1.3 (log and exit file in ~/platform/logs/ci). Everything touches the STAGE data root ~/platform/data and the
# STAGE database (127.0.0.1:5434); the live trees and the live data root are only READ (tree hashes, one GET of /api/meta).
#
# The code under test is the release synced by tools/sync-stage.sh --label p13 --what platform (override: P13_LABEL). It never
# repoints ~/platform/current-stage. The venv is ~/platform/venv-models and the library is the staged lab copy of P1.4.
#
#   0  preconditions (release, venv, staged library, stage cluster, memory)
#   1  pure tests: tree hash, scan, CURRENT.json, the golden judgement (altered numbers fail)
#   2  scan of the stage data root; every tree hash re-derived with find|sha256sum (a second implementation)
#   3  database tests on a scratch database of the stage cluster, as the real roles vin_batch and vin_models
#   4  adopt on vin_central_stage twice (the second changes nothing); verify; hashes re-derived from the database rows
#   5  the registered serving set equals what the live API serves (derived, central, reference), read-only
#   6  promote on stage: the gates incl. the golden measurement on the staged library; pointer, CURRENT.json, hot-swap NOTIFY
#   7  altered golden numbers fail the gate: re-judging the recorded measurement, and an end-to-end refusal on the scratch database
#   8  rollback with no previous set is refused; verify again; no registered tree changed; live-untouched
# No credential is printed: DSNs are read from the mode-600 env files into variables and reach python only through the environment
# of a subshell (never on a command line).
SCRIPT=ci-p13
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
LABEL=${P13_LABEL:-p13}
R=${P13_RELEASE:-$P/releases/$LABEL/platform}
SRC=$R/apps/models
PY=$P/venv-models/bin/python
LAB=${P13_LAB:-$P/releases/${P14_LABEL:-p14}/lab/backend}
PGS=$P/tools/stage/pg-stage.sh
PGENV=$ENVDIR/stage-pg.env
DATA=$P/data
SCR=p13_scratch
W=$P/scratch/p13
OUT=$LOGS/p13
FAIL=0
T0=$(date +%s)
mkdir -p "$W" "$OUT"
ok()   { echo "ok:   $*"; }
bad()  { echo "FAIL: $*"; FAIL=1; }
head1() { echo; echo "== $*"; }
step_rc() { if [ "$2" = 0 ]; then ok "$1"; else bad "$1 (exit $2)"; fi; }
export VIN_STAGE=1 VIN_PLATFORM_ROLE=batch PYTHONDONTWRITEBYTECODE=1
job() { if command -v taskset >/dev/null 2>&1 && [ "$(nproc --all)" -ge 40 ]; then nice -n 10 taskset -c 8-39 "$@"; else nice -n 10 "$@"; fi; }

head1 "0. preconditions"
[ -d "$SRC/platform_models/registry" ] || { echo "no release at $R (laptop: tools/sync-stage.sh --label $LABEL --what platform)"; exit 2; }
[ -x "$PY" ] || { echo "no venv at $P/venv-models (tools/ci/models.sh build-env)"; exit 2; }
[ -d "$LAB/demandlab" ] || { echo "no staged library at $LAB (tools/ci/models.sh stage-lab)"; exit 2; }
"$PGS" status > /dev/null 2>&1 || { echo "the stage cluster is not running"; exit 2; }
[ "$(realpath "$LAB/data")" = "$(realpath "$DATA")" ] || { echo "the staged library's data link does not resolve to the stage data root"; exit 2; }
av=$(mem_avail_mb); echo "MemAvailable ${av} MB"
[ "$av" -ge 14000 ] || { echo "not enough free memory (the golden measurement loads the library, about 8 GB; memguard stops stage jobs below 12 GB)"; exit 2; }
echo "release: $(cat "$R/.release-info" 2>/dev/null)"
echo "python $("$PY" -V 2>&1), psycopg $("$PY" -c 'import psycopg; print(psycopg.__version__)'), pyarrow $("$PY" -c 'import pyarrow; print(pyarrow.__version__)'), duckdb $("$PY" -c 'import duckdb; print(duckdb.__version__)')"
BATCH_DSN=$(envget "$ENVDIR/stage-batch.env" DATABASE_URL_BATCH) || exit 2
MODELS_DSN=$(envget "$ENVDIR/stage-models.env" DATABASE_URL_MODELS) || exit 2
CORE_DSN=$(envget "$ENVDIR/stage-api.env" DATABASE_URL) || exit 2    # the schema owner: only the tests' scratch-database cleanup uses it (vin_batch cannot write the pointer)
[ -n "$BATCH_DSN" ] && [ -n "$MODELS_DSN" ] && [ -n "$CORE_DSN" ] || { echo "a DSN is missing from the stage env files"; exit 2; }
bash "$P/tools/stage/live-untouched.sh" > "$OUT/live-untouched-before.log" 2>&1; step_rc "live-untouched before" $?

# python entry points. The DSNs live only in the environment of the subshell.
reg() { ( export DATABASE_URL_BATCH=$BATCH_DSN REGISTRY_REQUIRE_PORT=5434 PYTHONPATH="$SRC" DEMAND_LAB_HOME="$LAB"; cd "$SRC" && job "$PY" -m platform_models.registry --root "$DATA" "$@" ); }
regdb() { ( export DATABASE_URL_BATCH=$BATCH_DSN REGISTRY_REQUIRE_PORT=5434 PYTHONPATH="$SRC" DEMAND_LAB_HOME="$LAB"; cd "$SRC" && job "$PY" -m platform_models.registry --root "$DATA" --dbname "$SCR" "$@" ); }
sql() { "$PGS" psql -d "$STAGE_DB" -At -F $'\t' "$@"; }

head1 "1. pure tests"
( cd "$SRC" && export PYTHONPATH="$SRC" && job "$PY" -m unittest platform_models.registry.tests.test_pure -v ) > "$OUT/test_pure.log" 2>&1; rc=$?
tail -4 "$OUT/test_pure.log"
step_rc "pure tests (tree hash, scan, CURRENT.json, golden judgement)" $rc
[ $rc = 0 ] || grep -vE ' \.\.\. ok$' "$OUT/test_pure.log" | head -60

head1 "2. scan of the stage data root, and every tree hash re-derived with find | sha256sum"
reg scan; step_rc "scan" $?
reg scan --tsv > "$W/scan.tsv"
shell_tree() { # kind dir -> tree sha256 by the shell recipe of platform_models/registry/tree.py
  local kind=$1 d=$2 extra=()
  case "$kind" in central) extra=(-o -path ./results);; results) extra=(-o -path ./models);; esac
  ( cd "$d" && find . -mindepth 1 \( -name '.*' -o -name '*.tmp' -o -name '*.partial' -o -name __pycache__ "${extra[@]}" \) -prune -o -type f -printf '%P\n' \
      | LC_ALL=C sort | xargs -d '\n' sha256sum | sha256sum | cut -d' ' -f1 )
}
nbad=0; nchk=0
while IFS=$'\t' read -r kind label rel sha nfiles nbytes st; do
  [ "$kind" = checkpoints ] && continue
  got=$(shell_tree "$kind" "$DATA/$rel"); nchk=$((nchk+1))
  if [ "$got" != "$sha" ]; then echo "  DIFFERENT $kind $label: python $sha shell $got"; nbad=$((nbad+1)); fi
done < "$W/scan.tsv"
[ "$nbad" = 0 ] && ok "all $nchk tree hashes equal the shell recipe (find | sort | sha256sum | sha256sum)" || bad "$nbad tree hash(es) differ from the shell recipe"
nfit=$(find "$DATA/vincentral" -path '*/results/models/*' -name '*.pkl' | wc -l); echo "fit pickles on disk: $nfit"

head1 "3. database tests on a scratch database (schemas ops and models copied from the stage catalogue), as vin_batch and vin_models"
SPW=$(envget "$PGENV" STAGE_PG_SUPERUSER_PASSWORD) || exit 2
"$PGS" psql -d postgres -c "DROP DATABASE IF EXISTS $SCR WITH (FORCE)" -c "CREATE DATABASE $SCR OWNER vin_core" > /dev/null; step_rc "scratch database $SCR created" $?
( export PGPASSWORD=$SPW; pg_dump -h "$PG_SOCK" -p "$PG_PORT" -U postgres -d "$STAGE_DB" -s -n ops -n models -T ops.v_jobs -T ops.v_jobs_api ) > "$W/schema.sql" 2> "$OUT/schema-dump.log"; step_rc "pg_dump -s of schemas ops and models (catalogue only, no data)" $?
"$PGS" psql -d "$SCR" -v ON_ERROR_STOP=1 -f "$W/schema.sql" > "$OUT/schema-load.log" 2>&1; rc=$?
step_rc "schema loaded into $SCR" $rc; [ $rc = 0 ] || tail -10 "$OUT/schema-load.log"
SPW=""
( cd "$SRC" && export PYTHONPATH="$SRC" DATABASE_URL_BATCH=$BATCH_DSN DATABASE_URL_MODELS=$MODELS_DSN DATABASE_URL_CORE=$CORE_DSN P13_SCRATCH_DB=$SCR REGISTRY_REQUIRE_PORT=5434 && job "$PY" -m unittest platform_models.registry.tests.test_db -v ) > "$OUT/test_db.log" 2>&1; rc=$?
tail -4 "$OUT/test_db.log"
step_rc "database tests (adopt, drift, gates, pointer flip and flip-back, NOTIFY, concurrency, roles)" $rc
[ $rc = 0 ] || grep -vE ' \.\.\. ok$' "$OUT/test_db.log" | head -80
grep -c ' \.\.\. ok$' "$OUT/test_db.log" | sed 's/^/   tests ok: /'
grep -c ' \.\.\. skipped' "$OUT/test_db.log" | sed 's/^/   tests skipped: /'

head1 "4. adopt on vin_central_stage"
# This script never empties the stage registry and never touches its identity sequences (review finding: ids already stored by
# other packages, in job payloads or cache keys, must not be reused for different rows). The first set of an empty stage gets
# whatever number the sequence has reached; every later step reads the id from the database.
n=$(sql -c "select (select count(*) from models.snapshot)+(select count(*) from models.snapshot_set)+(select count(*) from models.model_version)+(select count(*) from models.pointer)+(select count(*) from models.run)")
echo "registry on the stage database before adopt: $n rows ($( [ "$n" = 0 ] && echo empty || echo populated: this run only re-adopts, re-verifies and re-measures))"
reg adopt --lab-backend "$LAB" -v --json "$OUT/adopt-1.json" > "$OUT/adopt-1.log" 2>&1; rc=$?
tail -22 "$OUT/adopt-1.log"; step_rc "adopt, first run" $rc
reg adopt --lab-backend "$LAB" --json "$OUT/adopt-2.json" > "$OUT/adopt-2.log" 2>&1; rc=$?
cat "$OUT/adopt-2.log" | sed 's/^/   /'; step_rc "adopt, second run" $rc
jq -e '([.snapshot_actions[].action] | unique) == ["unchanged"] and .serving_candidate.created == false and .fits.inserted == 0 and .fits.updated == 0' "$OUT/adopt-2.json" > /dev/null \
  && ok "second adopt changed nothing (every directory unchanged, set already registered, no fit inserted or updated)" || bad "second adopt was not a no-op"
reg verify; step_rc "verify: every registered hash recomputed from the files" $?
echo "-- the registry rows against a second implementation"
nbad=0
while IFS=$'\t' read -r kind label rel sha; do
  [ "$kind" = checkpoints ] && continue
  got=$(shell_tree "$kind" "$DATA/$rel"); [ "$got" = "$sha" ] || { echo "  DIFFERENT $kind $label"; nbad=$((nbad+1)); }
done < <(sql -c "select kind, label, rel_path, sha256 from models.snapshot order by kind, label")
[ "$nbad" = 0 ] && ok "database sha256 of every directory equals the shell recipe" || bad "$nbad registered directory hash(es) differ from the shell recipe"
nbad=0; nfit=0
while IFS=$'\t' read -r rel sha; do
  nfit=$((nfit+1)); got=$(sha256sum "$DATA/$rel" | cut -d' ' -f1); [ "$got" = "$sha" ] || { echo "  DIFFERENT fit $rel"; nbad=$((nbad+1)); }
done < <(sql -c "select rel_path, sha256 from models.model_version order by rel_path")
[ "$nbad" = 0 ] && [ "$nfit" -gt 0 ] && ok "sha256 of all $nfit registered fits equals sha256sum of the file" || bad "fit hashes: $nbad differ out of $nfit"
sql -c "select 'registry: ' || (select count(*) from models.snapshot) || ' snapshots, ' || (select count(*) from models.snapshot_set) || ' set(s), ' || (select count(*) from models.model_version) || ' fits, ' || (select count(*) from models.model_version where is_champion) || ' champion(s)'"
sql -c "select '  champion ' || target || '/' || approach || ' ' || fit_key || ' validated=' || coalesce(metrics->>'validated','?') from models.model_version where is_champion order by target"
sql -c "select '  set ' || id || ' ' || status || ': warehouse ' || (select label from models.snapshot where id=warehouse_id) || ' derived ' || (select label from models.snapshot where id=derived_id) || ' central ' || (select label from models.snapshot where id=central_id) || ' reference ' || left(reference_hash,16) from models.snapshot_set order by id"
# the set this run re-measures: the one that is serving (a populated stage must never be moved to another set by CI); on an empty stage the newest candidate
SETID=$(sql -c "select coalesce((select snapshot_set_id from models.pointer where name = 'serving'), (select id from models.snapshot_set order by id desc limit 1))")
echo "serving candidate: snapshot_set #$SETID"

head1 "5. the registered set equals what the live API serves (read-only: one GET of two metadata routes, and tree hashes of live files)"
live_snap=$(curl -s -m 15 http://127.0.0.1:8099/api/meta | jq -r '.snapshot // empty')
live_in=$(curl -s -m 15 http://127.0.0.1:8099/api/vinprice/meta | jq -r '(.inputs.derived // "") + " " + (.inputs.central // "")')
reg_d=$(sql -c "select (select label from models.snapshot where id=derived_id) from models.snapshot_set where id=$SETID")
reg_c=$(sql -c "select (select label from models.snapshot where id=central_id) from models.snapshot_set where id=$SETID")
reg_w=$(sql -c "select (select label from models.snapshot where id=warehouse_id) from models.snapshot_set where id=$SETID")
echo "live API serves derived '$live_snap' (vinprice inputs: $live_in); registry set #$SETID: derived '$reg_d', central '$reg_c'"
[ -n "$live_snap" ] && [ "$live_snap" = "$reg_d" ] && [ "$live_in" = "$reg_d $reg_c" ] && ok "set #$SETID names the derived and central snapshots the live API serves" || bad "set #$SETID differs from what the live API serves"
LIVE=$LIVE_DATA_ROOT
nbad=0
while IFS=$'\t' read -r kind label rel sha; do
  case "$kind" in warehouse|derived|central|results|reference) :;; *) continue;; esac
  [ -d "$LIVE/$rel" ] || { echo "  live has no $rel"; continue; }
  got=$(reg tree "$LIVE/$rel" --kind "$kind" | tail -1 | cut -d' ' -f1)
  if [ "$got" = "$sha" ]; then echo "  same as live: $kind $label"; else echo "  DIFFERENT from live: $kind $label (stage $sha, live $got)"; nbad=$((nbad+1)); fi
done < <(sql -c "select kind, label, rel_path, sha256 from models.snapshot order by kind, label")
[ "$nbad" = 0 ] && ok "every registered directory of the stage copy has the tree hash of the live directory" || { echo "   files that differ between the stage copy and the live tree:"; for k in derived/2026-10-11T09-07Z vincentral/2026-10-19T00-56Z; do diff -rq --exclude='.*' --exclude='*.tmp' "$DATA/$k" "$LIVE/$k" 2>&1 | head -8 | sed 's/^/     /'; done; bad "$nbad registered directory hash(es) differ from the live ones (the live tree moved after the copy, or the copy is not a copy)"; }
nbad=0; nfit=0
while IFS=$'\t' read -r rel sha; do
  nfit=$((nfit+1)); [ -f "$LIVE/$rel" ] && [ "$(sha256sum "$LIVE/$rel" | cut -d' ' -f1)" = "$sha" ] || nbad=$((nbad+1))
done < <(sql -c "select rel_path, sha256 from models.model_version order by rel_path")
[ "$nbad" = 0 ] && ok "all $nfit registered fits are byte-identical to the live fits" || bad "$nbad of $nfit registered fits differ from (or are missing in) the live data root"

head1 "6. promote on the stage database (the gates; the golden measurement runs the staged library in a child process)"
"$P/tools/stage/can-start.sh" || { bad "the memory guard or the watchdog allow-list refuses heavy work now"; exit 1; }
rm -f "$W/actuals.json"
t=$(date +%s)
reg promote "$SETID" --lab-backend "$LAB" --max-derived-age-days "${P13_MAX_DERIVED_AGE_DAYS:-3650}" --note "P1.3 CI: the live serving set adopted on stage (the freshness limit is an operating rule, tested with fixed dates in test_db; this run checks the mechanism on whatever data is there)" --keep-actuals "$W/actuals.json" --json "$OUT/promote-1.json" > "$OUT/promote-1.log" 2>&1; rc=$?
sed 's/^/   /' "$OUT/promote-1.log" | tail -25
step_rc "promote set #$SETID ($(( $(date +%s) - t )) s)" $rc
[ $rc = 0 ] || { echo "-- golden detail:"; jq -r '.report.gates.golden.result.checks[]? | select(.ok==false) | "  FAIL \(.name) actual \(.actual) expected \(.expected)"' "$OUT/promote-1.json" 2>/dev/null | head -20; }
jq -r '.gates | to_entries[] | "   gate \(.key): ok=\(.value.ok) \(.value.seconds)s"' "$OUT/promote-1.json" 2>/dev/null
jq -r '.gates.golden.result | "   golden: \(.n_checks) checks, hard failed \(.hard_failed|length), snapshot assertions \(.snapshot_assertions.total) (hard failed \(.snapshot_assertions.hard_failed), drift \(.snapshot_assertions.drift)); library serves derived \(.library.derived) central \(.library.central); fits loaded \(.fits_loaded|length), written \(.fits_written|length)"' "$OUT/promote-1.json" 2>/dev/null
jq -r '.gates.fits_registered | "   champion fits loaded by the library: \(.champion_fits_loaded|join(", ")); other registered fits loaded: \(.non_champion_fits_loaded|length); unregistered: \(.unregistered|length); champion flag mismatches: \(.champion_mismatch|length)"' "$OUT/promote-1.json" 2>/dev/null
jq -r '.gates.golden.result.checks[] | select(.name|startswith("engine.") or startswith("lab.") or startswith("champion.") or startswith("policy.") or startswith("estimate.")) | "   \(if .ok then "ok  " else "FAIL" end) \(.name) = \(.actual) (expected \(.expected))"' "$OUT/promote-1.json" 2>/dev/null
jq -r '.gates.golden.result.checks[] | select((.ok|not) and .kind!="hard") | "   drift (information, not blocking): \(.name) actual \(.actual) expected \(.expected)"' "$OUT/promote-1.json" 2>/dev/null
echo "-- the pointer, the sets, CURRENT.json"
reg status; step_rc "status: pointer consistent with CURRENT.json" $?
sql -c "select name, snapshot_set_id from models.pointer order by name" | sed 's/^/   pointer: /'
[ "$(sql -c "select snapshot_set_id from models.pointer where name='serving'")" = "$SETID" ] && ok "pointer 'serving' = set #$SETID" || bad "pointer 'serving' is not set #$SETID"
[ "$(sql -c "select status from models.snapshot_set where id=$SETID")" = serving ] && ok "set #$SETID has status serving" || bad "set #$SETID is not 'serving'"
jq -r '"   CURRENT.json: set \(.snapshot_set_id), derived \(.derived.label), central \(.central.label), warehouse \(.warehouse.label), reference \(.reference_hash[0:16]), promoted \(.promoted_at)"' "$DATA/CURRENT.json"
[ "$(jq -r .derived.sha256 "$DATA/CURRENT.json")" = "$(sql -c "select sha256 from models.snapshot where kind='derived' and label='$reg_d'")" ] && ok "CURRENT.json carries the registered tree hash of the derived directory" || bad "CURRENT.json derived hash differs from the registry"
sql -c "select '   assertions stored on the set: gates ' || (select string_agg(k, ', ') from jsonb_object_keys(assertions->'promote'->'gates') k) from models.snapshot_set where id=$SETID"
sql -c "select '   fits marked verified (loaded by the library and golden-clean): ' || count(*) from models.model_version where status='verified'"
reg verify; step_rc "verify after the golden measurement (the library wrote nothing into a registered tree)" $?
echo "-- the Python API's database role (vin_models) reads the pointer and the set"
( export DATABASE_URL_MODELS=$MODELS_DSN REGISTRY_REQUIRE_PORT=5434 PYTHONPATH="$SRC"; cd "$SRC" && "$PY" -m platform_models.registry --root "$DATA" --dsn-env DATABASE_URL_MODELS status ) > "$OUT/status-models.log" 2>&1; rc=$?
sed 's/^/   /' "$OUT/status-models.log" | head -8
grep -q "serving = set $SETID" "$OUT/status-models.log" && step_rc "vin_models reads the serving pointer" $rc || bad "vin_models cannot read the pointer"

head1 "7. altered golden numbers fail the gate"
if [ -s "$W/actuals.json" ]; then
  GD=$(jq -r .golden_dir "$W/actuals.json"); LD=$(jq -r .library.derived "$W/actuals.json"); LC=$(jq -r .library.central "$W/actuals.json")
  gold() { ( cd "$SRC" && PYTHONPATH="$SRC" "$PY" -m platform_models.registry.golden --derived "$LD" --central "$LC" --warehouse "$reg_w" --actuals-in "$W/actuals.json" "$@" ); }
  gold > "$OUT/golden-same.log" 2>&1; step_rc "re-judging the recorded measurement against the committed numbers passes" $?
  SPEC=$SRC/platform_models/registry/golden_spec.json
  expect_fail() { # name -> runs gold with remaining args; must exit 1
    local n=$1; shift
    gold "$@" > "$OUT/golden-neg.log" 2>&1; local rc=$?
    if [ $rc = 1 ]; then ok "altered: $n -> the gate FAILS ($(grep -o 'hard failed: .*' "$OUT/golden-neg.log" | head -1))"; else bad "altered: $n -> exit $rc (wanted 1)"; tail -5 "$OUT/golden-neg.log"; fi
  }
  jq '.engine_golden_camry.s3_rounded_dollars = 6438' "$SPEC" > "$W/spec-s3.json";       expect_fail "Camry s3 6,437 -> 6,438" --spec "$W/spec-s3.json"
  jq '.lab_price.expected = 6763' "$SPEC" > "$W/spec-price.json";                          expect_fail "Lab price Camry 6,762 -> 6,763" --spec "$W/spec-price.json"
  jq '.champions.new = "hedonic_ols"' "$SPEC" > "$W/spec-champ.json";                      expect_fail "new champion blend_hedonic_gbm -> hedonic_ols" --spec "$W/spec-champ.json"
  jq '.policy_pick = "mixture"' "$SPEC" > "$W/spec-policy.json";                           expect_fail "policy pick mixture_equal -> mixture" --spec "$W/spec-policy.json"
  rm -rf "$W/golden-alt"; mkdir -p "$W/golden-alt"; cp -a "$GD"/. "$W/golden-alt/"
  n=$(jq -r '[.checks[] | select(.kind=="hard" and .compare=="exact")][0].name' "$W/golden-alt/snapshot_assertions.json")
  jq --arg n "$n" '.checks |= map(if .name == $n then .expected += 1 else . end)' "$GD/snapshot_assertions.json" > "$W/golden-alt/snapshot_assertions.json"
  expect_fail "snapshot assertion '$n' (hard) expected +1" --golden-dir "$W/golden-alt"
  cp -a "$GD/snapshot_assertions.json" "$W/golden-alt/snapshot_assertions.json"
  jq '.golden_camry[0].expected += 100' "$GD/price_assertions.json" > "$W/golden-alt/price_assertions.json"
  expect_fail "engine golden Camry number '$(jq -r '.golden_camry[0].name' "$GD/price_assertions.json")' +100" --golden-dir "$W/golden-alt"
  echo "-- end to end: a scratch database that adopts the real data root; promote with an altered number must be refused and move nothing"
  "$PGS" psql -d "$SCR" -c "delete from models.pointer" -c "delete from models.model_version" -c "delete from models.snapshot_set" -c "delete from models.snapshot" > /dev/null
  regdb adopt --lab-backend "$LAB" > "$OUT/adopt-scratch.log" 2>&1; step_rc "adopt the stage data root into $SCR (emptied first)" $?
  tail -3 "$OUT/adopt-scratch.log" | sed 's/^/   /'
  sid2=$("$PGS" psql -d "$SCR" -At -c "select max(id) from models.snapshot_set")
  t=$(date +%s)
  regdb promote "$sid2" --lab-backend "$LAB" --golden-spec "$W/spec-s3.json" --no-mirror --json "$OUT/promote-neg.json" > "$OUT/promote-neg.log" 2>&1; rc=$?
  tail -3 "$OUT/promote-neg.log" | sed 's/^/   /'
  [ $rc = 1 ] && ok "promote with the altered spec was refused (exit 1, $(( $(date +%s) - t )) s)" || bad "promote with the altered spec exited $rc (wanted 1)"
  [ "$("$PGS" psql -d "$SCR" -At -c "select count(*) from models.pointer")" = 0 ] && ok "the pointer on $SCR is still empty" || bad "the refused promotion moved the pointer"
  [ "$("$PGS" psql -d "$SCR" -At -c "select status from models.snapshot_set where id=$sid2")" = candidate ] && ok "the refused set is still a candidate" || bad "the refused set changed status"
  jq -r '.gate + ": " + (.reasons|join("; "))' "$OUT/promote-neg.json" 2>/dev/null | sed 's/^/   refusal: /'
  echo "-- pointer flip and flip-back on the REAL adopted data (scratch database; real integrity, freshness and rowcount gates; golden stubbed; no CURRENT.json)"
  ( cd "$SRC" && export PYTHONPATH="$SRC" DATABASE_URL_BATCH=$BATCH_DSN REGISTRY_REQUIRE_PORT=5434 && job "$PY" -m platform_models.registry.tests.flip_real --root "$DATA" --dbname "$SCR" ) > "$OUT/flip-real.log" 2>&1; rc=$?
  sed 's/^/   /' "$OUT/flip-real.log"
  step_rc "flip and flip-back on real data" $rc
else bad "no recorded measurement ($W/actuals.json): step 6 did not complete"; fi
"$PGS" psql -d postgres -At -c "DROP DATABASE IF EXISTS $SCR WITH (FORCE)" > /dev/null; step_rc "scratch database dropped" $?

head1 "8. rollback without a previous set, verify, live untouched"
if [ "$(sql -c "select count(*) from models.pointer where name = 'previous'")" = 0 ]; then
  reg rollback > "$OUT/rollback-none.log" 2>&1; rc=$?
  cat "$OUT/rollback-none.log" | sed 's/^/   /'
  [ $rc = 2 ] && grep -q previous "$OUT/rollback-none.log" && ok "rollback with no previous set is refused (exit 2)" || bad "rollback with no previous set: exit $rc"
  [ "$(sql -c "select snapshot_set_id from models.pointer where name='serving'")" = "$SETID" ] && ok "pointer unchanged by the refused rollback" || bad "pointer changed"
else
  echo "   the stage pointer has a previous set: the 'rollback is refused' check would MOVE it, so it is skipped here (it runs in test_db on the scratch database)"
fi
reg verify; step_rc "verify (directories and fits) at the end" $?
bash "$P/tools/stage/live-untouched.sh" > "$OUT/live-untouched-after.log" 2>&1; rc=$?
tail -3 "$OUT/live-untouched-after.log"; step_rc "live-untouched after" $rc
ss -Htln 2>/dev/null | awk '{print $4}' | grep -E ':(3101|3102|8199|3201|8299)$' | sed 's/^/   stage listener: /' ; echo "   (no stage service is started by this package)"
echo "elapsed $(( $(date +%s) - T0 )) s"

echo
if [ "$FAIL" = 0 ]; then echo "P1.3: ALL GREEN"; exit 0; else echo "P1.3: FAILED"; exit 1; fi

#!/usr/bin/env bash
# tools/ci/P1.2.sh - verification of P1.2 "Core-data contract migrations" (plan section 9). RUNS ON THE GPU HOST ONLY, through tools/ci-host.sh P1.2.
#
# Touches the STAGE cluster (127.0.0.1:5434: vin_central_stage, plus the throwaway databases p12_scratch and p12_runner on that same
# cluster) and files under ~/platform; nothing live. The code under test is the release synced by  tools/sync-stage.sh --label p12
# (override: P12_LABEL). It does not repoint ~/platform/current-stage.
#
#   0  preconditions (release, stage cluster, P1.1 contract present, memory)
#   1  build context (apps/backend only): npm ci, nest build; the SQL files reach dist byte for byte; additive lint of every file
#   2  the three trust lists of the code: TypeScript (from the built dist), Python (parsed with ast, never imported)
#   3  stage: backup (only while the public contract is absent), manifest of the legacy tables and indexes BEFORE
#   4  apply on vin_central_stage twice as vin_core (the second changes nothing), status, db/expected.json, fingerprint, the SQL files
#      re-executed directly (the files are idempotent on their own, not only through the ledger), legacy tables identical AFTER, the
#      only new objects on the four core tables are the four indexes
#   5  scratch database restored from the P0.1 dump: apply from zero, again (no-op), synthetic-data tests, the ROLLBACK script, re-apply
#   6  acceptance tests (tools/ci/p12/public.db.test.js) on stage and scratch: trust lists, picks == vehicles row on every VIN, EXPLAIN,
#      time functions, open lots, grants, dictionary
#   7  data-quality numbers: tools/ci/p12/quality.sql against the facts block of docs/data-quality-report.md
#   8  regression of P1.1 on the changed database: unit tests, ops.db (role isolation, job functions, 20 claimers), and, on a second
#      scratch database, runner.db and module tests (they apply EVERY shipped file from zero, the public ones included)
#   9  live untouched
# No credential is printed: passwords are read from the mode-600 env file into variables and reach psql/node only through the process
# environment of the child.
SCRIPT=ci-p12
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
LABEL=${P12_LABEL:-p12}
R=${P12_RELEASE:-$P/releases/$LABEL/platform}
CTX=$P/scratch/p12-ctx
PGS=$P/tools/stage/pg-stage.sh
PGENV=$ENVDIR/stage-pg.env
BOOT=$R/deploy/db/bootstrap
T=$R/tools/ci/p12
FAIL=0
T0=$(date +%s)
ok()   { echo "ok:   $*"; }
bad()  { echo "FAIL: $*"; FAIL=1; }
head1() { echo; echo "== $*"; }
step_rc() { if [ "$2" = 0 ]; then ok "$1"; else bad "$1 (exit $2)"; fi; }

export VIN_STAGE=1 VIN_PLATFORM_ROLE=batch
job() { if command -v taskset >/dev/null 2>&1 && [ "$(nproc --all)" -ge 40 ]; then nice -n 10 taskset -c 8-39 "$@"; else nice -n 10 "$@"; fi; }
export PATH=$HOME/envs/apps/bin:$PATH

head1 "0. preconditions"
[ -d "$R/apps/backend/src/platform-db/sql/public" ] || { echo "no release at $R (laptop: tools/sync-stage.sh --label $LABEL)"; exit 2; }
for f in "$T/public.db.test.js" "$T/quality.sql" "$T/fingerprint.sql" "$T/legacy-indexes.sql" "$T/rollback-public.sql" "$T/extract_trust.py" "$R/docs/data-dictionary.md" "$R/docs/data-quality-report.md"; do
  [ -f "$f" ] || { echo "missing $f"; exit 2; }
done
"$PGS" status > /dev/null 2>&1 || { echo "the stage cluster is not running"; exit 2; }
av=$(mem_avail_mb); echo "MemAvailable ${av} MB"
[ "$av" -ge 14000 ] || { echo "not enough free memory (memguard stops stage jobs below 12 GB)"; exit 2; }
echo "release: $(cat "$R/.release-info" 2>/dev/null)"
echo "node $(node -v), $("$PGS" psql -At -d postgres -c 'select version()' | cut -c1-40)"
c=$("$PGS" psql -At -d "$STAGE_DB" -c "select string_agg(name || '=' || version, ' ' order by name) from ops.contract" 2>/dev/null)
echo "ops.contract before: $c"
[ "$("$PGS" psql -At -d "$STAGE_DB" -c "select count(*) from ops.contract where name in ('ops','models') and version >= 1" 2>/dev/null)" = 2 ] \
  && ok "P1.1 contracts ops and models are present (version >= 1; the Phase 1 review fixes raise both to 2)" || { echo "P1.1 is not applied on the stage database"; exit 2; }
[ -x "$P/venv-models/bin/python" ] || { echo "no ~/platform/venv-models (P1.4)"; exit 2; }
core_pw=$(envget "$PGENV" STAGE_PG_VIN_CORE_PASSWORD) || { echo "cannot read the vin_core stage password"; exit 2; }
[ -n "$core_pw" ] || { echo "the vin_core stage password is empty"; exit 2; }
pgcore() { # psql as vin_core against a database of the stage cluster; the password only in the child's environment
  local db=$1; shift
  PGHOST=127.0.0.1 PGPORT=$PG_PORT PGUSER=vin_core PGDATABASE=$db PGPASSWORD=$core_pw psql -X -q -At -v ON_ERROR_STOP=1 "$@"
}
mig() { # mig DB args... : the platform CLI as vin_core
  local db=$1; shift
  ( cd "$CTX" && export PGHOST=127.0.0.1 PGPORT=$PG_PORT PGUSER=vin_core PGDATABASE=$db PGPASSWORD=$core_pw && job node dist/platform-db/cli.js "$@" )
}
manifest() { # manifest DB OUT : public.* lines of the table manifest (rows and content hash of every LEGACY table; the new public.source_trust is left out)
  "$PGS" psql -d "$1" -At -F $'\t' -c "SET TimeZone='UTC'" -c "SET DateStyle='ISO, MDY'" -f "$P/tools/backup/manifest.sql" 2>/dev/null | grep -E '^public\.' | grep -vE '^public\.source_trust	' | sort > "$2"
}
MB=$(mktemp "$P/scratch/p12-manifest-before.XXXXXX"); MA=$(mktemp "$P/scratch/p12-manifest-after.XXXXXX")
IB=$(mktemp "$P/scratch/p12-idx-before.XXXXXX");      IA=$(mktemp "$P/scratch/p12-idx-after.XXXXXX")
FA=$(mktemp "$P/scratch/p12-fp-a.XXXXXX");            FB=$(mktemp "$P/scratch/p12-fp-b.XXXXXX")
TJ=$P/scratch/p12-trust-src.json
trap 'rm -f "$MB" "$MA" "$IB" "$IA" "$FA" "$FB"; core_pw=""' EXIT

head1 "1. build context (what the backend Dockerfile copies: package*.json, tsconfig*.json, nest-cli.json, src)"
mkdir -p "$CTX"
rsync -a --delete --prune-empty-dirs \
  --include='/package.json' --include='/package-lock.json' --include='/tsconfig.json' --include='/tsconfig.build.json' --include='/nest-cli.json' \
  --include='/src/***' --exclude='*' "$R/apps/backend/" "$CTX/" || bad "rsync of the build context"
LOCKSHA=$(sha256sum "$CTX/package-lock.json" "$CTX/package.json" | sha256sum | cut -c1-16)
if [ -d "$CTX/node_modules" ] && [ "$(cat "$CTX/.deps.stamp" 2>/dev/null)" = "$LOCKSHA" ]; then
  ok "node_modules current (lock+package.json $LOCKSHA), npm ci skipped"
else
  rm -rf "$CTX/node_modules"
  t=$(date +%s); ( cd "$CTX" && job npm ci --no-audit --no-fund --loglevel=error ) > "$LOGS/p12-npm-ci.log" 2>&1; rc=$?
  step_rc "npm ci in the build context ($(( $(date +%s) - t )) s)" $rc
  [ $rc = 0 ] || { tail -15 "$LOGS/p12-npm-ci.log"; exit 1; }
  echo "$LOCKSHA" > "$CTX/.deps.stamp"
fi
t=$(date +%s); ( cd "$CTX" && job npm run build ) > "$LOGS/p12-build.log" 2>&1; rc=$?
step_rc "nest build ($(( $(date +%s) - t )) s)" $rc
[ $rc = 0 ] || { tail -30 "$LOGS/p12-build.log"; exit 1; }
SRC_SQL=$R/apps/backend/src/platform-db/sql; DIST_SQL=$CTX/dist/platform-db/sql
ns=$(cd "$SRC_SQL" && find . -name '*.sql' | wc -l); nd=$(cd "$DIST_SQL" 2>/dev/null && find . -name '*.sql' | wc -l)
np=$(cd "$SRC_SQL/public" && ls -1 *.sql | wc -l)
if [ "$ns" -gt 0 ] && [ "$ns" = "$nd" ] && diff -r "$SRC_SQL" "$DIST_SQL" > /dev/null; then ok "all $ns SQL files ($np of them public/) are under dist/platform-db/sql, byte for byte"; else bad "SQL files in dist differ from src (src $ns, dist $nd)"; fi
[ "$np" = 5 ] && ok "public/ holds the five files 0001-0005" || bad "public/ holds $np files, expected 5"
[ -f "$CTX/dist/provenance/attribute-priority.js" ] && ok "dist/provenance/attribute-priority.js built (the TypeScript trust lists)" || bad "attribute-priority.js missing from dist"
( cd "$CTX" && node dist/platform-db/cli.js lint ); step_rc "additive lint of every shipped migration (no DROP, RENAME, type change, foreign key, unique, constraint on public)" $?

head1 "2. the three trust lists of the code"
"$P/venv-models/bin/python" "$T/extract_trust.py" "$P/releases/p14/oracle/backend/vinoracle/resolve.py" "$P/releases/p14/lab/backend/demandlab/vinprice/estimate.py" "$TJ"; step_rc "Oracle and Lab trust lists parsed from the staged copies (ast, nothing imported)" $?
cmp -s "$P/releases/p14/oracle/backend/vinoracle/resolve.py" "$HOME/vin-oracle/backend/vinoracle/resolve.py" && ok "the staged Oracle resolve.py equals the live mirror (read only)" || echo "note: the staged Oracle resolve.py differs from the live mirror"
cmp -s "$P/releases/p14/lab/backend/demandlab/vinprice/estimate.py" "$HOME/vin-demand-lab/backend/demandlab/vinprice/estimate.py" && ok "the staged Lab estimate.py equals the live mirror (read only)" || echo "note: the staged Lab estimate.py differs from the live mirror"

head1 "3. stage: backup (only while the public contract is absent), legacy manifest and indexes before"
have=$(pgcore "$STAGE_DB" -c "select count(*) from ops.schema_migrations where \"schema\" = 'public' and kind <> 'baseline'")
echo "public ledger rows before: $have"
if [ "$have" = 0 ]; then
  TS=$(date -u +%Y%m%dT%H%M%SZ); DUMP=$P/rollback/P1.2.stage-pre.$TS.dump
  spw=$(envget "$PGENV" STAGE_PG_SUPERUSER_PASSWORD)
  ( umask 077; PGPASSWORD=$spw pg_dump -Fc -h "$PG_SOCK" -p "$PG_PORT" -U postgres -d "$STAGE_DB" -f "$DUMP" ); rc=$?
  spw=""
  if [ $rc = 0 ]; then ok "backup $DUMP ($(stat -c %s "$DUMP") bytes, mode $(stat -c %a "$DUMP"), $(pg_restore -l "$DUMP" | grep -c .) catalog lines)"; else bad "pg_dump of the stage database"; fi
else
  echo "the public migrations are already applied: no new backup (the first run took the pre-change one)"
fi
manifest "$STAGE_DB" "$MB"; echo "legacy manifest before: $(wc -l < "$MB") tables, $(awk -F'\t' '{s+=$2} END {print s+0}' "$MB") rows"
pgcore "$STAGE_DB" -f "$T/legacy-indexes.sql" > "$IB"; echo "indexes and constraints on the four core tables before: $(wc -l < "$IB")"
if ! pgcore "$STAGE_DB" -c "select to_regclass('public.ix_vehicles_upper_vin') is not null" | grep -q t; then
  echo "-- the Oracle's own lookups BEFORE the indexes exist (for the record)"
  v=$(pgcore "$STAGE_DB" -c "select vin from vehicles order by md5(vin) limit 1")
  pgcore "$STAGE_DB" -c "explain (analyze, costs off, timing off, summary on) select vin, year from vehicles where upper(vin) = upper('$v')" | sed 's/^/   /'
  pgcore "$STAGE_DB" -c "explain (analyze, costs off, timing off, summary on) select name, value from vehicle_attributes where upper(vin) = upper('$v') order by name, source" | sed 's/^/   /'
fi

head1 "4. apply on vin_central_stage as vin_core"
echo "-- run 1"; mig "$STAGE_DB" apply > "$LOGS/p12-apply-1.log" 2>&1; rc=$?; sed 's/^/   /' "$LOGS/p12-apply-1.log"; step_rc "apply, first run" $rc
echo "-- run 2 (must change nothing)"; mig "$STAGE_DB" apply > "$LOGS/p12-apply-2.log" 2>&1; rc=$?; sed 's/^/   /' "$LOGS/p12-apply-2.log"; step_rc "apply, second run" $rc
grep -q 'apply: applied=0 ' "$LOGS/p12-apply-2.log" && ok "second apply applied 0 files" || bad "second apply was not a no-op"
echo "-- status"; mig "$STAGE_DB" status | tail -3 | sed 's/^/   /'; step_rc "status: no drift" ${PIPESTATUS[0]}
echo "-- ledger and contract"
pgcore "$STAGE_DB" -F ' | ' -c "select \"schema\", kind, count(*) from ops.schema_migrations group by 1,2 order by 1,2" | sed 's/^/   /'
pgcore "$STAGE_DB" -F ' | ' -c "select name, version from ops.contract order by name" | sed 's/^/   contract /'
echo "-- information_schema and catalog against db/expected.json (ops, models strict; public a superset)"
mig "$STAGE_DB" expected; step_rc "expected.json still matches" $?
echo "-- fingerprint of the public objects, then every public file executed AGAIN directly (not through the ledger)"
pgcore "$STAGE_DB" -f "$T/fingerprint.sql" > "$FA"; sed 's/^/   /' "$FA"
nfp=$(wc -l < "$FA"); [ "$nfp" -ge 12 ] && ok "fingerprint holds $nfp objects" || bad "fingerprint holds only $nfp lines"
for f in "$SRC_SQL"/public/0*.sql; do
  PGHOST=127.0.0.1 PGPORT=$PG_PORT PGUSER=vin_core PGDATABASE=$STAGE_DB PGPASSWORD=$core_pw psql -X -q -v ON_ERROR_STOP=1 -f "$f" > "$LOGS/p12-rerun.log" 2>&1; rc=$?
  step_rc "re-executed $(basename "$f") directly" $rc
  [ $rc = 0 ] || tail -5 "$LOGS/p12-rerun.log"
done
pgcore "$STAGE_DB" -f "$T/fingerprint.sql" > "$FB"
if diff "$FA" "$FB" > /dev/null; then ok "fingerprint identical after re-executing every file: re-running changes nothing"; else bad "re-running changed an object:"; diff "$FA" "$FB" | head; fi
mig "$STAGE_DB" apply 2>&1 | grep -q 'applied=0 ' && ok "apply once more: 0 files" || bad "third apply applied something"
manifest "$STAGE_DB" "$MA"
if diff "$MB" "$MA" > /dev/null; then ok "public manifest (rows and content hashes of all $(wc -l < "$MA") legacy tables) identical before and after P1.2"; else bad "a legacy table changed:"; diff "$MB" "$MA" | head; fi
pgcore "$STAGE_DB" -f "$T/legacy-indexes.sql" > "$IA"
LC_ALL=C sort -o "$IB" "$IB"; LC_ALL=C sort -o "$IA" "$IA"
added=$(LC_ALL=C comm -13 "$IB" "$IA" | tr '\n' ';'); removed=$(LC_ALL=C comm -23 "$IB" "$IA" | tr '\n' ';')
echo "indexes and constraints added on the four core tables: ${added:-none}"
echo "removed: ${removed:-none}"
[ -z "$removed" ] && ok "nothing was removed from the core tables" || bad "something was removed: $removed"
want='index copart_lots ix_copart_lots_upper_vin;index iaai_lots ix_iaai_lots_upper_vin;index vehicle_attributes ix_vehicle_attributes_upper_vin;index vehicles ix_vehicles_upper_vin;'
if [ "$added" = "$want" ] || [ -z "$added" ]; then ok "the only additions to the core tables are the four upper(vin) indexes (or they were added by an earlier run)"; else bad "unexpected additions to the core tables: $added"; fi
pgcore "$STAGE_DB" -F ' | ' -c "select count(*) filter (where not indisvalid) as invalid, count(*) as total from pg_index where indexrelid::regclass::text like 'ix\\_%\\_upper\\_vin'" | sed 's/^/   invalid | total (upper_vin indexes): /'

head1 "5. scratch database from the P0.1 dump: from zero, again, synthetic data, the rollback script, re-apply"
DUMPDIR=$BACKUPS/pg/daily
SID=$(ls -1 "$DUMPDIR" | sed -n 's/^vin_central-\([0-9]\{8\}T[0-9]\{6\}Z\)\.sha256$/\1/p' | sort | tail -1)
if [ -z "$SID" ] || ! ( cd "$DUMPDIR" && sha256sum -c --quiet "vin_central-$SID.sha256" ); then bad "no verified dump set to build the scratch databases from"; SCR=0; else
  SCR=1; echo "scratch source: dump set $SID (sha256 verified)"
  mkscratch() { # name
    "$PGS" psql -d postgres -At -c "DROP DATABASE IF EXISTS $1 WITH (FORCE)" > /dev/null
    "$PGS" psql -d postgres -At -c "CREATE DATABASE $1 OWNER vin" > /dev/null || return 1
    local spw; spw=$(envget "$PGENV" STAGE_PG_SUPERUSER_PASSWORD)
    ( export PGPASSWORD=$spw; job pg_restore --exit-on-error -j 2 -h "$PG_SOCK" -p "$PG_PORT" -U postgres -d "$1" "$DUMPDIR/vin_central-$SID.dump" ) > "$LOGS/p12-restore-$1.log" 2>&1 || return 1
    "$PGS" psql -d "$1" -v ON_ERROR_STOP=1 -f "$BOOT/schemas.sql" > /dev/null 2>&1
  }
  mkscratch p12_scratch; step_rc "pg_restore + schemas.sql into p12_scratch" $?
  manifest p12_scratch "$MA.sa"
  mig p12_scratch apply > "$LOGS/p12-scratch-apply-1.log" 2>&1; rc=$?; tail -2 "$LOGS/p12-scratch-apply-1.log" | sed 's/^/   /'; step_rc "from zero: every shipped file applies (ops, models, public)" $rc
  NSQL=$(find "$R/apps/backend/src/platform-db/sql" -name '*.sql' | wc -l)
  NOPS=$(find "$R/apps/backend/src/platform-db/sql/ops" -name '*.sql' | wc -l); NMOD=$(find "$R/apps/backend/src/platform-db/sql/models" -name '*.sql' | wc -l); NPUB=$(find "$R/apps/backend/src/platform-db/sql/public" -name '*.sql' | wc -l)
  grep -q "applied=$NSQL " "$LOGS/p12-scratch-apply-1.log" && ok "$NSQL files applied from zero ($NOPS ops + $NMOD models + $NPUB public)" || bad "from-zero apply did not apply $NSQL files"
  mig p12_scratch apply 2>&1 | grep -q 'applied=0 ' && ok "second apply on the scratch database: 0 files" || bad "second apply on scratch applied something"
  manifest p12_scratch "$MA.sb"
  # P2.4 (ops/0100) adds columns WITH DEFAULTS to scrape_jobs, which changes the text of every row and so its content hash: for that one table
  # the rows must still be the same rows (equal count), and every other legacy table must be identical to the last hash
  SJ=$'^public\\.scrape_jobs\t'
  diff <(grep -v "$SJ" "$MA.sa") <(grep -v "$SJ" "$MA.sb") > /dev/null \
    && [ "$(grep "$SJ" "$MA.sa" | cut -f2)" = "$(grep "$SJ" "$MA.sb" | cut -f2)" ] \
    && ok "scratch: all legacy tables identical before and after the from-zero apply (scrape_jobs: same row count; it gained the P2.4 columns)" \
    || { bad "scratch: a legacy table changed during the apply:"; diff "$MA.sa" "$MA.sb" | head; }
  rm -f "$MA.sa" "$MA.sb"
fi

head1 "6. acceptance tests (tools/ci/p12/public.db.test.js)"
rm -rf "$CTX/p12-tests"; mkdir -p "$CTX/p12-tests"
cp "$T/public.db.test.js" "$CTX/p12-tests/"; cp "$R/apps/backend/src/platform-db/test/helpers.js" "$CTX/p12-tests/"
( cd "$CTX" && export P12_CTX="$CTX" P12_TRUST_JSON="$TJ" P12_DICTIONARY="$R/docs/data-dictionary.md" P12_SCRATCH_DB=$([ "$SCR" = 1 ] && echo p12_scratch) && job node --test --test-reporter=spec p12-tests/public.db.test.js ) > "$LOGS/p12-tests.log" 2>&1; rc=$?
grep -E '^(ℹ|#) (tests|pass|fail|skipped)|✔|✖|^(source_trust|profile|explain|lots|grants|dictionary):' "$LOGS/p12-tests.log" | head -60
step_rc "public.db tests" $rc
[ $rc = 0 ] || { echo "-- failing output:"; grep -vE '^\s*(✔|▶)' "$LOGS/p12-tests.log" | head -100; }

head1 "5b. the rollback script, tested on the scratch database (after the tests that used it)"
if [ "$SCR" = 1 ]; then
  manifest p12_scratch "$MB.sc1"
  PGHOST=127.0.0.1 PGPORT=$PG_PORT PGUSER=vin_core PGDATABASE=p12_scratch PGPASSWORD=$core_pw psql -X -q -v ON_ERROR_STOP=1 -f "$T/rollback-public.sql" > "$LOGS/p12-rollback.log" 2>&1; rc=$?
  step_rc "rollback-public.sql runs" $rc; [ $rc = 0 ] || tail -5 "$LOGS/p12-rollback.log"
  left=$("$PGS" psql -d p12_scratch -At -c "select (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relname in ('source_trust','v_vehicle_profile_v1','v_lots','v_open_lots','v_source_trust_v1','v_source_trust_diff_v1','ix_vehicles_upper_vin','ix_vehicle_attributes_upper_vin','ix_copart_lots_upper_vin','ix_iaai_lots_upper_vin')) + (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname in ('copart_sale_at','iaai_auction_at')) + (select count(*) from ops.contract where name = 'public') + (select count(*) from ops.schema_migrations where \"schema\" = 'public' and kind <> 'baseline')")
  [ "$left" = 0 ] && ok "after the rollback no P1.2 object, function, index, contract or ledger row is left" || bad "$left P1.2 object(s) left after the rollback"
  manifest p12_scratch "$MB.sc2"
  diff "$MB.sc1" "$MB.sc2" > /dev/null && ok "the legacy tables are identical before and after the rollback" || bad "the rollback changed a legacy table"
  ok "vehicles still readable after the rollback ($(pgcore p12_scratch -c 'select count(*) from vehicles') rows)"
  mig p12_scratch apply > "$LOGS/p12-scratch-apply-3.log" 2>&1; rc=$?; tail -1 "$LOGS/p12-scratch-apply-3.log" | sed 's/^/   /'
  grep -q 'applied=5 ' "$LOGS/p12-scratch-apply-3.log" && ok "re-apply after the rollback applies exactly the 5 public files" || bad "re-apply after the rollback did not apply 5 files"
  rm -f "$MB.sc1" "$MB.sc2"
  "$PGS" psql -d postgres -At -c "DROP DATABASE IF EXISTS p12_scratch WITH (FORCE)" > /dev/null; step_rc "scratch database p12_scratch dropped" $?
fi

head1 "7. data-quality numbers against docs/data-quality-report.md"
"$PGS" psql -d "$STAGE_DB" -X -At -F '=' -f "$T/quality.sql" > "$LOGS/p12-quality.txt" 2>&1; rc=$?
step_rc "quality.sql ran ($(wc -l < "$LOGS/p12-quality.txt") facts)" $rc
awk '/<!-- p12-facts:begin -->/{f=1;next} /<!-- p12-facts:end -->/{f=0} f && /=/ {print}' "$R/docs/data-quality-report.md" > "$LOGS/p12-quality-doc.txt"
nf=$(wc -l < "$LOGS/p12-quality-doc.txt")
if [ "$nf" -ge 20 ]; then ok "the report carries a facts block of $nf lines"; else bad "the facts block of the report has only $nf lines"; fi
stale=0
while IFS= read -r line; do
  k=${line%%=*}
  got=$(grep -m1 "^$k=" "$LOGS/p12-quality.txt")
  if [ "$got" != "$line" ]; then echo "STALE: report says '$line', database says '${got:-<no such fact>}'"; stale=1; fi
done < "$LOGS/p12-quality-doc.txt"
[ $stale = 0 ] && ok "every fact in the report equals the database" || bad "the report is stale (regenerate: psql -At -F '=' -f tools/ci/p12/quality.sql)"

head1 "8. regression of P1.1 on the changed database"
( cd "$CTX" && job node --test --test-reporter=spec src/platform-db/test/unit.test.js ) > "$LOGS/p12-unit.log" 2>&1; rc=$?
grep -E '^(ℹ|#) (tests|pass|fail)|✖|^unit:' "$LOGS/p12-unit.log" | head; step_rc "P1.1 unit tests" $rc
( cd "$CTX" && job node --test --test-reporter=spec src/platform-db/test/ops.db.test.js ) > "$LOGS/p12-ops-tests.log" 2>&1; rc=$?
grep -E '^(ℹ|#) (tests|pass|fail|skipped)|✖|^(isolation|claim):' "$LOGS/p12-ops-tests.log" | head -20; step_rc "P1.1 ops.db tests (isolation incl. the new base table, job functions, 20 claimers)" $rc
[ $rc = 0 ] || { echo "-- failing output:"; grep -vE '^\s*(✔|▶)' "$LOGS/p12-ops-tests.log" | head -60; }
# ops.audit_log is append-only (triggers, ops/0009): the probe rows of the P1.1 tests are removed as the superuser with the triggers off for this session
"$PGS" psql -d "$STAGE_DB" -At -c "SET session_replication_role = replica" -c "DELETE FROM ops.audit_log WHERE action LIKE 'p11.%'" > /dev/null
left=$("$PGS" psql -d "$STAGE_DB" -At -c "select (select count(*) from ops.audit_log where action like 'p11.%') + (select count(*) from ops.job where kind like 'p11.%' or queue = 'p11-test') + (select count(*) from ops.worker_heartbeat where worker like 'p11-%') + (select count(*) from ops.queue_grant where queue = 'p11-test') + (select count(*) from models.snapshot where kind = 'p11test') + (select count(*) from models.run where kind like 'p11.%')")
[ "$left" = 0 ] && ok "no probe row left on the stage database" || bad "$left probe row(s) left on the stage database"
if [ "$SCR" = 1 ]; then
  mkscratch p12_runner; step_rc "pg_restore + schemas.sql into p12_runner" $?
  ( cd "$CTX" && export P11_SCRATCH_DB=p12_runner && job node --test --test-reporter=spec src/platform-db/test/runner.db.test.js ) > "$LOGS/p12-runner-tests.log" 2>&1; rc=$?
  grep -E '^(ℹ|#) (tests|pass|fail|skipped)|✖|^runner:' "$LOGS/p12-runner-tests.log" | head -20; step_rc "P1.1 runner.db tests (every shipped file from zero, drift, rollback, locks)" $rc
  [ $rc = 0 ] || { echo "-- failing output:"; grep -vE '^\s*(✔|▶)' "$LOGS/p12-runner-tests.log" | head -60; }
  ( cd "$CTX" && export P11_SCRATCH_DB=p12_runner && job node --test --test-reporter=spec src/platform-db/test/module.test.js ) > "$LOGS/p12-module-tests.log" 2>&1; rc=$?
  grep -E '^(ℹ|#) (tests|pass|fail|skipped)|✖|^module:' "$LOGS/p12-module-tests.log" | head -20; step_rc "P1.1 module tests (PlatformDbModule boots, contract asserted)" $rc
  [ $rc = 0 ] || { echo "-- failing output:"; grep -vE '^\s*(✔|▶)' "$LOGS/p12-module-tests.log" | head -60; }
  "$PGS" psql -d postgres -At -c "DROP DATABASE IF EXISTS p12_runner WITH (FORCE)" > /dev/null; step_rc "scratch database p12_runner dropped" $?
fi

head1 "9. live untouched"
bash "$P/tools/stage/live-untouched.sh" > "$LOGS/p12-live-untouched.log" 2>&1; rc=$?
tail -3 "$LOGS/p12-live-untouched.log"; step_rc "live-untouched" $rc
"$PGS" psql -d "$STAGE_DB" -At -F ' | ' -c "select 'public objects', (select count(*) from pg_class where relnamespace='public'::regnamespace and relkind in ('r','v')), (select count(*) from pg_proc where pronamespace='public'::regnamespace), (select string_agg(name||'='||version, ' ' order by name) from ops.contract)" | sed 's/^/   /'
ss -Hltn | awk '{print $4}' | sed 's/^/   listening: /' | sort | head -8
echo "disk: pg-stage $(du -sm "$PG_DIR" | cut -f1) MB; build context $(du -sm "$CTX" | cut -f1) MB; elapsed $(( $(date +%s) - T0 )) s"

echo
if [ "$FAIL" = 0 ]; then echo "P1.2: ALL GREEN"; exit 0; else echo "P1.2: FAILED"; exit 1; fi

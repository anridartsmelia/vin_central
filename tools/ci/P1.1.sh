#!/usr/bin/env bash
# tools/ci/P1.1.sh - verification of P1.1 "Database spine" (plan section 9). RUNS ON THE GPU HOST ONLY, through tools/ci-host.sh P1.1.
#
# Everything here touches the STAGE cluster (127.0.0.1:5434) and the build context under ~/platform/scratch/p11-ctx; nothing live.
# The code under test is the release synced by tools/sync-stage.sh --label p11 (override: P11_LABEL). It does NOT repoint
# ~/platform/current-stage.
#
#   1  build context (apps/backend only, what the Dockerfile copies): npm ci, nest build; the SQL files and db/expected.json reach dist
#   2  pure tests (statement splitter, additive lint, file discovery, catalog compare) and the lint of the shipped files
#   3  stage bootstrap (roles.sql, schemas.sql, passwords, dev users) twice; legacy-table manifest before and after
#   4  platform migrations on vin_central_stage twice as vin_core: the second changes nothing; status; dry run
#   5  information_schema and the catalog against db/expected.json
#   6  acceptance tests on stage as the real roles: isolation, job functions, 20 parallel claimers, registry, audit
#   7  runner tests on a scratch database (restored from the P0.1 dump, then bootstrapped): from zero, idempotent, drift, rollback,
#      no-transaction, advisory lock, two runners, baseline of the TypeORM migrations and the 5-8 gap
#   8  no legacy row changed (public manifest before/after), live-untouched
# No credential is printed: passwords are read from the mode-600 env file into variables and reach psql/node only through the
# process environment of the child.
SCRIPT=ci-p11
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
LABEL=${P11_LABEL:-p11}
R=${P11_RELEASE:-$P/releases/$LABEL/platform}
CTX=$P/scratch/p11-ctx
PGS=$P/tools/stage/pg-stage.sh
PGENV=$ENVDIR/stage-pg.env
BOOT=$R/deploy/db/bootstrap
FAIL=0
T0=$(date +%s)
ok()   { echo "ok:   $*"; }
bad()  { echo "FAIL: $*"; FAIL=1; }
head1() { echo; echo "== $*"; }
step_rc() { # description rc
  if [ "$2" = 0 ]; then ok "$1"; else bad "$1 (exit $2)"; fi
}

# these are batch jobs on the stage: marked for the memory guard and the watchdog allow-list (plan section 10 rules 7 and 8)
export VIN_STAGE=1 VIN_PLATFORM_ROLE=batch
job() { if command -v taskset >/dev/null 2>&1 && [ "$(nproc --all)" -ge 40 ]; then nice -n 10 taskset -c 8-39 "$@"; else nice -n 10 "$@"; fi; }

head1 "0. preconditions"
[ -d "$R/apps/backend/src/platform-db" ] || { echo "no release at $R (laptop: tools/sync-stage.sh --label $LABEL)"; exit 2; }
for f in "$BOOT/roles.sql" "$BOOT/schemas.sql" "$BOOT/stage/apply-stage.sh"; do [ -f "$f" ] || { echo "missing $f"; exit 2; }; done
"$PGS" status > /dev/null 2>&1 || { echo "the stage cluster is not running"; exit 2; }
av=$(mem_avail_mb); echo "MemAvailable ${av} MB"
[ "$av" -ge 14000 ] || { echo "not enough free memory for a build (memguard stops stage jobs below 12 GB)"; exit 2; }
echo "release: $(cat "$R/.release-info" 2>/dev/null)"
echo "node $(node -v), npm $(npm -v), $("$PGS" psql -d postgres -At -c 'select version()' | cut -c1-40)"
cat "$P/run/live-allow.txt" > /dev/null 2>&1 || true

manifest() { # public.* lines of the table manifest of vin_central_stage -> file
  "$PGS" psql -d "$STAGE_DB" -At -F $'\t' -c "SET TimeZone='UTC'" -c "SET DateStyle='ISO, MDY'" -f "$P/tools/backup/manifest.sql" 2>/dev/null | grep -E '^public\.' | sort > "$1"
}
MB=$(mktemp "$P/scratch/p11-manifest-before.XXXXXX"); MA=$(mktemp "$P/scratch/p11-manifest-after.XXXXXX")
trap 'rm -f "$MB" "$MA"' EXIT
manifest "$MB"; echo "legacy manifest before: $(wc -l < "$MB") tables, $(awk -F'\t' '{s+=$2} END {print s+0}' "$MB") rows"

head1 "1. build context (what the backend Dockerfile copies: package*.json, tsconfig*.json, nest-cli.json, src)"
mkdir -p "$CTX"
rsync -a --delete --prune-empty-dirs \
  --include='/package.json' --include='/package-lock.json' --include='/tsconfig.json' --include='/tsconfig.build.json' --include='/nest-cli.json' \
  --include='/src/***' --exclude='*' "$R/apps/backend/" "$CTX/" || bad "rsync of the build context"
ls "$CTX" | tr '\n' ' '; echo
LOCKSHA=$(sha256sum "$CTX/package-lock.json" "$CTX/package.json" | sha256sum | cut -c1-16)
if [ -d "$CTX/node_modules" ] && [ "$(cat "$CTX/.deps.stamp" 2>/dev/null)" = "$LOCKSHA" ]; then
  ok "node_modules current (lock+package.json $LOCKSHA), npm ci skipped"
else
  rm -rf "$CTX/node_modules"
  t=$(date +%s); ( cd "$CTX" && job npm ci --no-audit --no-fund --loglevel=error ) > "$LOGS/p11-npm-ci.log" 2>&1; rc=$?
  step_rc "npm ci in the build context ($(( $(date +%s) - t )) s; lock matches package.json)" $rc
  [ $rc = 0 ] || { tail -15 "$LOGS/p11-npm-ci.log"; exit 1; }
  echo "$LOCKSHA" > "$CTX/.deps.stamp"
fi
t=$(date +%s); ( cd "$CTX" && job npm run build ) > "$LOGS/p11-build.log" 2>&1; rc=$?
step_rc "nest build ($(( $(date +%s) - t )) s)" $rc
[ $rc = 0 ] || { tail -30 "$LOGS/p11-build.log"; exit 1; }
SRC_SQL=$R/apps/backend/src/platform-db/sql; DIST_SQL=$CTX/dist/platform-db/sql
ns=$(cd "$SRC_SQL" && find . -name '*.sql' | wc -l); nd=$(cd "$DIST_SQL" 2>/dev/null && find . -name '*.sql' | wc -l)
if [ "$ns" -gt 0 ] && [ "$ns" = "$nd" ] && diff -r "$SRC_SQL" "$DIST_SQL" > /dev/null; then ok "all $ns SQL files are under dist/platform-db/sql, byte for byte"; else bad "SQL files in dist differ from src (src $ns, dist $nd)"; fi
[ -f "$CTX/dist/platform-db/db/expected.json" ] && cmp -s "$R/apps/backend/src/platform-db/db/expected.json" "$CTX/dist/platform-db/db/expected.json" \
  && ok "db/expected.json reached dist" || bad "db/expected.json is missing from dist or differs"
[ -f "$CTX/dist/platform-db/cli.js" ] && [ -f "$CTX/dist/platform-db/migrator.js" ] && ok "dist/platform-db/{cli,migrator}.js built" || bad "platform-db JS missing in dist"
echo "dist size: $(du -sk "$CTX/dist" | cut -f1) kB; sql in dist: $(du -sk "$DIST_SQL" | cut -f1) kB"

head1 "2. pure tests and lint"
( cd "$CTX" && job node --test --test-reporter=spec src/platform-db/test/unit.test.js ) > "$LOGS/p11-unit.log" 2>&1; rc=$?
grep -E '^(ℹ|#) (tests|pass|fail)|✔|✖|unit:' "$LOGS/p11-unit.log" | head -30
step_rc "unit tests" $rc
( cd "$CTX" && node dist/platform-db/cli.js lint ) ; step_rc "additive lint of every shipped migration" $?

head1 "3. stage bootstrap (roles.sql, schemas.sql, passwords, dev users): first run"
bash "$BOOT/stage/apply-stage.sh" > "$LOGS/p11-bootstrap-1.log" 2>&1; rc=$?
grep -E 'backup:|role: |schema: |developm|dev @local|active superadmins|OK  |FAIL|ERROR' "$LOGS/p11-bootstrap-1.log" | head -30
step_rc "apply-stage.sh (first run)" $rc
echo "-- second run (idempotent; no second backup)"
bash "$BOOT/stage/apply-stage.sh" --no-backup > "$LOGS/p11-bootstrap-2.log" 2>&1; rc=$?
grep -E 'dev @local|active superadmins|OK  |FAIL|ERROR' "$LOGS/p11-bootstrap-2.log" | head
step_rc "apply-stage.sh (second run)" $rc
n=$("$PGS" psql -d "$STAGE_DB" -At -c "select count(*) from users where lower(email) like '%@local.test' and is_active")
[ "$n" = 0 ] && ok "the three @local.test development users are deactivated on stage (active: 0)" || bad "active @local.test users on stage: $n"

head1 "4. platform migrations on vin_central_stage as vin_core"
pw=$(envget "$PGENV" STAGE_PG_VIN_CORE_PASSWORD) || { echo "cannot read the vin_core stage password"; exit 2; }
mig() { # runs the cli as vin_core against the stage database; the password only in the child's environment
  ( cd "$CTX" && export PGHOST=127.0.0.1 PGPORT=$PG_PORT PGUSER=vin_core PGDATABASE=$STAGE_DB PGPASSWORD=$pw && job node dist/platform-db/cli.js "$@" )
}
echo "-- run 1"; mig apply > "$LOGS/p11-apply-1.log" 2>&1; rc=$?; cat "$LOGS/p11-apply-1.log" | sed 's/^/   /'; step_rc "apply, first run" $rc
echo "-- run 2 (must change nothing)"; mig apply > "$LOGS/p11-apply-2.log" 2>&1; rc=$?; cat "$LOGS/p11-apply-2.log" | sed 's/^/   /'; step_rc "apply, second run" $rc
grep -q 'apply: applied=0 ' "$LOGS/p11-apply-2.log" && ok "second apply applied 0 files" || bad "second apply was not a no-op"
echo "-- status"; mig status | tail -4 | sed 's/^/   /'; step_rc "status: no drift" ${PIPESTATUS[0]}
echo "-- dry run"; mig apply --dry-run | tail -2 | sed 's/^/   /'
echo "-- status as the cluster superuser (the runner must switch to vin_core itself)"
spw=$(envget "$PGENV" STAGE_PG_SUPERUSER_PASSWORD)
( cd "$CTX" && export PGHOST=127.0.0.1 PGPORT=$PG_PORT PGUSER=postgres PGDATABASE=$STAGE_DB PGPASSWORD=$spw && node dist/platform-db/cli.js status 2>&1 | sed -n '1p;$p' | sed 's/^/   /'; exit "${PIPESTATUS[0]}" )
step_rc "status as superuser (SET ROLE vin_core)" $?
spw=""
echo "-- ledger (counts)"
"$PGS" psql -d "$STAGE_DB" -At -F ' | ' -c 'select "schema", kind, count(*) from ops.schema_migrations group by 1,2 order by 1,2' | sed 's/^/   /'
"$PGS" psql -d "$STAGE_DB" -At -F ' | ' -c "select 'contract', name, version from ops.contract order by name" | sed 's/^/   /'

head1 "5. information_schema and catalog against db/expected.json"
mig expected; step_rc "ops and models equal expected.json, public is a superset" $?

head1 "6. acceptance tests on stage as the real roles (isolation, job functions, contention, registry, audit)"
( cd "$CTX" && job node --test --test-reporter=spec src/platform-db/test/ops.db.test.js ) > "$LOGS/p11-ops-tests.log" 2>&1; rc=$?
grep -E '^(ℹ|#) (tests|pass|fail|skipped)|✔|✖|isolation:|claim:' "$LOGS/p11-ops-tests.log" | head -60
step_rc "ops.db tests" $rc
[ $rc = 0 ] || { echo "-- failing output:"; grep -vE '^\s*(✔|▶)' "$LOGS/p11-ops-tests.log" | head -80; }
# ops.audit_log is append-only (triggers, ops/0009): the probe rows are removed here as the superuser with the triggers switched off for this session
"$PGS" psql -d "$STAGE_DB" -At -c "SET session_replication_role = replica" -c "DELETE FROM ops.audit_log WHERE action LIKE 'p11.%'" > /dev/null
left=$("$PGS" psql -d "$STAGE_DB" -At -c "select (select count(*) from ops.audit_log where action like 'p11.%') + (select count(*) from ops.job where kind like 'p11.%' or queue = 'p11-test') + (select count(*) from ops.worker_heartbeat where worker like 'p11-%') + (select count(*) from ops.queue_grant where queue = 'p11-test') + (select count(*) from models.snapshot where kind = 'p11test') + (select count(*) from models.run where kind like 'p11.%')")
[ "$left" = 0 ] && ok "no probe row left on the stage database" || bad "$left probe row(s) left on the stage database"

head1 "7. runner tests on a scratch database restored from the P0.1 dump"
DUMPDIR=$BACKUPS/pg/daily
SID=$(ls -1 "$DUMPDIR" | sed -n 's/^vin_central-\([0-9]\{8\}T[0-9]\{6\}Z\)\.sha256$/\1/p' | sort | tail -1)
if [ -z "$SID" ] || ! ( cd "$DUMPDIR" && sha256sum -c --quiet "vin_central-$SID.sha256" ); then bad "no verified dump set to build the scratch database from"; else
  echo "scratch source: dump set $SID (sha256 verified)"
  "$PGS" psql -d postgres -At -c "DROP DATABASE IF EXISTS p11_scratch WITH (FORCE)" > /dev/null
  "$PGS" psql -d postgres -At -c "CREATE DATABASE p11_scratch OWNER vin" > /dev/null || bad "createdb p11_scratch"
  spw=$(envget "$PGENV" STAGE_PG_SUPERUSER_PASSWORD)
  ( export PGPASSWORD=$spw; job pg_restore --exit-on-error -j 2 -h "$PG_SOCK" -p "$PG_PORT" -U postgres -d p11_scratch "$DUMPDIR/vin_central-$SID.dump" ) > "$LOGS/p11-scratch-restore.log" 2>&1; rc=$?
  spw=""
  step_rc "pg_restore into p11_scratch" $rc
  "$PGS" psql -d p11_scratch -v ON_ERROR_STOP=1 -f "$BOOT/schemas.sql" > /dev/null 2>&1; step_rc "schemas.sql on the scratch database (roles already exist)" $?
  ( cd "$CTX" && export P11_SCRATCH_DB=p11_scratch && job node --test --test-reporter=spec src/platform-db/test/runner.db.test.js ) > "$LOGS/p11-runner-tests.log" 2>&1; rc=$?
  grep -E '^(ℹ|#) (tests|pass|fail|skipped)|✔|✖|runner:' "$LOGS/p11-runner-tests.log" | head -40
  step_rc "runner.db tests" $rc
  [ $rc = 0 ] || { echo "-- failing output:"; grep -vE '^\s*(✔|▶)' "$LOGS/p11-runner-tests.log" | head -80; }
  echo "-- the Nest wiring (PlatformDbModule as an application context; the contract cases on the scratch database)"
  ( cd "$CTX" && export P11_SCRATCH_DB=p11_scratch && job node --test --test-reporter=spec src/platform-db/test/module.test.js ) > "$LOGS/p11-module-tests.log" 2>&1; rc=$?
  grep -E '^(ℹ|#) (tests|pass|fail|skipped)|✔|✖|module:' "$LOGS/p11-module-tests.log" | head -30
  step_rc "module tests" $rc
  [ $rc = 0 ] || { echo "-- failing output:"; grep -vE '^\s*(✔|▶)' "$LOGS/p11-module-tests.log" | head -80; }
  "$PGS" psql -d postgres -At -c "DROP DATABASE IF EXISTS p11_scratch WITH (FORCE)" > /dev/null; step_rc "scratch database dropped" $?
fi
pw=""

head1 "8. no legacy row changed; live untouched"
manifest "$MA"
if diff "$MB" "$MA" > /dev/null; then ok "public manifest (rows and content hashes of all $(wc -l < "$MA") legacy tables) identical before and after P1.1"; else bad "a legacy table changed:"; diff "$MB" "$MA" | head; fi
if [ -f "$P/run/stage-db.dump-manifest.tsv" ]; then
  chg=$(join -t $'\t' -j1 <(sort -k1,1 -t $'\t' "$P/run/stage-db.dump-manifest.tsv" | cut -f1,3) <(cut -f1,3 "$MA" | sort -k1,1 -t $'\t') | awk -F'\t' '$2 != $3 {print $1}' | tr '\n' ' ')
  echo "tables whose content differs from the P0.1 dump (sanitised by P0.4 only): ${chg:-none}"
  for t in $chg; do case "$t" in public.app_settings|public.scrape_jobs|public.users|public.gathering_jobs) :;; *) bad "unexpected content difference: $t";; esac; done
fi
bash "$P/tools/stage/live-untouched.sh" > "$LOGS/p11-live-untouched.log" 2>&1; rc=$?
tail -3 "$LOGS/p11-live-untouched.log"; step_rc "live-untouched" $rc
"$PGS" psql -d "$STAGE_DB" -At -F ' | ' -c "select 'objects', (select count(*) from information_schema.tables where table_schema='ops'), (select count(*) from information_schema.tables where table_schema='models'), (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='ops')" | sed 's/^/   ops tables+views | models tables | ops functions: /'
echo "disk: pg-stage $(du -sm "$PG_DIR" | cut -f1) MB; build context $(du -sm "$CTX" | cut -f1) MB; elapsed $(( $(date +%s) - T0 )) s"

echo
if [ "$FAIL" = 0 ]; then echo "P1.1: ALL GREEN"; exit 0; else echo "P1.1: FAILED"; exit 1; fi

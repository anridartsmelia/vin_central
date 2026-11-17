#!/usr/bin/env bash
# tools/ci/P2.4.sh - verification of P2.4 "Job system, Nest side" (plan section 9, Phase 2). RUNS ON THE GPU HOST ONLY, through
# tools/ci-host.sh P2.4 (use --detach: the run takes about 15 minutes).
#
# Code under test: the release synced by `tools/sync-stage.sh --label p24` (override: P24_LABEL). It does NOT repoint current-stage.
# Touches only the STAGE cluster (127.0.0.1:5434): the stage database vin_central_stage gets the additive migration ops/0100 (a pg_dump is
# taken first) and nothing else; every test that writes runs on a SCRATCH database p24_scratch of the same cluster (a copy of the stage
# database, dropped at the end). Stage ports 3101 and 3102 only, loopback only, scheduler OFF unless a test turns it on for that run.
# The paid keys of the stage env are blank and the scrape worker runs in dry-run mode, so nothing can spend money or reach the outside.
#
#   0  preconditions (release, memory, ports free, P2.5 worker available)
#   1  build context: npm ci (the lock must not have changed) + nest build; the SQL and the CLI reach dist
#   2  pure tests (cron, pipeline planner, capability rules, job status), the Phase 1 platform-db unit tests incl. the additive lint over
#      every shipped file, the P2.2 auth/wiring tests (they share the controller I edited)
#   3  the stage database: backup, migrate twice, status, catalog against db/expected.json (strict for ops), contract jobs=1, no legacy
#      row changed (scrape_jobs content hash may differ: it gained columns), live untouched
#   4  scratch database p24_scratch
#   5  database tests on the scratch: the scrape queue (dedupe, capability filter, leases, reaper, release, cancel, parallel claimers,
#      privileges) and the scheduler (leader lock, DAG runner, tick, retention, AI sweep)
#   6  rollback of the migration, tested on the scratch database, then applied again
#   7  the API with the scheduler OFF on :3101 (the stage default): job status API, worker API; nothing scheduled runs
#   8  two replicas, :3101 and :3102, scheduler ON in both: one leader, a pipeline that starts once per slot, a real vinworker (dry run)
#      killed mid-job whose job is requeued after the lease and completes once, failover of the leader, the demo hold
#   9  logs carry no secret; stage database untouched by the tests; live-untouched
# No credential is printed: passwords and tokens are read from the mode-600 env files into variables and reach children through their
# environment only.
SCRIPT=ci-p24
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
LABEL=${P24_LABEL:-p24}
R=${P24_RELEASE:-$P/releases/$LABEL/platform}
CTX=$P/scratch/p24-ctx
PGS=$P/tools/stage/pg-stage.sh
API=$P/tools/ci/p24/api.sh
SCR=p24_scratch
L=$LOGS/p24
FAIL=0
T0=$(date +%s)
ok()   { echo "ok:   $*"; }
bad()  { echo "FAIL: $*"; FAIL=1; }
head1() { echo; echo "== $*"; }
step_rc() { if [ "$2" = 0 ]; then ok "$1"; else bad "$1 (exit $2)"; fi; }

export VIN_STAGE=1 VIN_PLATFORM_ROLE=batch
job() { if command -v taskset >/dev/null 2>&1 && [ "$(nproc --all)" -ge 40 ]; then nice -n 10 taskset -c 8-39 "$@"; else nice -n 10 "$@"; fi; }
mkdir -p "$L" "$P/rollback"

head1 "0. preconditions"
[ -f "$R/apps/backend/package.json" ] || { echo "no release at $R (laptop: tools/sync-stage.sh --label $LABEL)"; exit 2; }
[ -f "$API" ] || { echo "missing $API (laptop: tools/sync-stage.sh --tools ci/P2.4.sh ci/p24)"; exit 2; }
"$PGS" status > /dev/null 2>&1 || { echo "the stage cluster is not running"; exit 2; }
av=$(mem_avail_mb); echo "MemAvailable ${av} MB"
[ "$av" -ge 14000 ] || { echo "not enough free memory (memguard stops stage jobs below 12 GB)"; exit 2; }
echo "release: $(cat "$R/.release-info" 2>/dev/null)"
echo "node $(node -v), npm $(npm -v)"
PYW=$P/scratch/venv-p25/bin/python
SCRAPERS=$P/releases/p25/platform/apps/scrapers
[ -x "$PYW" ] && [ -d "$SCRAPERS/vinworker" ] || { echo "the P2.5 worker is not on the host ($PYW, $SCRAPERS/vinworker)"; exit 2; }
# the replicas of other packages' runs may hold the stage ports: wait for them (at most 20 minutes), never take them over
bash "$API" stop --port 3101 > /dev/null 2>&1; bash "$API" stop --port 3102 > /dev/null 2>&1
for p in 3101 3102; do
  t=0
  while port_bound "$p"; do
    [ $t -ge 1200 ] && { echo "port $p is still bound by someone else (pid $(port_pids "$p" | tr '\n' ' ')); not running"; exit 2; }
    [ $((t % 120)) = 0 ] && echo "port $p is bound by another run (pid $(port_pids "$p" | tr '\n' ' ')); waiting for it"
    sleep 15; t=$((t + 15))
  done
done
PGENV=$ENVDIR/stage-pg.env
pgpw=$(envget "$PGENV" STAGE_PG_VIN_CORE_PASSWORD) || { echo "cannot read the vin_core stage password"; exit 2; }
SPW=$(envget "$PGENV" STAGE_PG_SUPERUSER_PASSWORD) || { echo "cannot read the superuser stage password"; exit 2; }
SCRAPE_TOKEN=$(envget "$ENVDIR/stage-service-tokens.env" SERVICE_TOKEN_WORKER_SCRAPE) || exit 2
JWT=$(envget "$ENVDIR/stage-api.env" JWT_SECRET) || exit 2
echo "secrets read from the 600 files: yes (lengths only: scrape token ${#SCRAPE_TOKEN})"
rm -f "$L"/api-*.log "$L"/test-*.log "$L"/e2e-*.log
cleanup() {
  bash "$API" stop --port 3101 > /dev/null 2>&1; bash "$API" stop --port 3102 > /dev/null 2>&1
  [ "${P24_KEEP_SCRATCH:-0}" = 1 ] || "$PGS" psql -d postgres -c "DROP DATABASE IF EXISTS $SCR WITH (FORCE)" > /dev/null 2>&1
  rm -f "$P/scratch/p24-manifest-"* 2>/dev/null
}
trap cleanup EXIT

manifest() { "$PGS" psql -d "$STAGE_DB" -At -F $'\t' -c "SET TimeZone='UTC'" -c "SET DateStyle='ISO, MDY'" -f "$P/tools/backup/manifest.sql" 2>/dev/null | grep -E '^public\.' | sort > "$1"; }
MB=$P/scratch/p24-manifest-before; MA=$P/scratch/p24-manifest-after
manifest "$MB"; echo "legacy manifest before: $(wc -l < "$MB") tables, $(awk -F'\t' '{s+=$2} END {print s+0}' "$MB") rows"
sdb() { "$PGS" psql -d "$STAGE_DB" -At "$@"; }

head1 "1. build context: npm ci (lock unchanged) and nest build"
# The tree of the laptop is shared by every package of the wave and is not coherent while they work (for example P2.3's new health
# service is not wired into app.module.ts until the integration step). So this package is verified on a stable base: the backend of the
# P2.2 release (the state Wave A ended in: complete, built and green) with the paths THIS package owns laid over it. The integration
# step is the one that proves all packages together.
BASE_LABEL=${P24_BASE_LABEL:-p22}
BASE=$P/releases/$BASE_LABEL/platform/apps/backend
[ -f "$BASE/package.json" ] || { echo "no base release at $BASE (label $BASE_LABEL)"; exit 2; }
mkdir -p "$CTX"
rsync -a --delete --prune-empty-dirs \
  --include='/package.json' --include='/package-lock.json' --include='/tsconfig.json' --include='/tsconfig.build.json' --include='/nest-cli.json' \
  --include='/src/***' --exclude='*' "$BASE/" "$CTX/" || bad "rsync of the base build context"
for d in src/workers src/scheduler src/ai; do
  rsync -a --delete "$R/apps/backend/$d/" "$CTX/$d/" || bad "overlay of $d"
done
cp "$R"/apps/backend/src/platform-db/sql/ops/0100_*.sql "$CTX/src/platform-db/sql/ops/" || bad "overlay of ops/0100"
cp "$R/apps/backend/src/platform-db/db/expected.json" "$CTX/src/platform-db/db/expected.json" || bad "overlay of db/expected.json"
cp "$R/apps/backend/src/platform-db/test/unit.test.js" "$CTX/src/platform-db/test/unit.test.js" || bad "overlay of the platform-db unit test (it learned the ops 0100-0199 range)"
echo "base: release $BASE_LABEL ($(cat "$P/releases/$BASE_LABEL/platform/.release-info" 2>/dev/null | head -1)); overlay: src/workers src/scheduler src/ai, sql/ops/0100_*, db/expected.json, platform-db/test/unit.test.js from release $LABEL"
rm -rf "$CTX/node_modules" "$CTX/dist"
for f in package.json package-lock.json; do
  cmp -s "$CTX/$f" "$R/apps/backend/$f" && ok "$f of the base equals the one in this package's release (this package adds no dependency)" || echo "note: $f of release $LABEL differs from the base (another package changed it; this package did not)"
done
t=$(date +%s); ( cd "$CTX" && job npm ci --no-audit --no-fund --loglevel=error ) > "$L/npm-ci.log" 2>&1; rc=$?
step_rc "npm ci in $(( $(date +%s) - t )) s (the lock matches package.json)" $rc
[ $rc = 0 ] || { tail -15 "$L/npm-ci.log"; exit 1; }
t=$(date +%s); ( cd "$CTX" && job npm run build ) > "$L/build.log" 2>&1; rc=$?
step_rc "nest build in $(( $(date +%s) - t )) s" $rc
[ $rc = 0 ] || { tail -40 "$L/build.log"; exit 1; }
for f in scheduler/scheduler.module.js scheduler/leader-lock.service.js scheduler/pipeline-runner.service.js scheduler/retention.service.js scheduler/scheduler.cli.js \
         workers/jobs.controller.js workers/jobs-api.service.js workers/scrape-queue.js ai/assessment-recovery.service.js platform-db/sql/ops/0100_jobs_scheduler.sql; do
  [ -f "$CTX/dist/$f" ] || bad "dist/$f is missing"
done
cmp -s "$R/apps/backend/src/platform-db/db/expected.json" "$CTX/dist/platform-db/db/expected.json" && ok "db/expected.json reached dist" || bad "db/expected.json missing from dist or differs"

head1 "2. pure tests, the additive lint, the P2.2 wiring tests"
runtest() { # name file
  ( cd "$CTX" && job node --test --test-reporter=spec "$2" ) > "$L/test-$1.log" 2>&1; rc=$?
  grep -E '^(ℹ|#) (tests|pass|fail)' "$L/test-$1.log" | tr '\n' ' '; echo
  step_rc "$1" $rc
  [ $rc = 0 ] || { echo "-- failing output:"; grep -vE '^\s*(✔|▶)' "$L/test-$1.log" | head -80; }
}
runtest "scheduler, pipeline, capability and job-status unit tests" src/scheduler/test/unit.test.js
( cd "$CTX" && node dist/platform-db/cli.js lint ) > "$L/lint.log" 2>&1; rc=$?; tail -3 "$L/lint.log"; step_rc "the additive lint accepts every shipped migration file, 0100 included" $rc
grep -q 'lint-allow' "$CTX/src/platform-db/sql/ops/0100_jobs_scheduler.sql" && echo "note: 0100 carries one reviewed allowance (lint-allow: do-block, for the partial unique index on scrape_jobs)"
runtest "Phase 1 platform-db unit tests" src/platform-db/test/unit.test.js
for f in unit app static; do runtest "P2.2 auth $f tests (the worker routes share their guard)" src/auth/test/$f.test.js; done

head1 "3. the stage database: backup, migrate twice, catalogue, legacy data"
applied=$(sdb -c "select count(*) from ops.schema_migrations where schema = 'ops' and id = '0100_jobs_scheduler'")
if [ "$applied" = 0 ]; then
  ts=$(date -u +%Y%m%dT%H%M%SZ)
  ( umask 077; export PGPASSWORD=$SPW; pg_dump -Fc -h "$PG_SOCK" -p "$PG_PORT" -U postgres -d "$STAGE_DB" -f "$P/rollback/P2.4.stage-pre.$ts.dump" ) 2> "$L/pg-dump.err"; rc=$?
  step_rc "pg_dump of the stage database before the migration -> ~/platform/rollback/P2.4.stage-pre.$ts.dump" $rc
  chmod 600 "$P/rollback/P2.4.stage-pre.$ts.dump" 2>/dev/null
else
  echo "0100 is already applied to the stage database: no new dump (the earlier one is in ~/platform/rollback)"
fi
RUNCLI="$R/deploy/db/bootstrap/stage/run-cli.sh"
[ -f "$RUNCLI" ] || RUNCLI=$P/releases/p11/platform/deploy/db/bootstrap/stage/run-cli.sh
bash "$RUNCLI" --dist "$CTX" apply > "$L/apply-1.log" 2>&1; rc=$?; sed 's/^/   /' "$L/apply-1.log"; step_rc "apply, first run" $rc
bash "$RUNCLI" --dist "$CTX" apply > "$L/apply-2.log" 2>&1; rc=$?; sed 's/^/   /' "$L/apply-2.log"; step_rc "apply, second run" $rc
grep -q 'applied=0 ' "$L/apply-2.log" && ok "the second apply changed nothing" || bad "the second apply was not a no-op"
bash "$RUNCLI" --dist "$CTX" status > "$L/status.log" 2>&1; rc=$?; tail -3 "$L/status.log" | sed 's/^/   /'; step_rc "status: no drift" $rc
bash "$RUNCLI" --dist "$CTX" expected > "$L/expected.log" 2>&1; rc=$?; tail -3 "$L/expected.log" | sed 's/^/   /'; step_rc "ops and models equal db/expected.json, public is a superset" $rc
sdb -F ' | ' -c "select name, version from ops.contract order by name" | sed 's/^/   contract: /'
[ "$(sdb -c "select version from ops.contract where name = 'jobs'")" = 1 ] && ok "contract jobs = 1" || bad "contract jobs is not 1"
[ "$(sdb -c "select version from ops.contract where name = 'ops'")" = 2 ] && ok "contract ops is still 2 (the Phase 1 tests assert it)" || bad "contract ops changed"
sdb -F ' | ' -c "select column_name, data_type, is_nullable, column_default from information_schema.columns where table_name = 'scrape_jobs' and column_name in ('queue','capabilities','dedupe_key','attempts','max_attempts','run_after','lease_token','lease_expires_at','last_heartbeat_at','cancel_requested') order by ordinal_position" | sed 's/^/   scrape_jobs: /'
[ "$(sdb -c "select count(*) from pg_indexes where indexname = 'scrape_jobs_dedupe_live' and indexdef like '%UNIQUE%' and indexdef like '%WHERE%'")" = 1 ] && ok "the partial unique index scrape_jobs_dedupe_live exists" || bad "the partial unique index is missing"
manifest "$MA"
chg=$(diff "$MB" "$MA" | grep '^>' | awk -F'\t' '{print $1}' | sed 's/^> //' | sort -u)
for t in $chg; do case "$t" in public.scrape_jobs) :;; *) bad "unexpected content difference: $t";; esac; done
[ "$(grep -c . "$MB")" = "$(grep -c . "$MA")" ] && ok "the legacy manifest lists the same $(wc -l < "$MA") tables" || bad "table count of the manifest changed"
awk -F'\t' 'NR==FNR {n[$1]=$2; next} ($1 in n) && n[$1] != $2 {print "rows differ: " $1}' "$MB" "$MA" | grep . && bad "a legacy table changed its row count" || ok "no legacy table changed its row count; only scrape_jobs (it gained columns) differs in its content hash: ${chg:-none}"
[ "$(sdb -c "select count(*) from public.scrape_jobs where status in ('pending','claimed','running')")" = 0 ] && ok "no live scrape job on the stage database (the cloned ones stay cancelled)" || bad "a live scrape job exists on the stage database"

head1 "4. scratch database $SCR (a copy of the stage database)"
"$PGS" psql -d postgres -c "DROP DATABASE IF EXISTS $SCR WITH (FORCE)" > /dev/null 2>&1
made=0
for i in 1 2 3 4 5 6; do
  if "$PGS" psql -d postgres -c "CREATE DATABASE $SCR TEMPLATE $STAGE_DB OWNER vin_core" > /dev/null 2> "$L/create-scratch.err"; then made=1; break; fi
  sleep 20
done
if [ $made = 0 ]; then
  echo "template copy refused ($(tail -1 "$L/create-scratch.err" | cut -c1-120)); falling back to dump and restore"
  "$PGS" psql -d postgres -c "CREATE DATABASE $SCR OWNER vin_core" > /dev/null
  ( export PGPASSWORD=$SPW; pg_dump -Fc -h "$PG_SOCK" -p "$PG_PORT" -U postgres -d "$STAGE_DB" | pg_restore -h "$PG_SOCK" -p "$PG_PORT" -U postgres -d "$SCR" ) > "$L/restore.log" 2>&1
  made=1
fi
[ "$("$PGS" psql -d "$SCR" -At -c "select version from ops.contract where name = 'jobs'" 2>/dev/null)" = 1 ] && ok "scratch database $SCR is a copy with contract jobs = 1" || { bad "scratch database is not usable"; exit 1; }
for t in scrape_jobs users app_settings ai_assessments; do
  a=$(sdb -c "select count(*) from public.$t"); b=$("$PGS" psql -d "$SCR" -At -c "select count(*) from public.$t")
  [ "$a" = "$b" ] && ok "scratch $t has the same $a rows as the stage database" || bad "scratch $t has $b rows, stage $a"
done

head1 "5. database tests on the scratch database"
dbtest() { # name file
  ( cd "$CTX" && export P24_DB=$SCR && job node --test --test-reporter=spec "$2" ) > "$L/test-$1.log" 2>&1; rc=$?
  grep -E '^(ℹ|#) (tests|pass|fail)' "$L/test-$1.log" | tr '\n' ' '; echo
  grep -E '^\s*✔' "$L/test-$1.log" | sed 's/ ([0-9.]*ms)//; s/^\s*/   /' | cut -c1-170
  step_rc "$1" $rc
  [ $rc = 0 ] || { echo "-- failing output:"; grep -vE '^\s*(✔|▶)' "$L/test-$1.log" | head -100; }
}
dbtest "the scrape queue in the database" src/workers/test/queue.db.test.js
dbtest "the scheduler: leader lock, DAG runner, tick, retention, AI sweep" src/scheduler/test/scheduler.db.test.js

head1 "6. rollback of the migration (tested on the scratch database), then applied again"
RB=$P/rollback/P2.4.rollback-0100.sql
cp "$R/tools/ci/p24/rollback-0100.sql" "$RB" 2>/dev/null || cp "$P/tools/ci/p24/rollback-0100.sql" "$RB"
before=$("$PGS" psql -d "$SCR" -At -c "select count(*) from public.scrape_jobs")
"$PGS" psql -d "$SCR" -v ON_ERROR_STOP=1 -f "$RB" > "$L/rollback.log" 2>&1; rc=$?; tail -2 "$L/rollback.log" | sed 's/^/   /'; step_rc "rollback-0100.sql ran on the scratch database" $rc
[ "$("$PGS" psql -d "$SCR" -At -c "select count(*) from information_schema.columns where table_name = 'scrape_jobs'")" = 12 ] && ok "scrape_jobs is back to its 12 original columns" || bad "scrape_jobs does not have its original columns"
[ "$("$PGS" psql -d "$SCR" -At -c "select count(*) from public.scrape_jobs")" = "$before" ] && ok "no scrape_jobs row was lost by the rollback" || bad "rows lost by the rollback"
[ "$("$PGS" psql -d "$SCR" -At -c "select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'ops' and p.proname like 'scrape_%'")" = 0 ] && ok "no ops.scrape_* function is left" || bad "ops.scrape_* functions are left"
[ "$("$PGS" psql -d "$SCR" -At -c "select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'ops' and c.relname in ('pipeline_run','pipeline_step','scheduler_state','v_jobs_detail')")" = 0 ] && ok "no pipeline table, scheduler_state or v_jobs_detail is left" || bad "objects of 0100 are left"
[ "$("$PGS" psql -d "$SCR" -At -c "select count(*) from ops.v_jobs")" -ge 0 ] && ok "ops.v_jobs and ops.v_jobs_api still read (they never depended on the new columns)" || bad "old views broken"
( export PGHOST=127.0.0.1 PGPORT=$PG_PORT PGUSER=vin_core PGDATABASE=$SCR PGPASSWORD=$pgpw; cd "$CTX" && node dist/platform-db/cli.js apply ) > "$L/reapply.log" 2>&1; rc=$?; tail -2 "$L/reapply.log" | sed 's/^/   /'
grep -q 'applied=1 ' "$L/reapply.log" && ok "the runner applies 0100 again (1 file)" || bad "re-apply did not apply exactly one file"
[ "$("$PGS" psql -d "$SCR" -At -c "select version from ops.contract where name = 'jobs'")" = 1 ] && ok "contract jobs = 1 again" || bad "contract jobs missing after re-apply"
# the first database tests dirtied nothing that matters; re-run the queue tests quickly on the re-applied schema
dbtest "the scrape queue tests again, on the re-applied schema" src/workers/test/queue.db.test.js

head1 "7. the API with the scheduler OFF (stage default) on :3101"
bash "$API" start --port 3101 --db "$SCR" --scheduler false --ctx "$CTX"; rc=$?
step_rc "p24 API :3101 started (scratch database, scheduler off, loopback, role api)" $rc
[ $rc = 0 ] || exit 1
PID=$(cat "$RUN/p24-api-3101.pid")
tr '\0' '\n' < "/proc/$PID/environ" 2>/dev/null | grep -qx 'SCHEDULER_ENABLED=false' && ok "SCHEDULER_ENABLED=false in the process environment" || bad "scheduler flag not off"
ss -Hltn | awk '{print $4}' | grep -E '[:.]3101$' | grep -qv '^127\.0\.0\.1:' && bad "port 3101 listens beyond loopback" || ok "port 3101 listens on 127.0.0.1 only"
echo "API RSS after boot: $(awk '/VmRSS/{print int($2/1024)" MB"}' /proc/$PID/status)"
e2e() { # PHASE
  ( cd "$CTX" && export P24_DB=$SCR PHASE=$1 STAGE_BASE=http://127.0.0.1:3101 REPLICA_BASE=http://127.0.0.1:3102 \
      E2E_TOKEN_SCRAPE=$SCRAPE_TOKEN P24_API_SH=$API P24_RUN_DIR=$RUN P24_LOG_DIR=$L P24_CTX=$CTX \
      P24_PYTHON=$PYW P24_SCRAPERS=$SCRAPERS && job node src/scheduler/test/stage-e2e.js )
}
e2e api > "$L/e2e-api.log" 2>&1; rc=$?
cat "$L/e2e-api.log"
step_rc "stage-e2e api phase" $rc
bash "$API" stop --port 3101
port_bound 3101 && bad "port 3101 still bound" || ok "p24 API :3101 stopped"

head1 "8. two replicas with the scheduler ON: leader, pipelines, killed worker, failover, demo hold (takes about 8 minutes)"
bash "$API" start --port 3101 --db "$SCR" --scheduler true --tick-ms 3000 --ctx "$CTX"; rc1=$?
bash "$API" start --port 3102 --db "$SCR" --scheduler true --tick-ms 3000 --ctx "$CTX"; rc2=$?
step_rc "both replicas started with SCHEDULER_ENABLED=true" $(( rc1 + rc2 ))
if [ $((rc1 + rc2)) = 0 ]; then
  for port in 3101 3102; do echo "RSS :$port after boot: $(awk '/VmRSS/{print int($2/1024)" MB"}' /proc/"$(cat "$RUN/p24-api-$port.pid")"/status)"; done
  e2e sched > "$L/e2e-sched.log" 2>&1; rc=$?
  cat "$L/e2e-sched.log"
  step_rc "stage-e2e sched phase" $rc
  for port in 3101 3102; do
    pidfile_alive "$RUN/p24-api-$port.pid" && echo "RSS :$port at the end: $(awk '/VmRSS/{print int($2/1024)" MB"}' /proc/"$(cat "$RUN/p24-api-$port.pid")"/status)"
  done
fi
bash "$API" stop --port 3101; bash "$API" stop --port 3102
port_bound 3101 || port_bound 3102 && bad "a stage port is still bound after the stops" || ok "both replicas stopped; ports 3101 and 3102 are free"
n=$(grep -hE 'ERROR|Unhandled|UnhandledPromise' "$L"/api-3101.log "$L"/api-3102.log | grep -v 'SIGKILL' | wc -l)
echo "error lines in the two API logs: $n"
grep -hE 'ERROR|Unhandled' "$L"/api-3101.log "$L"/api-3102.log | sed -E 's#(postgres(ql)?://[^:/@ ]+:)[^@ ]*@#\1***@#g' | cut -c1-220 | sort | uniq -c | sort -rn | head -8 | sed 's/^/   log: /'

head1 "9. no secret in any log; the stage database holds no test data; live untouched"
leak=0
for s in "$JWT" "$pgpw" "$SCRAPE_TOKEN"; do
  for f in "$L"/*.log; do grep -qF -f <(printf %s "$s") "$f" 2>/dev/null && { leak=1; echo "secret value found in $f"; }; done
done
[ $leak = 0 ] && ok "no secret value in any log of this run" || bad "a secret value appears in a log"
[ "$(sdb -c "select count(*) from ops.scheduler_state")" = 0 ] && [ "$(sdb -c "select count(*) from ops.pipeline_run")" = 0 ] && ok "the stage database has no scheduler state and no pipeline run: the scheduler never ran against it" || bad "the stage database has scheduler rows"
[ "$(sdb -c "select count(*) from users where email like '%@p24-e2e.invalid'")" = 0 ] && ok "no throw-away user on the stage database" || bad "throw-away users on the stage database"
bash "$P/tools/stage/live-untouched.sh" > "$L/live-untouched.log" 2>&1; rc=$?; tail -3 "$L/live-untouched.log"; step_rc "live-untouched" $rc
echo "elapsed $(( $(date +%s) - T0 )) s"
pgpw=""; SPW=""; SCRAPE_TOKEN=""; JWT=""

echo
if [ "$FAIL" = 0 ]; then echo "P2.4: ALL GREEN"; exit 0; else echo "P2.4: FAILED"; exit 1; fi

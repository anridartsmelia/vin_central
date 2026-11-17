#!/usr/bin/env bash
# tools/ci/P2.2.sh - verification of P2.2 "Session and platform hardening", INCLUDING the integration step of Phase 2 (plan section 9): the Nest
# gateway, audit/ops/health, the job system and the Python app registered and running together. RUNS ON THE GPU HOST ONLY, through tools/ci-host.sh P2.2.
#
# Code under test: the release synced by `tools/sync-stage.sh --label p2int` (override: P22_LABEL), built in place by `tools/stage/stack.sh build`.
# Everything touches the STAGE cluster (127.0.0.1:5434), scratch databases p22i_* of that cluster, the stage ports 3101 3102 8199 and the test stub
# port 3194. The only requests that leave the stage: two read-only GETs of /api/auth/me to the live :3001 with a stage cookie (to prove the live API
# ignores it). No live write, restart, rebuild, database access, and NO request to the live Oracle :8110, Lab :8099 or monitor :8600.
#
#   1  dependencies and builds: npm ci from the committed lock (lock and package.json unchanged), nest build with every module registered, the web app
#      build, npm ci --omit=dev loads the compiled AppModule (what the Dockerfile ships), the access table drift check
#   2  unit and in-process tests of every Phase 2 package against the integrated build (auth, gateway, audit, ops, health, scheduler, platform-db) and
#      the three Python suites (server, vin, compute and workers)
#   3  the API alone on :3101 (the original P2.2 checks): service tokens, cookie session, CSRF, throttle, body limits, disabled user, replica on :3102,
#      the legacy worker-token flag; then boot variants: DB_MIGRATE=true (the platform migrations are idempotent at boot) and two replicas with the
#      scheduler ON on a scratch database: one leader
#   4  THE STACK: tools/stage/up.sh starts Nest (web + gateway), the merged Python app, the estimate and batch workers and the tailer; checks of the
#      processes; apps/backend/test/stage-integration.js through :3101 for every role; contracts validated; P2.1's python phase (31 baseline routes
#      through the signed assertion path, stale-on-error cache) against the same stack; headless chromium against the real door
#   5  tools/stage/down.sh stops everything; the scaffold is restored (up.sh --infra-only)
#   6  no legacy row changed, no secret in any log, live untouched
# No credential is printed: passwords and tokens are read from the mode-600 env files into variables and reach children through their environment only.
SCRIPT=ci-p22
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
LABEL=${P22_LABEL:-p2int}
R=${P22_RELEASE:-$P/releases/$LABEL/platform}
export STAGE_RELEASE=$R
CTX=$R/apps/backend
WEBAPP=$R/apps/frontend-next
PROD=$P/scratch/p22-ctx-prod
WEB=$P/scratch/p22-web
OUT=$LOGS/p22i
PGS=$P/tools/stage/pg-stage.sh
API=$P/tools/stage/api.sh
STACK=$P/tools/stage/stack.sh
SCRATCHDB=p22i_scratch
FAIL=0
T0=$(date +%s)
ok()   { echo "ok:   $*"; }
bad()  { echo "FAIL: $*"; FAIL=1; }
head1() { echo; echo "== $*"; }
step_rc() { if [ "$2" = 0 ]; then ok "$1"; else bad "$1 (exit $2)"; fi; }

export VIN_STAGE=1 VIN_PLATFORM_ROLE=batch
job() { if command -v taskset >/dev/null 2>&1 && [ "$(nproc --all)" -ge 40 ]; then nice -n 10 taskset -c 8-39 "$@"; else nice -n 10 "$@"; fi; }
mkdir -p "$OUT" "$LOGS"

head1 "0. preconditions"
[ -f "$CTX/package.json" ] || { echo "no release at $R (laptop: tools/sync-stage.sh --label $LABEL)"; exit 2; }
for f in "$API" "$STACK" "$P/tools/stage/gateway-mode.sh" "$P/tools/stage/up.sh" "$P/tools/stage/down.sh" "$P/tools/ci/p22/integration.sh" "$P/tools/ci/p22/models-ctl.sh" "$P/tools/ci/p22/validate-contract.py"; do
  [ -f "$f" ] || { echo "missing $f (laptop: tools/sync-stage.sh --tools stage ci)"; exit 2; }
done
"$PGS" status > /dev/null 2>&1 || { echo "the stage cluster is not running (tools/stage/up.sh --infra-only)"; exit 2; }
pidfile_alive "$RUN/memguard.pid" || { echo "the memory guard is not running (tools/stage/up.sh --infra-only)"; exit 2; }
bash "$STACK" stop > "$OUT/pre-stop.log" 2>&1
bash "$API" stop --port 3101 > /dev/null 2>&1; bash "$API" stop --port 3102 > /dev/null 2>&1
av=$(mem_avail_mb); echo "MemAvailable ${av} MB"
[ "$av" -ge 20000 ] || { echo "not enough free memory (the start gate wants 20 GB; memguard stops stage jobs below 12 GB)"; exit 2; }
echo "release: $(cat "$R/.release-info" 2>/dev/null)"
echo "node $(node -v), npm $(npm -v)"
for p in 3101 3102 8199 3194; do port_bound "$p" && { echo "port $p is already bound (by pid $(port_pids "$p" | tr '\n' ' ')); stop it first"; exit 2; }; done
PGENV=$ENVDIR/stage-pg.env
pgpw=$(envget "$PGENV" STAGE_PG_VIN_CORE_PASSWORD) || { echo "cannot read the vin_core stage password"; exit 2; }
SCRAPE_TOKEN=$(envget "$ENVDIR/stage-service-tokens.env" SERVICE_TOKEN_WORKER_SCRAPE) || exit 2
MODELS_TOKEN=$(envget "$ENVDIR/stage-service-tokens.env" SERVICE_TOKEN_MODELS_API) || exit 2
BATCH_TOKEN=$(envget "$ENVDIR/stage-service-tokens.env" SERVICE_TOKEN_WORKER_BATCH) || exit 2
GPU_TOKEN=$(envget "$ENVDIR/stage-service-tokens.env" SERVICE_TOKEN_WORKER_GPU) || exit 2
LEGACY_TOKEN=$(envget "$ENVDIR/stage-api.env" WORKER_TOKEN) || exit 2
JWT=$(envget "$ENVDIR/stage-api.env" JWT_SECRET) || exit 2
TRUSTED=$(envget "$ENVDIR/stage-models.env" PYTHON_TRUSTED_KEYS) || exit 2     # PUBLIC keys
echo "secrets read from the 600 files: yes (lengths only: scrape ${#SCRAPE_TOKEN}, models ${#MODELS_TOKEN}, legacy ${#LEGACY_TOKEN})"
cleanup() {
  bash "$STACK" stop > /dev/null 2>&1
  bash "$API" stop --port 3101 > /dev/null 2>&1; bash "$API" stop --port 3102 > /dev/null 2>&1
  "$PGS" psql -d postgres -c "DROP DATABASE IF EXISTS $SCRATCHDB WITH (FORCE)" > /dev/null 2>&1
  rm -f "$P/scratch/p22-create-test.env" "$P/scratch/p22-manifest-"* "$P/scratch/p29/real-creds.json" 2>/dev/null
}
trap cleanup EXIT

manifest() { "$PGS" psql -d "$STAGE_DB" -At -F $'\t' -c "SET TimeZone='UTC'" -c "SET DateStyle='ISO, MDY'" -f "$P/tools/backup/manifest.sql" 2>/dev/null | grep -E '^public\.' | sort > "$1"; }
MB=$P/scratch/p22-manifest-before; MA=$P/scratch/p22-manifest-after
manifest "$MB"; echo "legacy manifest before: $(wc -l < "$MB") tables, $(awk -F'\t' '{s+=$2} END {print s+0}' "$MB") rows"

# ================================================================================================================================== 1
head1 "1. dependencies and builds: the committed lock, nest build with every module, the web build, the production install"
sum0=$(cd "$CTX" && sha256sum package.json package-lock.json | tr '\n' ' ')
if [ "${P22_SKIP_BUILD:-0}" = 1 ]; then
  echo "SKIPPED (P22_SKIP_BUILD=1): using the build already in $CTX and $WEBAPP"
else
  rm -rf "$CTX/node_modules" "$CTX/dist" "$WEBAPP/node_modules" "$WEBAPP/dist"
  t=$(date +%s); bash "$STACK" build "$LABEL" > "$OUT/build.log" 2>&1; rc=$?
  cat "$OUT/build.log" | grep -E 'built in|done|FAIL' | sed 's/^/   /'
  step_rc "tools/stage/stack.sh build: npm ci + nest build of the backend and npm ci + vite build of the web app, from clean, in $(( $(date +%s) - t )) s" $rc
  [ $rc = 0 ] || { tail -30 "$OUT/build.log"; exit 1; }
fi
sum1=$(cd "$CTX" && sha256sum package.json package-lock.json | tr '\n' ' ')
[ "$sum0" = "$sum1" ] && ok "npm ci changed neither package.json nor package-lock.json (the lock matches package.json)" || bad "package.json or the lock changed during the build"
for d in @nestjs/serve-static @nestjs/throttler cookie-parser @types/cookie-parser; do
  v=$(cd "$CTX" && node -p "require('$d/package.json').version" 2>/dev/null); [ -n "$v" ] && ok "installed $d $v" || bad "$d is not installed"
done
node -e '
  const p = require(process.argv[1] + "/package.json");
  const need = { dependencies: ["@nestjs/serve-static", "@nestjs/throttler", "cookie-parser"], devDependencies: ["@types/cookie-parser"] };
  let bad = 0;
  for (const [sec, names] of Object.entries(need)) for (const n of names) if (!p[sec] || !p[sec][n]) { console.log("missing " + n + " in " + sec); bad++; }
  process.exit(bad);' "$CTX"; step_rc "package.json lists every Phase 2 dependency (no package was added by the Wave B packages, the gateway uses node:http)" $?
for f in main.js app.module.js auth/service-clients.cli.js auth/csrf.guard.js common/exception.filter.js common/configure-app.js common/web-static.js platform-db/cli.js \
         platform-db/platform-db.module.js gateway/gateway.module.js gateway/gateway.routes.json audit/audit.module.js ops/ops.module.js health/health.module.js scheduler/scheduler.module.js \
         workers/jobs.controller.js health/json-logger.js; do
  [ -f "$CTX/dist/$f" ] || bad "dist/$f is missing"
done
[ -f "$CTX/dist/platform-db/sql/ops/0100_jobs_scheduler.sql" ] && ok "dist carries the SQL assets including ops/0100" || bad "SQL assets missing from dist"
grep -q "GatewayModule" "$CTX/dist/app.module.js" && grep -q "SchedulerModule" "$CTX/dist/app.module.js" && grep -q "AuditModule" "$CTX/dist/app.module.js" && grep -q "HealthModule" "$CTX/dist/app.module.js" && grep -q "OpsModule" "$CTX/dist/app.module.js" && grep -q "PlatformDbModule" "$CTX/dist/app.module.js" \
  && ok "the compiled AppModule registers PlatformDb, Audit, Ops, Health, Gateway and Scheduler" || bad "a Phase 2 module is not registered in the compiled AppModule"
( cd "$CTX" && node scripts/gen-access.js --check ) > "$OUT/gen-access.log" 2>&1; step_rc "scripts/gen-access.js --check: the gateway table and the web menu file equal route-policy.json" $?
[ -f "$WEBAPP/dist/index.html" ] && ok "the web app is built ($(du -sh "$WEBAPP/dist" | cut -f1), entry $(ls "$WEBAPP"/dist/assets/index-*.js 2>/dev/null | head -1 | xargs -r gzip -c | wc -c) bytes gzip)" || bad "no apps/frontend-next/dist/index.html"
echo "-- production install (what the runtime image ships)"
mkdir -p "$PROD"
rsync -a --delete --include='/package.json' --include='/package-lock.json' --exclude='*' "$CTX/" "$PROD/"
rm -rf "$PROD/node_modules" "$PROD/dist"
( cd "$PROD" && job npm ci --omit=dev --no-audit --no-fund --loglevel=error ) > "$OUT/npm-ci-prod.log" 2>&1; step_rc "npm ci --omit=dev" $?
rm -rf "$PROD/dist"; cp -r "$CTX/dist" "$PROD/dist"
( cd "$PROD" && node -e '
  for (const m of ["@nestjs/serve-static", "@nestjs/throttler", "cookie-parser"]) require(m);
  const { AppModule } = require("./dist/app.module");
  for (const m of ["gateway/gateway.module", "audit/audit.module", "ops/ops.module", "health/health.module", "scheduler/scheduler.module", "platform-db/platform-db.module"]) require("./dist/" + m);
  require("./dist/common/configure-app"); require("./dist/auth/service-clients.cli");
  console.log("production install loads the new packages, the compiled AppModule and every Phase 2 module (" + typeof AppModule + ")");' ); step_rc "the production install runs the compiled AppModule with every Phase 2 module (no dev-only package needed)" $?
( cd "$PROD" && ls node_modules/@types 2>/dev/null | grep -q cookie-parser ) && bad "a @types package leaked into the production install" || ok "no @types package in the production install"

# ================================================================================================================================== 2
head1 "2. unit and in-process tests of every Phase 2 package against the integrated build"
nt=0
run_node_test() { # file [ENV=VALUE...]
  local f=$1; shift
  local n; n=$(echo "$f" | tr '/' '-' | sed 's/\.test\.js$//; s/^src-//')
  ( cd "$CTX" && env "$@" nice -n 10 node --test --test-reporter=spec "$f" ) > "$OUT/test-$n.log" 2>&1; local rc=$?
  local line; line=$(grep -E '^(ℹ|#) (tests|pass|fail)' "$OUT/test-$n.log" | tr '\n' ' ')
  nt=$((nt+1))
  if [ $rc = 0 ]; then ok "$f  $line"; else bad "$f  $line (exit $rc)"; grep -vE '^\s*(✔|▶)' "$OUT/test-$n.log" | head -40; fi
}
POL=$R/docs/contracts/route-policy.json
for f in auth/test/unit auth/test/app auth/test/static; do run_node_test "src/$f.test.js" X=1; done
for f in gateway/test/unit gateway/test/app gateway/test/flow; do run_node_test "src/$f.test.js" POLICY_JSON="$POL"; done
run_node_test src/audit/test/unit.test.js X=1
run_node_test src/audit/test/policy.test.js ROUTE_POLICY="$POL"
run_node_test src/ops/test/unit.test.js X=1
run_node_test src/health/test/unit.test.js X=1
run_node_test src/health/test/wiring.test.js X=1
run_node_test src/scheduler/test/unit.test.js X=1
run_node_test src/platform-db/test/unit.test.js X=1
echo "node test files run: $nt"
echo "-- Python (venv-models, the staged library, the release's apps/models)"
for s in p26 p27 p28; do
  P26_LABEL=$LABEL P27_LABEL=$LABEL P28_LABEL=$LABEL bash "$P/tools/ci/$s/unit.sh" > "$OUT/py-$s.log" 2>&1; rc=$?
  echo "   $s: $(grep -E '^Ran [0-9]+ tests' "$OUT/py-$s.log" | tr '\n' ' ') $(grep -E '^(OK|FAILED)' "$OUT/py-$s.log" | tail -1)"
  step_rc "Python unit suite $s (tools/ci/$s/unit.sh on the integrated release)" $rc
  [ $rc = 0 ] || grep -E 'FAIL|ERROR|Error' "$OUT/py-$s.log" | head -20
done
grep -q "test_vin_pricer" "$OUT/py-p28.log" && ok "the vin pricer join (compute/vin_pricer.py) is among the compute tests" || bad "tests.compute.test_vin_pricer did not run"

# ================================================================================================================================== 3
head1 "3. the API alone on :3101 (tools/stage/api.sh, stage database, loopback, role api): the P2.2 checks on the integrated build"
runcli() {
  ( cd "$CTX" && export PGHOST=127.0.0.1 PGPORT=$PG_PORT PGUSER=vin_core PGDATABASE=$STAGE_DB PGPASSWORD=$pgpw && node dist/auth/service-clients.cli.js "$@" )
}
seedcli() { # seedcli all|short
  ( cd "$CTX" && export PGHOST=127.0.0.1 PGPORT=$PG_PORT PGUSER=vin_core PGDATABASE=$STAGE_DB PGPASSWORD=$pgpw
    if [ "$1" = short ]; then export SERVICE_TOKEN_MODELS_API=short
    else export SERVICE_TOKEN_MODELS_API=$MODELS_TOKEN SERVICE_TOKEN_WORKER_BATCH=$BATCH_TOKEN SERVICE_TOKEN_WORKER_GPU=$GPU_TOKEN SERVICE_TOKEN_WORKER_SCRAPE=$SCRAPE_TOKEN; fi
    node dist/auth/service-clients.cli.js seed-from-env )
}
seedcli short > "$OUT/cli-short.log" 2>&1; rc=$?
[ $rc = 1 ] && grep -q 'shorter than 32' "$OUT/cli-short.log" && ok "a token shorter than 32 characters is refused before the database is touched" || bad "short token not refused (exit $rc)"
seedcli all > "$OUT/cli-seed1.log" 2>&1; rc=$?
sed 's/^/   /' "$OUT/cli-seed1.log"; step_rc "seed-from-env, first run" $rc
seedcli all > "$OUT/cli-seed2.log" 2>&1; rc=$?
step_rc "seed-from-env, second run (idempotent)" $rc
n=$("$PGS" psql -d "$STAGE_DB" -At -c "select count(*) from ops.service_client where name in ('models-api','worker-batch','worker-gpu','worker-scrape')")
[ "$n" = 4 ] && ok "four client classes in ops.service_client" || bad "expected 4 rows, found $n"
n=$("$PGS" psql -d "$STAGE_DB" -At -c "select count(*) from ops.service_client where rotated_at is not null and name in ('models-api','worker-batch','worker-gpu','worker-scrape')")
[ "$n" = 0 ] && ok "re-seeding the same tokens did not mark them rotated" || bad "rotated_at set on $n row(s) by an idempotent seed"
for pair in "worker-scrape:$SCRAPE_TOKEN" "models-api:$MODELS_TOKEN" "worker-batch:$BATCH_TOKEN" "worker-gpu:$GPU_TOKEN"; do
  name=${pair%%:*}; tok=${pair#*:}
  want=$(printf %s "$tok" | sha256sum | cut -d' ' -f1)
  have=$("$PGS" psql -d "$STAGE_DB" -At -c "select token_sha256 from ops.service_client where name='$name'")
  [ "$want" = "$have" ] && [ "$have" != "$tok" ] && ok "$name: the table holds the SHA-256 of the token" || bad "$name: stored digest differs from the SHA-256 of the env token"
done
"$PGS" psql -d "$STAGE_DB" -At -F ' | ' -c "select name, scopes, capabilities, queues, is_active from ops.service_client order by name" | sed 's/^/   /'
runcli list > "$OUT/cli-list.log" 2>&1; step_rc "list" $?
leak=0
for tok in "$SCRAPE_TOKEN" "$MODELS_TOKEN" "$BATCH_TOKEN" "$GPU_TOKEN" "$LEGACY_TOKEN"; do
  for f in "$OUT"/cli-*.log; do grep -qF -f <(printf %s "$tok") "$f" && leak=1; done
done
[ $leak = 0 ] && ok "no token value appears in any CLI output" || bad "a token value appeared in CLI output"
rm -f "$P/scratch/p22-create-test.env"
runcli create p22-create-test --scopes worker:claim --capabilities scrape.copart --queues scrape --expires-days 1 --out "$P/scratch/p22-create-test.env" > "$OUT/cli-create.log" 2>&1; rc=$?
step_rc "create mints a token into a file" $rc
[ "$(stat -c %a "$P/scratch/p22-create-test.env" 2>/dev/null)" = 600 ] && ok "the token file is mode 600" || bad "token file mode is not 600"
ctok=$(sed -n 's/^SERVICE_TOKEN=//p' "$P/scratch/p22-create-test.env")
have=$("$PGS" psql -d "$STAGE_DB" -At -c "select token_sha256 from ops.service_client where name='p22-create-test'")
[ "$(printf %s "$ctok" | sha256sum | cut -d' ' -f1)" = "$have" ] && ok "create stored the hash of the file's token" || bad "create stored a different digest"
grep -qF -f <(printf %s "$ctok") "$OUT/cli-create.log" && bad "create printed the token" || ok "create did not print the token"
runcli create p22-create-test --scopes worker:claim --out "$P/scratch/p22-create-test.env" > /dev/null 2>&1; [ $? != 0 ] && ok "create refuses to overwrite the token file" || bad "create overwrote an existing file"
runcli create p22-bad-scope --scopes worker.claim --out "$P/scratch/p22-create-bad.env" > /dev/null 2>&1; [ $? != 0 ] && [ ! -f "$P/scratch/p22-create-bad.env" ] && ok "create refuses an unknown scope and writes no file" || bad "unknown scope accepted"
runcli revoke p22-create-test > /dev/null 2>&1
[ "$("$PGS" psql -d "$STAGE_DB" -At -c "select is_active from ops.service_client where name='p22-create-test'")" = f ] && ok "revoke sets is_active = false" || bad "revoke did not take effect"
"$PGS" psql -d "$STAGE_DB" -At -c "delete from ops.service_client where name = 'p22-create-test'" > /dev/null
rm -f "$P/scratch/p22-create-test.env"
ctok=""

rm -rf "$WEB"; mkdir -p "$WEB/assets"
printf '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>p22 fixture</title></head><body><div id="root">P2.2 FIXTURE (the real web build is P2.9)</div></body></html>\n' > "$WEB/index.html"
printf 'console.log("p22 fixture asset");\n' > "$WEB/assets/index-abc123.js"
printf 'window.__API_BASE__ = "/api";\n' > "$WEB/config.js"
bash "$API" start --port 3101 --web "$WEB" --legacy false --ctx "$CTX"; rc=$?
step_rc "tools/stage/api.sh start --port 3101 (stage database, loopback, role api, the integrated build)" $rc
[ $rc = 0 ] || exit 1
PID=$(cat "$RUN/api-3101.pid")
env_has() { tr '\0' '\n' < "/proc/$PID/environ" 2>/dev/null | grep -qx "$1"; }
env_has VIN_PLATFORM_ROLE=api && env_has VIN_STAGE=1 && ok "the process carries VIN_PLATFORM_ROLE=api and VIN_STAGE=1" || bad "role markers missing on the API process"
env_has "GATEWAY_ROUTES_FILE=$RUN/gateway.routes.json" && ok "the API reads the STAGE route table ($RUN/gateway.routes.json), not the shipped day-1 table that names live services" || bad "GATEWAY_ROUTES_FILE is not the stage table"
ss -Hltn | awk '{print $4}' | grep -E '[:.]3101$' | grep -qv '^127\.0\.0\.1:' && bad "port 3101 listens beyond loopback" || ok "port 3101 listens on 127.0.0.1 only"
remote=$(ss -Htnp state established 2>/dev/null | grep "pid=$PID," | awk '{print $4}' | sed 's/.*://' | sort -u | tr '\n' ' ')
echo "established connections of the API: remote ports ${remote:-none}"
case " $remote " in *" 5432 "*) bad "the stage API holds a connection to the LIVE Postgres :5432";; *) ok "the stage API holds no connection to the live Postgres (:5432)";; esac
echo "API RSS after boot: $(awk '/VmRSS/{print int($2/1024)" MB"}' /proc/$PID/status)"
e2e() { # e2e PHASE
  ( cd "$CTX" && export PGHOST=127.0.0.1 PGPORT=$PG_PORT PGUSER=vin_core PGDATABASE=$STAGE_DB PGPASSWORD=$pgpw \
      STAGE_BASE=http://127.0.0.1:3101 LIVE_BASE=${LIVE_BASE-http://127.0.0.1:3001} PHASE=$1 EXPECT_WEB=${EXPECT_WEB:-1} REPLICA_BASE=${REPLICA_BASE:-} \
      E2E_TOKEN_SCRAPE=$SCRAPE_TOKEN E2E_TOKEN_MODELS=$MODELS_TOKEN E2E_LEGACY_TOKEN=$LEGACY_TOKEN && job node src/auth/test/stage-e2e.js )
}
e2e main > "$OUT/e2e-main.log" 2>&1; rc=$?
cat "$OUT/e2e-main.log"
step_rc "stage-e2e main phase" $rc
echo "-- API log: secrets, errors"
leak=0
for s in "$JWT" "$pgpw" "$SCRAPE_TOKEN" "$LEGACY_TOKEN"; do
  grep -qF -f <(printf %s "$s") "$LOGS/stage-api-3101.log" && leak=1
done
[ "${leak:-0}" = 0 ] && ok "no secret value in the API log" || bad "a secret value appears in the API log"
grep -E 'ERROR|Error:|Unhandled' "$LOGS/stage-api-3101.log" | sed -E 's#(postgres(ql)?://[^:/@ ]+:)[^@ ]*@#\1***@#g' | tail -5 | cut -c1-200 | sed 's/^/   log: /'
echo "API RSS after the run: $(awk '/VmRSS/{print int($2/1024)" MB"}' /proc/$PID/status)"

head1 "3b. a second replica on :3102: sessions are portable and a disable reaches it within 10 s"
bash "$API" start --port 3102 --legacy false --ctx "$CTX"; rc=$?
step_rc "tools/stage/api.sh start --port 3102" $rc
if [ $rc = 0 ]; then
  REPLICA_BASE=http://127.0.0.1:3102 LIVE_BASE= EXPECT_WEB=0 e2e replica > "$OUT/e2e-replica.log" 2>&1; rc=$?
  cat "$OUT/e2e-replica.log"
  step_rc "stage-e2e replica phase" $rc
fi
bash "$API" stop --port 3102
port_bound 3102 && bad "port 3102 is still bound after the stop" || ok "replica on :3102 stopped"

head1 "3c. restart with WORKER_TOKEN_LEGACY=true"
bash "$API" stop --port 3101; bash "$API" start --port 3101 --web "$WEB" --legacy true --ctx "$CTX"; rc=$?
step_rc "restart with the legacy flag on" $rc
[ $rc = 0 ] || exit 1
LIVE_BASE= e2e legacy > "$OUT/e2e-legacy.log" 2>&1; rc=$?
cat "$OUT/e2e-legacy.log"
step_rc "stage-e2e legacy phase" $rc
bash "$API" stop --port 3101
port_bound 3101 && bad "port 3101 is still bound after the stop" || ok "stage API stopped; port 3101 is free again"

head1 "3d. boot variants on a SCRATCH database ($SCRATCHDB, a copy of the stage database): DB_MIGRATE=true, and two replicas with the scheduler ON"
made=0
for i in 1 2 3 4 5; do
  if "$PGS" psql -d postgres -c "CREATE DATABASE $SCRATCHDB TEMPLATE $STAGE_DB OWNER vin_core" > /dev/null 2> "$OUT/create-scratch.err"; then made=1; break; fi
  sleep 3
done
if [ $made = 0 ]; then bad "could not create the scratch database ($(tail -1 "$OUT/create-scratch.err" | cut -c1-140))"; else
  ok "scratch database $SCRATCHDB created from $STAGE_DB"
  : > "$LOGS/stage-api-3101.log"; : > "$LOGS/stage-api-3102.log"
  bash "$API" start --port 3101 --ctx "$CTX" --db "$SCRATCHDB" --migrate true --scheduler true > "$OUT/boot-migrate.log" 2>&1; rc=$?
  step_rc "boot with DB_MIGRATE=true and the scheduler on (scratch database)" $rc
  if [ $rc = 0 ]; then
    grep -E 'PlatformDb|migrat' "$LOGS/stage-api-3101.log" | cut -c1-200 | head -6 | sed 's/^/   log: /'
    grep -qE 'applied 0|0 pending|up to date|nothing to apply|applied=0' "$LOGS/stage-api-3101.log" && ok "the platform migrations ran at boot and had nothing to apply (idempotent on a migrated database)" || echo "note: no 'nothing to apply' line found; the checks below decide"
    rdy=$(curl -s --max-time 5 http://127.0.0.1:3101/api/health/ready); echo "   ready: $rdy"
    echo "$rdy" | grep -q '"migrations":true' && ok "/api/health/ready: migrations true" || bad "ready does not say migrations true"
    bash "$API" start --port 3102 --ctx "$CTX" --db "$SCRATCHDB" --scheduler true > "$OUT/boot-replica.log" 2>&1; rc=$?
    step_rc "second replica :3102 with the scheduler on" $rc
    sleep 16
    lead=$(cat "$LOGS/stage-api-3101.log" "$LOGS/stage-api-3102.log" | grep -c 'is now the scheduler leader')
    [ "$lead" = 1 ] && ok "two replicas, the scheduler on in both: exactly ONE 'is now the scheduler leader' line" || bad "expected one leader election line, found $lead"
    holders=$("$PGS" psql -d "$SCRATCHDB" -At -c "select count(*) from pg_locks l join pg_stat_activity a using (pid) where l.locktype = 'advisory' and l.granted and a.datname = '$SCRATCHDB'")
    [ "$holders" = 1 ] && ok "one advisory-lock holder in the database" || bad "advisory-lock holders: $holders"
    "$PGS" psql -d "$SCRATCHDB" -At -F ' | ' -c "select name, detail->>'instance', last_run_at is not null as ran from ops.scheduler_state order by name" | sed 's/^/   scheduler_state: /'
  fi
  bash "$API" stop --port 3102; bash "$API" stop --port 3101
  "$PGS" psql -d postgres -c "DROP DATABASE IF EXISTS $SCRATCHDB WITH (FORCE)" > /dev/null 2>&1 && ok "scratch database dropped" || bad "could not drop the scratch database"
fi
port_bound 3101 && bad "port 3101 is still bound" || ok "ports 3101 and 3102 are free before the stack starts"

# ================================================================================================================================== 4
head1 "4. THE STACK: tools/stage/up.sh (Nest + web + gateway, the Python app, estimate and batch workers, tailer)"
if [ "${P22_SKIP_STACK:-0}" = 1 ]; then echo "SKIPPED (P22_SKIP_STACK=1)"; else
mv -f "$LOGS/stage-api-3101.log" "$LOGS/stage-api-3101.log.prev" 2>/dev/null
rm -f "$RUN/gateway.routes.json"          # the stack must create the stage table itself
# the answer cache is regenerable: empty it so that the golden Camry and the other cars are really priced by the estimate worker in this run, not served from an earlier one
"$PGS" psql -d "$STAGE_DB" -At -c "DELETE FROM models.estimate_cache" 2>&1 | sed 's/^/   estimate_cache: /'
t=$(date +%s)
bash "$P/tools/stage/down.sh" --keep-pg > "$OUT/down-before.log" 2>&1
bash "$P/tools/stage/up.sh" > "$OUT/up.log" 2>&1; rc=$?
grep -E ' up |ready|FAIL|REFUSED' "$OUT/up.log" | cut -c1-200 | sed 's/^/   /'
step_rc "tools/stage/up.sh started the whole stack in $(( $(date +%s) - t )) s" $rc
[ $rc = 0 ] || { tail -30 "$OUT/up.log"; exit 1; }
[ -f "$RUN/gateway.routes.json" ] && bash "$P/tools/stage/gateway-mode.sh" show | sed 's/^/   /'
bash "$P/tools/stage/gateway-mode.sh" show | grep -q 'models' && [ "$(bash "$P/tools/stage/gateway-mode.sh" show | grep -c -- '-> models')" = 3 ] && ok "the gateway table in force: every family -> the merged Python app" || bad "the stage gateway table is not in models mode"
expect_proc() { # name pidfile role
  local pf=$2 pid role
  pidfile_alive "$pf" || { bad "$1 is not running ($pf)"; return; }
  pid=$(cat "$pf"); role=$(tr '\0' '\n' < "/proc/$pid/environ" | sed -n 's/^VIN_PLATFORM_ROLE=//p')
  tr '\0' '\n' < "/proc/$pid/environ" | grep -qx 'VIN_STAGE=1' && [ "$role" = "$3" ] && ok "$1: pid $pid, VIN_STAGE=1, VIN_PLATFORM_ROLE=$role, RSS $(awk '/VmRSS/{print int($2/1024)" MB"}' /proc/$pid/status), nice $(ps -o ni= -p "$pid" | tr -d ' ')" || bad "$1: markers missing (role '$role')"
}
expect_proc "Nest :3101" "$RUN/api-3101.pid" api
expect_proc "Python app :8199" "$RUN/stack-models.pid" api
expect_proc "estimate worker" "$RUN/stack-estimate-1.pid" estimate
expect_proc "batch worker" "$RUN/stack-batch-1.pid" batch
expect_proc "tailer" "$RUN/stack-tailer-1.pid" tailer
for p in 3101 8199; do
  ss -Hltn | awk '{print $4}' | grep -E "[:.]$p\$" | grep -qv '^127\.0\.0\.1:' && bad "port $p listens beyond loopback" || ok "port $p listens on 127.0.0.1 only"
done
pids0=$(cat "$RUN"/api-3101.pid "$RUN"/stack-*.pid | sort | tr '\n' ' ')
bash "$P/tools/stage/up.sh" > "$OUT/up-again.log" 2>&1; rc=$?
pids1=$(cat "$RUN"/api-3101.pid "$RUN"/stack-*.pid | sort | tr '\n' ' ')
[ $rc = 0 ] && [ "$pids0" = "$pids1" ] && ok "up.sh is idempotent: a second run changes no process" || bad "a second up.sh changed the process set or failed (exit $rc)"
bash "$P/tools/stage/gateway-mode.sh" legacy > "$OUT/legacy-refused.log" 2>&1; rc=$?
[ $rc != 0 ] && grep -q 'REFUSED' "$OUT/legacy-refused.log" && ok "gateway-mode.sh legacy (the live services) is REFUSED without ALLOW_LIVE_LEGACY_READS=1" || bad "the live legacy table was not refused"
bash "$P/tools/stage/gateway-mode.sh" show | grep -c -- '-> models' | grep -qx 3 && ok "and the table in force is still models mode" || bad "the refused call changed the table"
curl -fsS --max-time 5 http://127.0.0.1:8199/readyz | grep -q '"status":"ready"' && ok "the Python app's /readyz says ready" || bad "the Python app is not ready"
nestpid=$(cat "$RUN/api-3101.pid")
echo "   figures: Nest RSS $(awk '/VmRSS/{print int($2/1024)" MB"}' /proc/$nestpid/status), Python app RSS $(awk '/VmRSS/{print int($2/1024)" MB"}' /proc/$(cat "$RUN/stack-models.pid")/status), MemAvailable $(mem_avail_mb) MB"
grep -E '"msg":"(compat_installed|vin_router_mounted|compute_installed|vin_pricer_installed)"' "$LOGS/stack-models.log" | tail -4 | sed -E 's/.*"msg":"([a-z_]+)".*/   python log: \1/'
for ev in compat_installed vin_router_mounted compute_installed vin_pricer_installed; do
  grep -q "\"msg\":\"$ev\"" "$LOGS/stack-models.log" && ok "the Python app logged $ev" || bad "the Python app did not log $ev"
done

echo "-- apps/backend/test/stage-integration.js through the door"
mkdir -p "$OUT/integration"
bash "$P/tools/ci/p22/integration.sh" "$OUT/integration" > "$OUT/integration.log" 2>&1; rc=$?
cat "$OUT/integration.log"
step_rc "stage-integration (every role through :3101)" $rc

echo "-- apps/backend/test/stage-review-fixes.js through the door (Phase 2 review fixes: role gates, superadmin rule, session end on password change, issuer, login audit, HEAD audit, 50 MB parser, headers, job result_url)"
bash "$P/tools/ci/p22/integration.sh" "$OUT/integration" stage-review-fixes.js > "$OUT/review-fixes.log" 2>&1; rc=$?
cat "$OUT/review-fixes.log"
step_rc "stage-review-fixes (the Phase 2 review findings, through :3101)" $rc

echo "-- the answers captured above, validated against docs/contracts/schemas"
"$P/venv-models/bin/python" "$P/tools/ci/p22/validate-contract.py" "$R/docs/contracts/schemas" \
  job-accepted.schema.json="$OUT/integration/202-pending.json" job-status.schema.json="$OUT/integration/job-status.json" job-status.schema.json="$OUT/integration/job-status-done.json" \
  error.schema.json="$OUT/integration/error-403.json" error.schema.json="$OUT/integration/audit-failclosed.json" vin-answer.schema.json="$OUT/integration/vin-answer.json" \
  > "$OUT/contracts.log" 2>&1; rc=$?
sed 's/^/   /' "$OUT/contracts.log"; step_rc "the captured 202, job status, error and VIN answer bodies are valid against the contract schemas" $rc

echo "-- P2.1's python phase against THIS stack: 31 baseline routes through the signed assertion path, the ops pages, the catalog served from cache while Python is stopped"
if [ "${P22_SKIP_PARITY:-0}" = 1 ]; then echo "SKIPPED (P22_SKIP_PARITY=1)"; else
mkdir -p "$OUT/python"
PYLOG0=$(wc -l < "$LOGS/stack-models.log")
( cd "$CTX" && export PGHOST=127.0.0.1 PGPORT=$PG_PORT PGUSER=vin_core PGDATABASE=$STAGE_DB PGPASSWORD=$pgpw \
    STAGE_BASE=http://127.0.0.1:3101 PHASE=python ROUTES_FILE=$RUN/gateway.routes.json BASELINE_DIR=$P/baseline BASELINE_TOOLS=$R/tools/baseline PARITY_OUT=$OUT/python \
    E2E_TRUSTED_KEYS=$TRUSTED APP_SH=$P/tools/ci/p22/models-ctl.sh PACE_MS=150 && job node src/gateway/test/stage-e2e.js ) > "$OUT/e2e-python.log" 2>&1; rc=$?
cat "$OUT/e2e-python.log"
step_rc "P2.1 stage-e2e python phase on the integrated stack" $rc
python3 "$R/tools/baseline/compare.py" compare "$P/baseline" "$OUT/python" > "$OUT/compare-python.log" 2>&1; rc=$?
sed 's/^/   /' "$OUT/compare-python.log" | head -30
step_rc "compare.py: the routes through the door equal the P0.7 baseline" $rc
grep -q '^RESULT: UNCHANGED' "$OUT/compare-python.log" && ok "RESULT: UNCHANGED (through the integrated door)" || bad "compare.py did not say UNCHANGED"
bash "$P/tools/stage/gateway-mode.sh" models > /dev/null
rej=$(tail -n +$((PYLOG0 + 1)) "$LOGS/stack-models.log" 2>/dev/null | grep -c 'assertion_rejected')
[ "$rej" = 0 ] && ok "the Python app rejected none of Nest's assertions during the parity run (0 assertion_rejected lines)" || bad "Python logged $rej assertion_rejected line(s)"
if ! pidfile_alive "$RUN/stack-models.pid"; then
  bash "$P/tools/ci/p22/models-ctl.sh" start > "$OUT/models-restart.log" 2>&1; rc=$?
  tail -2 "$OUT/models-restart.log" | cut -c1-200
  step_rc "the Python app is started again after the stale-on-error test" $rc
  sleep 8
  curl -fsS --max-time 5 http://127.0.0.1:8199/readyz | grep -q '"status":"ready"' && ok "and ready again" || bad "the Python app did not become ready after the restart"
fi
fi

echo "-- the web app in headless chromium against the real door (playwright 1.47.0, chromium-1134)"
if [ "${P22_SKIP_BROWSER:-0}" = 1 ]; then echo "SKIPPED (P22_SKIP_BROWSER=1)"; else
CREDS=$P/scratch/p29/real-creds.json; mkdir -p "$P/scratch/p29"; chmod 700 "$P/scratch/p29"
( cd "$WEBAPP" && export P22_CTX=$CTX PGHOST=127.0.0.1 PGPORT=$PG_PORT PGUSER=vin_core PGDATABASE=$STAGE_DB PGPASSWORD=$pgpw && node e2e/real-door/seed.cjs seed "$CREDS" ) > "$OUT/real-seed.log" 2>&1; rc=$?
cat "$OUT/real-seed.log"; step_rc "three throw-away users seeded for the browser tests" $rc
if [ $rc = 0 ]; then
  rm -rf "$WEBAPP/test-results" "$OUT/shots"; mkdir -p "$OUT/shots"
  ( cd "$WEBAPP" && export LD_LIBRARY_PATH="$HOME/envs/chromelibs/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" FONTCONFIG_FILE="$HOME/envs/chromelibs/etc/fonts/fonts.conf" \
      E2E_REAL=1 E2E_INTEGRATED=1 E2E_BASE_URL=http://127.0.0.1:3101 E2E_CREDS=$CREDS P22_CTX=$CTX PGHOST=127.0.0.1 PGPORT=$PG_PORT PGUSER=vin_core PGDATABASE=$STAGE_DB PGPASSWORD=$pgpw
      job npx playwright test ) > "$OUT/playwright-real.log" 2>&1; rc=$?
  leak=0
  for pw in $(node -e 'const c=require(process.argv[1]);for(const k of Object.keys(c))console.log(c[k].password)' "$CREDS"); do
    grep -qF -- "$pw" "$OUT/playwright-real.log" "$OUT/real-seed.log" "$LOGS/stage-api-3101.log" 2>/dev/null && leak=1
  done
  [ "$leak" = 0 ] && ok "no throw-away password appears in the browser test log, the seed log or the API log" || { bad "a password appears in a log"; for pw in $(node -e 'const c=require(process.argv[1]);for(const k of Object.keys(c))console.log(c[k].password)' "$CREDS"); do sed -i "s|$pw|<password>|g" "$OUT/playwright-real.log"; done; }
  grep -E '^\s+(✓|✘|-|[0-9]+ (passed|failed|skipped))|passed|failed' "$OUT/playwright-real.log" | tail -25
  step_rc "playwright against the real door" $rc
  [ $rc = 0 ] || sed -n '1,120p' "$OUT/playwright-real.log"
  cp "$WEBAPP"/test-results/shots/*.png "$OUT/shots/" 2>/dev/null
  echo "   screenshots: $(ls "$OUT/shots" 2>/dev/null | wc -l) in $OUT/shots"
  ( cd "$WEBAPP" && export P22_CTX=$CTX PGHOST=127.0.0.1 PGPORT=$PG_PORT PGUSER=vin_core PGDATABASE=$STAGE_DB PGPASSWORD=$pgpw && node e2e/real-door/seed.cjs cleanup ) > "$OUT/real-cleanup.log" 2>&1
  rm -f "$CREDS"
fi
fi

echo "-- connections of the stack: nothing to the live Postgres, nothing to a live service"
live=0
for pf in "$RUN/api-3101.pid" "$RUN/stack-models.pid" "$RUN/stack-estimate-1.pid" "$RUN/stack-batch-1.pid" "$RUN/stack-tailer-1.pid"; do
  pidfile_alive "$pf" || continue
  pid=$(cat "$pf")
  for rp in $(ss -Htnp 2>/dev/null | grep "pid=$pid," | awk '{print $4 " " $5}' | sed 's/.*://' | sort -u); do
    case "$rp" in 5432|3001|8099|8110|8600) echo "   pid $pid ($(basename "$pf")) has a connection involving live port $rp"; live=1;; esac
  done
done
[ $live = 0 ] && ok "no stack process holds a connection to a live port (5432 3001 8099 8110 8600)" || bad "a stack process talks to a live port"
grep -h -E '127\.0\.0\.1:(8110|8099|8600)|:8110|:8099|:8600' "$LOGS"/stack-*.log "$LOGS/stage-api-3101.log" 2>/dev/null | head -3 | cut -c1-200 | sed 's/^/   log mentions a live port: /'
fi

# ================================================================================================================================== 5
head1 "5. tools/stage/down.sh stops the whole stack; the scaffold is restored"
bash "$P/tools/stage/down.sh" --keep-pg > "$OUT/down.log" 2>&1; rc=$?
step_rc "tools/stage/down.sh --keep-pg" $rc
for p in 3101 3102 8199; do port_bound "$p" && bad "port $p is still bound after down.sh" || ok "port $p is free"; done
n=0
for f in $(grep -lazx 'VIN_STAGE=1' /proc/[0-9]*/environ 2>/dev/null); do
  pid=${f#/proc/}; pid=${pid%/environ}
  role=$(tr '\0' '\n' < "$f" 2>/dev/null | sed -n 's/^VIN_PLATFORM_ROLE=//p' | head -1)
  cmd=$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null)     # this script itself carries VIN_STAGE=1 and role batch (the watchdog marker): only the stack's own programs count
  case "$cmd" in *platform_models*|*"dist/main.js"*) case "$role" in api|estimate|batch|gpu|tailer) pid_alive "$pid" && { echo "   still running: pid $pid role $role"; n=$((n+1)); };; esac;; esac
done
[ "$n" = 0 ] && ok "no stage application process is left" || bad "$n stage application process(es) left"
bash "$P/tools/stage/up.sh" --infra-only > "$OUT/up-infra.log" 2>&1; rc=$?
step_rc "tools/stage/up.sh --infra-only: the cluster, supervisor and memory guard are up again (the state every other package expects)" $rc
[ -e "$RUN/stack.want" ] && bad "stack.want exists with the stack down" || ok "no stack.want: the stack is down"
if pidfile_alive "$RUN/memguard.pid" && ! tr '\0' '\n' < "/proc/$(cat "$RUN/memguard.pid")/environ" | grep -q '^VIN_\(STAGE\|PLATFORM_ROLE\)='; then ok "the memory guard carries no stage marker (it is not a stage application the watchdog may pause)"; else bad "the memory guard carries a VIN_STAGE or VIN_PLATFORM_ROLE marker"; fi
bash "$P/tools/stage/status.sh" > "$OUT/status-down.log" 2>&1     # (status.sh --expect-down also counts THIS script, which carries the batch marker the watchdog needs; the ports and processes are checked above)
grep -q 'FAIL' "$OUT/status-down.log" && bad "status.sh reports a FAIL (a stage port beyond loopback?)" || ok "tools/stage/status.sh shows no failure"

# ================================================================================================================================== 6
head1 "6. no legacy row changed; no secret in any log; live untouched"
manifest "$MA"
if diff "$MB" "$MA" > /dev/null; then ok "public manifest (rows and content hashes of all $(wc -l < "$MA") legacy tables) identical before and after"; else bad "a legacy table changed:"; diff "$MB" "$MA" | head; fi
leak=0
for s in "$JWT" "$pgpw" "$SCRAPE_TOKEN" "$MODELS_TOKEN" "$BATCH_TOKEN" "$GPU_TOKEN" "$LEGACY_TOKEN"; do
  for f in "$LOGS"/stage-api-310*.log "$LOGS"/stack-*.log "$OUT"/*.log; do
    [ -f "$f" ] && grep -qF -f <(printf %s "$s") "$f" && { leak=1; echo "   a secret value appears in $f"; }
  done
done
[ $leak = 0 ] && ok "no secret value in the API, stack or CI logs of this run" || bad "a secret value appears in a log"
"$PGS" psql -d "$STAGE_DB" -At -c "select count(*) from users where email like '%@p22i-e2e.invalid' or email like '%@p22-e2e.invalid' or email like '%@p21-e2e.invalid' or email like '%@p29-e2e.invalid' or email like '%@p22i-probe.invalid'" | grep -qx 0 && ok "no throw-away user is left in the stage database" || bad "throw-away users remain"
echo "audit rows of the throw-away users stay by design (ops.audit_log is append-only): $("$PGS" psql -d "$STAGE_DB" -At -c "select count(*) from ops.audit_log where actor like '%@p22i-e2e.invalid'")"
bash "$P/tools/stage/live-untouched.sh" > "$OUT/live-untouched.log" 2>&1; rc=$?
tail -3 "$OUT/live-untouched.log"; step_rc "live-untouched" $rc
echo "elapsed $(( $(date +%s) - T0 )) s"
pgpw=""; SCRAPE_TOKEN=""; MODELS_TOKEN=""; BATCH_TOKEN=""; GPU_TOKEN=""; LEGACY_TOKEN=""; JWT=""

echo
if [ "$FAIL" = 0 ]; then echo "P2.2: ALL GREEN"; exit 0; else echo "P2.2: FAILED"; exit 1; fi

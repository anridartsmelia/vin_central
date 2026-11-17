#!/usr/bin/env bash
# tools/ci/P2.3.sh - verification of P2.3 "Audit, ops read, health" (plan section 9, Phase 2). RUNS ON THE GPU HOST ONLY, through
# tools/ci-host.sh P2.3.
#
# Code under test: the release synced by `tools/sync-stage.sh --label p23` (override: P23_LABEL), PLUS the verified P2.2 release as the base of
# everything this package does not own (P23_BASE, default releases/p22): other Phase 2 packages are being built in the same working tree
# at the same time, and their unfinished files must not decide whether THIS package is green. The three directories of this package
# (src/audit, src/ops, src/health) are overlaid on that base and app.module.ts receives exactly the integrator edit that the hand-off lists
# (tools/ci/p23/integrate.js), which proves the hand-off lines are enough. Nothing is activated; current-stage is not repointed.
#
#   0  preconditions (release, base, stage cluster, memory, free ports, secrets present)
#   1  build context = base + this package + the integrator edit; npm ci from the committed lock (no dependency change by this package);
#      nest build
#   2  unit tests (audit, ops, health), the rule-table drift test against docs/contracts/route-policy.json, in-process wiring tests
#   3  two stage APIs on 127.0.0.1:3141 and :3142 (role api, stage database only, LOG_FORMAT=json) with MODELS_URL at a local stub of the
#      Python probe routes on :8197, and src/health/test/stage-e2e.js against them: audit rows by request id, overview with fixtures,
#      platform health, /metrics, the JSON request log, the models flip (ready stays 200 by default, 503 with HEALTH_READY_REQUIRES_MODELS)
#   4  secrets absent from the API log, the processes stopped, users table unchanged, live-untouched
# 3101/3102/8199 are NOT used (other packages verify through them in parallel). No credential is printed: passwords and tokens are read
# from the mode-600 env files into variables and reach children through their environment only.
SCRIPT=ci-p23
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
LABEL=${P23_LABEL:-p23}
R=${P23_RELEASE:-$P/releases/$LABEL/platform}
BASE=${P23_BASE:-$P/releases/p22/platform}
CTX=$P/scratch/p23-ctx
PGS=$P/tools/stage/pg-stage.sh
API=$P/tools/ci/p23/api.sh
STUBJS=$P/tools/ci/p23/models-stub.js
INTEGRATE=$P/tools/ci/p23/integrate.js
FAIL=0
T0=$(date +%s)
ok()   { echo "ok:   $*"; }
bad()  { echo "FAIL: $*"; FAIL=1; }
head1() { echo; echo "== $*"; }
step_rc() { if [ "$2" = 0 ]; then ok "$1"; else bad "$1 (exit $2)"; fi; }
mkdir -p "$LOGS/p23"

export VIN_STAGE=1 VIN_PLATFORM_ROLE=batch
job() { if command -v taskset >/dev/null 2>&1 && [ "$(nproc --all)" -ge 40 ]; then nice -n 10 taskset -c 8-39 "$@"; else nice -n 10 "$@"; fi; }

head1 "0. preconditions"
[ -d "$R/apps/backend/src/audit" ] && [ -d "$R/apps/backend/src/ops" ] && [ -d "$R/apps/backend/src/health" ] || { echo "no release at $R (laptop: tools/sync-stage.sh --label $LABEL)"; exit 2; }
[ -f "$BASE/apps/backend/package.json" ] || { echo "no base release at $BASE"; exit 2; }
for f in "$API" "$STUBJS" "$INTEGRATE"; do [ -f "$f" ] || { echo "missing $f (laptop: tools/sync-stage.sh --tools ci/P2.3.sh ci/p23)"; exit 2; }; done
[ -f "$R/docs/contracts/route-policy.json" ] || { echo "the release has no docs/contracts/route-policy.json"; exit 2; }
"$PGS" status > /dev/null 2>&1 || { echo "the stage cluster is not running"; exit 2; }
av=$(mem_avail_mb); echo "MemAvailable ${av} MB"
[ "$av" -ge 14000 ] || { echo "not enough free memory (memguard stops stage jobs below 12 GB)"; exit 2; }
echo "release: $(cat "$R/.release-info" 2>/dev/null)"
echo "base:    $(cat "$BASE/.release-info" 2>/dev/null)"
echo "node $(node -v), npm $(npm -v)"
for p in 3141 3142 8197; do port_bound "$p" && { echo "port $p is already bound; stop it first"; exit 2; }; done
PGENV=$ENVDIR/stage-pg.env
pgpw=$(envget "$PGENV" STAGE_PG_VIN_CORE_PASSWORD) || { echo "cannot read the vin_core stage password"; exit 2; }
JWT=$(envget "$ENVDIR/stage-api.env" JWT_SECRET) || exit 2
echo "secrets read from the 600 files: yes (lengths only: pg ${#pgpw}, jwt ${#JWT})"
cleanup() {
  bash "$API" stop --port 3141 >/dev/null 2>&1; bash "$API" stop --port 3142 >/dev/null 2>&1
  if [ -f "$RUN/p23-stub.pid" ]; then kill "$(cat "$RUN/p23-stub.pid")" 2>/dev/null; rm -f "$RUN/p23-stub.pid"; fi
}
trap cleanup EXIT

usershash() { "$PGS" psql -d "$STAGE_DB" -At -c "select count(*) || ' ' || coalesce(md5(string_agg(id::text || email || role || is_active::text || password_hash, ',' order by id)), '-') from users where email not like '%-e2e.invalid'"; }
UB=$(usershash); echo "users before: ${UB%% *} rows"
AUDIT_BEFORE=$("$PGS" psql -d "$STAGE_DB" -At -c "select count(*) from ops.audit_log")

head1 "1. build context: base (P2.2) + this package + the integrator edit"
mkdir -p "$CTX"
rsync -a --delete --prune-empty-dirs \
  --include='/package.json' --include='/package-lock.json' --include='/tsconfig.json' --include='/tsconfig.build.json' --include='/nest-cli.json' \
  --include='/src/***' --exclude='*' "$BASE/apps/backend/" "$CTX/" || bad "rsync of the base"
for d in audit ops health; do
  rsync -a --delete "$R/apps/backend/src/$d/" "$CTX/src/$d/" || bad "overlay of src/$d"
done
cp "$CTX/src/app.module.ts" "$P/scratch/p23-app.module.base.ts"
node "$INTEGRATE" "$CTX/src/app.module.ts"; step_rc "integrate.js applies the hand-off edit to a copy of app.module.ts" $?
node "$INTEGRATE" "$CTX/src/app.module.ts" | grep -q 'already applied' && ok "the edit is idempotent" || bad "integrate.js is not idempotent"
grep -n "AuditModule\|OpsModule\|HealthModule\|HealthController" "$CTX/src/app.module.ts" | sed 's/^/   /'
grep -q HealthController "$CTX/src/app.module.ts" && bad "HealthController is still referenced in app.module.ts"
# this package adds no dependency: the build context uses the base's package.json and lock
for f in package.json package-lock.json; do
  a=$(sha256sum "$BASE/apps/backend/$f" | cut -c1-16); b=$(sha256sum "$R/apps/backend/$f" | cut -c1-16)
  if [ "$a" = "$b" ]; then ok "$f of the release equals the base (this package adds no dependency)"; else echo "info: $f of the release differs from the base (another package changed it; this run builds with the base's)"; fi
done
rm -rf "$CTX/node_modules" "$CTX/dist"
t=$(date +%s); ( cd "$CTX" && job npm ci --no-audit --no-fund --loglevel=error ) > "$LOGS/p23/npm-ci.log" 2>&1; rc=$?
step_rc "npm ci from the committed lock in $(( $(date +%s) - t )) s" $rc
[ $rc = 0 ] || { tail -15 "$LOGS/p23/npm-ci.log"; exit 1; }
t=$(date +%s); ( cd "$CTX" && job npm run build ) > "$LOGS/p23/build.log" 2>&1; rc=$?
step_rc "nest build in $(( $(date +%s) - t )) s" $rc
[ $rc = 0 ] || { tail -40 "$LOGS/p23/build.log"; exit 1; }
for f in audit/audit.module.js audit/audit.interceptor.js audit/audit-rules.js ops/ops.module.js ops/ops.service.js health/health.module.js health/health.controller.js health/metrics.service.js app.module.js; do
  [ -f "$CTX/dist/$f" ] || bad "dist/$f is missing"
done
[ -f "$CTX/dist/platform-db/sql/ops/0010_v_jobs_public_id_contract.sql" ] && ok "dist carries the SQL files the readiness check compares with the ledger" || bad "SQL assets missing from dist"
( cd "$CTX" && node -e 'require("./dist/app.module"); console.log("compiled AppModule loads")' ) ; step_rc "the compiled AppModule (with the three modules) loads" $?

head1 "2. unit tests, drift test, in-process wiring tests"
for t in audit/test/unit health/test/unit ops/test/unit health/test/wiring; do
  n=$(echo "$t" | tr / -)
  ( cd "$CTX" && job node --test --test-reporter=spec "src/$t.test.js" ) > "$LOGS/p23/test-$n.log" 2>&1; rc=$?
  grep -E '^(ℹ|#) (tests|pass|fail)' "$LOGS/p23/test-$n.log" | tr '\n' ' '; echo
  step_rc "$t tests" $rc
  [ $rc = 0 ] || { echo "-- failing output:"; grep -vE '^\s*(✔|▶)' "$LOGS/p23/test-$n.log" | head -80; }
done
( cd "$CTX" && ROUTE_POLICY="$R/docs/contracts/route-policy.json" job node --test --test-reporter=spec src/audit/test/policy.test.js ) > "$LOGS/p23/test-policy.log" 2>&1; rc=$?
grep -E '^(ℹ|#) (tests|pass|fail)' "$LOGS/p23/test-policy.log" | tr '\n' ' '; echo
step_rc "the audit rule table equals docs/contracts/route-policy.json" $rc
[ $rc = 0 ] || grep -vE '^\s*(✔|▶)' "$LOGS/p23/test-policy.log" | head -30

head1 "3. two stage APIs, the models stub, and the end-to-end checks"
setsid nohup node "$STUBJS" 8197 > "$LOGS/p23/stub.log" 2>&1 < /dev/null &
echo $! > "$RUN/p23-stub.pid"
for i in $(seq 1 20); do curl -fsS --max-time 1 http://127.0.0.1:8197/__state > /dev/null 2>&1 && break; sleep 0.5; done
curl -fsS http://127.0.0.1:8197/__state > /dev/null 2>&1 && ok "the models stub answers on 127.0.0.1:8197" || { bad "the models stub did not start"; exit 1; }
bash "$API" start --port 3141 --ctx "$CTX" --models http://127.0.0.1:8197 --requires-models false --backup-dir "$BACKUPS/pg"; rc=$?
step_rc "p23/api.sh start --port 3141 (stage database, loopback, role api, LOG_FORMAT=json)" $rc
[ $rc = 0 ] || exit 1
bash "$API" start --port 3142 --ctx "$CTX" --models http://127.0.0.1:8197 --requires-models true --backup-dir "$BACKUPS/pg"; rc=$?
step_rc "p23/api.sh start --port 3142 (HEALTH_READY_REQUIRES_MODELS=true)" $rc
[ $rc = 0 ] || exit 1
for port in 3141 3142; do
  PID=$(cat "$RUN/p23-api-$port.pid")
  env_has() { tr '\0' '\n' < "/proc/$PID/environ" 2>/dev/null | grep -qx "$1"; }
  env_has VIN_PLATFORM_ROLE=api && env_has VIN_STAGE=1 && ok ":$port carries VIN_PLATFORM_ROLE=api and VIN_STAGE=1" || bad ":$port lacks the role markers"
  ss -Hltn | awk '{print $4}' | grep -E "[:.]$port\$" | grep -qv '^127\.0\.0\.1:' && bad "port $port listens beyond loopback" || ok "port $port listens on 127.0.0.1 only"
  remote=$(ss -Htnp state established 2>/dev/null | grep "pid=$PID," | awk '{print $4}' | sed 's/.*://' | sort -u | tr '\n' ' ')
  echo "established connections of :$port: remote ports ${remote:-none}"
  case " $remote " in *" 5432 "*) bad ":$port holds a connection to the LIVE Postgres :5432";; *) ok ":$port holds no connection to the live Postgres";; esac
  echo ":$port RSS after boot: $(awk '/VmRSS/{print int($2/1024)" MB"}' /proc/$PID/status)"
done
e2e() {
  ( cd "$CTX" && export PGHOST=127.0.0.1 PGPORT=$PG_PORT PGUSER=vin_core PGDATABASE=$STAGE_DB PGPASSWORD=$pgpw \
      STAGE_BASE=http://127.0.0.1:3141 STRICT_BASE=http://127.0.0.1:3142 STUB_BASE=http://127.0.0.1:8197 API_LOG="$LOGS/p23/api-3141.log" && job node src/health/test/stage-e2e.js )
}
e2e > "$LOGS/p23/e2e.log" 2>&1; rc=$?
cat "$LOGS/p23/e2e.log"
step_rc "stage-e2e" $rc
PID=$(cat "$RUN/p23-api-3141.pid" 2>/dev/null || true)
[ -n "${PID:-}" ] && echo "API :3141 RSS after the run: $(awk '/VmRSS/{print int($2/1024)" MB"}' /proc/$PID/status)"

head1 "4. hygiene: secrets, log format, processes, users table, live"
leak=0
for f in "$LOGS/p23/api-3141.log" "$LOGS/p23/api-3142.log" "$LOGS/p23/e2e.log"; do
  for s in "$JWT" "$pgpw"; do grep -qF -f <(printf %s "$s") "$f" && leak=1; done
done
[ "$leak" = 0 ] && ok "no secret value in the API logs or the test output" || bad "a secret value appears in a log"
nonjson=$(grep -vc '^{' "$LOGS/p23/api-3141.log"); alljson=$(grep -c '^{' "$LOGS/p23/api-3141.log")
echo "API log: $alljson JSON lines, $nonjson other lines (the lines Nest writes before the module that turns JSON on is created)"
grep -v '^{' "$LOGS/p23/api-3141.log" | head -5 | sed -E 's#(postgres(ql)?://[^:/@ ]+:)[^@ ]*@#\1***@#g; s/^/   non-JSON: /'
[ "$alljson" -gt 20 ] && ok "the API writes JSON lines ($alljson)" || bad "too few JSON lines in the API log"
bad_json=$(grep '^{' "$LOGS/p23/api-3141.log" | while IFS= read -r l; do printf '%s' "$l" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{JSON.parse(s)}catch(e){console.log(1)}})'; done | wc -l)
[ "$bad_json" = 0 ] && ok "every line that starts with { is valid JSON" || bad "$bad_json log line(s) start with { but are not JSON"
errs=$(grep '"level":"error"' "$LOGS/p23/api-3141.log" | grep -v '"msg":"request"' | wc -l)
echo "error-level lines of the framework in the :3141 log: $errs (the dealers routes may log their own missing-table errors; listed below)"
grep '"level":"error"' "$LOGS/p23/api-3141.log" | grep -v '"msg":"request"' | cut -c1-220 | head -8 | sed 's/^/   /'
bash "$API" stop --port 3141; bash "$API" stop --port 3142
kill "$(cat "$RUN/p23-stub.pid")" 2>/dev/null; rm -f "$RUN/p23-stub.pid"
sleep 1
for p in 3141 3142 8197; do port_bound "$p" && bad "port $p is still bound after the stop" || true; done
port_bound 3141 || port_bound 3142 || port_bound 8197 || ok "the test processes are stopped; 3141, 3142 and 8197 are free"
UA=$(usershash)
[ "$UB" = "$UA" ] && ok "the users table (outside every *-e2e.invalid throw-away address, other packages' runs included) is unchanged: ${UA%% *} rows, same content hash" || bad "the users table changed"
AUDIT_AFTER=$("$PGS" psql -d "$STAGE_DB" -At -c "select count(*) from ops.audit_log")
echo "ops.audit_log rows: $AUDIT_BEFORE before, $AUDIT_AFTER after (append-only: the rows of this run stay in the stage database)"
bash "$P/tools/stage/live-untouched.sh" > "$LOGS/p23/live-untouched.log" 2>&1; rc=$?
tail -3 "$LOGS/p23/live-untouched.log"; step_rc "live-untouched" $rc
echo "elapsed $(( $(date +%s) - T0 )) s"
pgpw=""; JWT=""

echo
if [ "$FAIL" = 0 ]; then echo "P2.3: ALL GREEN"; exit 0; else echo "P2.3: FAILED"; exit 1; fi

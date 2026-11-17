#!/usr/bin/env bash
# tools/ci/P2.1.sh - verification of P2.1 "Nest gateway" (plan section 9, Phase 2). RUNS ON THE GPU HOST ONLY, through tools/ci-host.sh P2.1.
#
# Code under test: the release synced by `tools/sync-stage.sh --label p21` (override: P21_LABEL). It does NOT repoint current-stage.
# The stage Nest API runs on :3101 from the scratch build context ~/platform/scratch/p21-ctx with the gateway module added (a stage-only
# entry, src/gateway/test/stage-main.js, copied over dist/main.js of that scratch context: AppModule + GatewayModule, which is what the
# integration step makes of main.ts). The stage database is the only database. Nothing is written to a live tree, port or database.
#
# NO TRAFFIC TO THE LIVE DEMO BY DEFAULT (Phase 2 review). No stage process may call the live Oracle :8110 or Lab :8099 (the standing order), so the live parity step
# (5) runs ONLY when BOTH P21_LIVE_PARITY=1 and ALLOW_LIVE_LEGACY_READS=1 are set in the environment of the run, which the user must have asked for. Then it is GET requests
# of the day-1 route table to the old services (Lab :8099, Oracle :8110), one at a time, paced, with the gateway's own cap of 3 open requests per old service; the old
# monitor :8600 is never asked. Without them the stage API boots with a table that names the merged Python app only, and day-1 parity is shown from the captured P0.7
# baseline by the in-process translator tests (unit/flow), not from the live services. The gateway itself also refuses a live port in a legacy upstream on a stage process.
#
#   0  preconditions, live-untouched, the stage manifest
#   1  build: npm ci, nest build, the generator drift check, no new npm dependency, npm ci --omit=dev loads GatewayModule
#   2  unit tests, in-process wiring tests (real guards, filter, throttler, parsers, gateway), flow tests (concurrency, timeouts, stale, hot flip)
#   3  the Python app on :8199 (P2.6; started first, because other packages use that port too) and the stage API on :3101
#   4  route table -> the merged Python app: warming, signed assertion, parity, the ops pages, the catalog served from cache while
#      Python is stopped (the phase stops it, which also frees :8199 for the next package)
#   5  route table back to day 1 -> the LIVE old services: parity with the P0.7 baseline through /api/m/**
#   6  route table -> a tiny echo upstream: what is sent upstream, roles, CSRF, 3 in flight, 120 per minute, disable
#   7  everything stopped, the route table restored, live-untouched, the legacy tables unchanged
# No credential is printed: passwords and tokens are read from mode-600 files into variables and reach children through their environment.
SCRIPT=ci-p21
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
LABEL=${P21_LABEL:-p21}
R=${P21_RELEASE:-$P/releases/$LABEL/platform}
CTX=$P/scratch/p21-ctx
PROD=$P/scratch/p21-ctx-prod
OUT=$P/scratch/p21-out
ROUTES=$P/scratch/p21-routes.json
PGS=$P/tools/stage/pg-stage.sh
API=$P/tools/stage/api.sh
APP=$P/tools/ci/p26/app.sh
BASE=$P/baseline
BTOOLS=$P/tools/baseline
ECHO_PORT=3193
FAIL=0
T0=$(date +%s)
ok()   { echo "ok:   $*"; }
bad()  { echo "FAIL: $*"; FAIL=1; }
head1() { echo; echo "== $*"; }
step_rc() { if [ "$2" = 0 ]; then ok "$1"; else bad "$1 (exit $2)"; fi; }

export VIN_STAGE=1 VIN_PLATFORM_ROLE=batch
job() { if command -v taskset >/dev/null 2>&1 && [ "$(nproc --all)" -ge 40 ]; then nice -n 10 taskset -c 8-39 "$@"; else nice -n 10 "$@"; fi; }

head1 "0. preconditions"
[ -f "$R/apps/backend/src/gateway/gateway.module.ts" ] || { echo "no release at $R (laptop: tools/sync-stage.sh --label $LABEL)"; exit 2; }
[ -f "$API" ] || { echo "missing $API"; exit 2; }
"$PGS" status > /dev/null 2>&1 || { echo "the stage cluster is not running"; exit 2; }
av=$(mem_avail_mb); echo "MemAvailable ${av} MB"
[ "$av" -ge 16000 ] || { echo "not enough free memory (the Python app needs about 5 GB, the guard stops stage jobs below 12 GB)"; exit 2; }
echo "release: $(cat "$R/.release-info" 2>/dev/null)"
echo "node $(node -v), npm $(npm -v)"
# another package's verification may hold the stage ports (3101 for the API, 8199 for the Python app): wait for them (up to 30 minutes)
# instead of failing, and before anything of this run is started, so this run holds 3101 only while it works
# other packages' verification scripts (P2.3, P2.4, ...) start the stage API on 3101 too: let a running one finish first
others() { ps -eo pid,args | grep -E 'bash .*/tools/ci/P[0-9]+\.[0-9]+\.sh' | grep -v 'P2\.1\.sh' | grep -v grep; }
n=0; while [ -n "$(others)" ] && [ $n -lt 90 ]; do [ $n = 0 ] && echo "another package's verification is running ($(others | head -1 | awk '{print $NF}')); waiting for it (up to 30 minutes)"; sleep 20; n=$((n+1)); done
WAITPORTS="3101 $ECHO_PORT"; [ "${P21_SKIP_PY:-0}" = 1 ] || WAITPORTS="$WAITPORTS 8199"
for p in $WAITPORTS; do
  n=0; while port_bound "$p" && [ $n -lt 90 ]; do [ $n = 0 ] && echo "port $p is bound by another run; waiting for it to be released (up to 30 minutes)"; sleep 20; n=$((n+1)); done
  port_bound "$p" && { echo "port $p is still bound after 30 minutes; stop it first"; exit 2; }
done
PGENV=$ENVDIR/stage-pg.env
pgpw=$(envget "$PGENV" STAGE_PG_VIN_CORE_PASSWORD) || { echo "cannot read the vin_core stage password"; exit 2; }
TRUSTED=$(envget "$ENVDIR/stage-models.env" PYTHON_TRUSTED_KEYS) || exit 2
[ -n "$TRUSTED" ] || { echo "PYTHON_TRUSTED_KEYS is empty in stage-models.env"; exit 2; }
echo "secrets read from the 600 files: yes (public key set length ${#TRUSTED}; the password is not printed)"
mkdir -p "$OUT" "$LOGS/p21"
rm -rf "$OUT"/*
ECHO_PID=""
cleanup() {
  bash "$API" stop --port 3101 >/dev/null 2>&1
  [ -n "$ECHO_PID" ] && kill "$ECHO_PID" 2>/dev/null
  for q in $(port_pids "$ECHO_PORT"); do kill "$q" 2>/dev/null; done
  [ "${PY_STARTED:-0}" = 1 ] && bash "$APP" stop >/dev/null 2>&1   # only a Python app THIS run started: another package may be using :8199
  rm -f "$P/scratch/p21-manifest-"* 2>/dev/null
}
trap cleanup EXIT

manifest() { "$PGS" psql -d "$STAGE_DB" -At -F $'\t' -c "SET TimeZone='UTC'" -c "SET DateStyle='ISO, MDY'" -f "$P/tools/backup/manifest.sql" 2>/dev/null | grep -E '^public\.' | sort > "$1"; }
MB=$P/scratch/p21-manifest-before; MA=$P/scratch/p21-manifest-after
manifest "$MB"; echo "legacy manifest before: $(wc -l < "$MB") tables, $(awk -F'\t' '{s+=$2} END {print s+0}' "$MB") rows"
bash "$P/tools/stage/live-untouched.sh" > "$LOGS/p21/live-untouched-before.log" 2>&1; rc=$?
step_rc "live-untouched before the run" $rc

head1 "1. build: dependencies, generator drift, no new package, the production install"
mkdir -p "$CTX" "$PROD"
# the other Phase 2 packages' unregistered directories are not part of this build (they are not imported by AppModule yet)
rsync -a --delete --prune-empty-dirs \
  --include='/package.json' --include='/package-lock.json' --include='/tsconfig.json' --include='/tsconfig.build.json' --include='/nest-cli.json' \
  --exclude='/src/audit/' --exclude='/src/ops/' --exclude='/src/scheduler/' \
  --include='/src/***' --exclude='*' "$R/apps/backend/" "$CTX/" || bad "rsync of the build context"
rm -rf "$CTX/node_modules" "$CTX/dist"
t=$(date +%s); ( cd "$CTX" && job npm ci --no-audit --no-fund --loglevel=error ) > "$LOGS/p21/npm-ci.log" 2>&1; rc=$?
step_rc "npm ci (the committed lock, unchanged by this package) in $(( $(date +%s) - t )) s" $rc
[ $rc = 0 ] || { tail -15 "$LOGS/p21/npm-ci.log"; exit 1; }
t=$(date +%s); ( cd "$CTX" && job npm run build ) > "$LOGS/p21/build.log" 2>&1; rc=$?
step_rc "nest build in $(( $(date +%s) - t )) s" $rc
[ $rc = 0 ] || { tail -40 "$LOGS/p21/build.log"; exit 1; }
[ -f "$CTX/dist/main.js" ] && [ -f "$CTX/dist/gateway/gateway.module.js" ] && ok "dist/main.js and dist/gateway/gateway.module.js (the layout is unchanged by the gateway)" || bad "dist layout"
same_json() { node -e 'const f=require("fs");const a=JSON.parse(f.readFileSync(process.argv[1]));const b=JSON.parse(f.readFileSync(process.argv[2]));process.exit(JSON.stringify(a)===JSON.stringify(b)?0:1)' "$1" "$2" 2>/dev/null; }
same_json "$CTX/dist/gateway/gateway.routes.json" "$R/apps/backend/src/gateway/gateway.routes.json" && ok "the build emitted gateway.routes.json (the one-line flip file) with the source's content (tsc re-prints JSON, so compared as JSON)" || bad "gateway.routes.json missing from dist or different"
# the generator: the gateway table and the web menu file both equal what docs/contracts/route-policy.json says
( cd "$R/apps/backend" && node scripts/gen-access.js --check ) > "$LOGS/p21/gen-access.log" 2>&1; rc=$?
cat "$LOGS/p21/gen-access.log" | sed 's/^/   /'
step_rc "scripts/gen-access.js --check: access.table.generated.ts and apps/frontend-next/src/auth/access.generated.ts match route-policy.json" $rc
( cd "$R/apps/backend" && node scripts/gen-access.js --policy "$R/docs/contracts/route-policy.json" --backend-out "$OUT/regen.ts" --no-frontend ) > /dev/null 2>&1
cmp -s "$OUT/regen.ts" "$R/apps/backend/src/gateway/access.table.generated.ts" && ok "re-running the generator reproduces the committed gateway table byte for byte" || bad "the committed gateway table is not what the generator writes"
# no new npm dependency: every bare module the compiled gateway requires is Node's own or one Nest already ships with
req=$( cd "$CTX/dist/gateway" && grep -ho "require(\"[^\"./][^\"]*\")" *.js | sort -u | sed 's/require("\(.*\)")/\1/' | tr '\n' ' ')
echo "   the compiled gateway requires: $req"
unknown=""
for m in $req; do case $m in @nestjs/common|@nestjs/config|http|https|stream|crypto|fs|path|../*|./*) ;; *) unknown="$unknown $m";; esac; done
[ -z "$unknown" ] && ok "the gateway needs no npm package beyond @nestjs/common and @nestjs/config (package.json and the lock are untouched by this package)" || bad "unexpected requires:$unknown"
rsync -a --delete --include='/package.json' --include='/package-lock.json' --exclude='*' "$CTX/" "$PROD/"
rm -rf "$PROD/node_modules" "$PROD/dist"
( cd "$PROD" && job npm ci --omit=dev --no-audit --no-fund --loglevel=error ) > "$LOGS/p21/npm-ci-prod.log" 2>&1; step_rc "npm ci --omit=dev" $?
cp -r "$CTX/dist" "$PROD/dist"
( cd "$PROD" && node -e '
  require("./dist/gateway/gateway.module");
  const a = require("./dist/gateway/access");
  if (a.GATEWAY_ROUTES.length !== 46) throw new Error("table");
  console.log("production install loads GatewayModule and its table (" + a.GATEWAY_ROUTES.length + " routes)");' ); step_rc "the production install runs the compiled gateway (no dev-only package needed)" $?
( cd "$CTX" && ls -la dist/gateway/*.js | awk '{s+=$5} END {print "   compiled gateway: " NR " files, " s " bytes"}' )

head1 "2. unit tests, in-process wiring tests, flow tests"
for f in unit app flow; do
  ( cd "$CTX" && POLICY_JSON="$R/docs/contracts/route-policy.json" job node --test --test-reporter=spec "src/gateway/test/$f.test.js" ) > "$LOGS/p21/test-$f.log" 2>&1; rc=$?
  grep -E '^(ℹ|#) (tests|pass|fail)' "$LOGS/p21/test-$f.log" | tr '\n' ' '; echo
  step_rc "$f tests" $rc
  [ $rc = 0 ] || { echo "-- failing output:"; grep -vE '^\s*(✔|▶)' "$LOGS/p21/test-$f.log" | head -80; }
done
# Informational, not a gate of this package: the tree under test also holds other Phase 2 packages' work in progress (P2.4's migration
# 0100_* is outside the numbers this Phase 1 test allows). The gateway touches nothing under platform-db.
( cd "$CTX" && job node --test --test-reporter=spec src/platform-db/test/unit.test.js ) > "$LOGS/p21/test-platformdb.log" 2>&1; rc=$?
if [ $rc = 0 ]; then ok "the Phase 1 platform-db unit tests pass"; else echo "note: the Phase 1 platform-db unit tests fail in this tree (not this package's): $(grep -m1 'AssertionError' "$LOGS/p21/test-platformdb.log" | cut -c1-160)"; fi
for f in unit app static; do
  ( cd "$CTX" && job node --test --test-reporter=spec "src/auth/test/$f.test.js" ) > "$LOGS/p21/test-p22-$f.log" 2>&1; step_rc "the P2.2 $f tests still pass" $?
done

head1 "3. the stage API with the gateway (Python, the live old services and the echo upstream are the next steps)"
PY_UP=0
LIVE_PARITY=0
[ "${P21_LIVE_PARITY:-0}" = 1 ] && [ "${ALLOW_LIVE_LEGACY_READS:-0}" = 1 ] && LIVE_PARITY=1
if [ "$LIVE_PARITY" = 1 ]; then
  echo "LIVE PARITY IS ON (P21_LIVE_PARITY=1 and ALLOW_LIVE_LEGACY_READS=1): the day-1 table will read the live Lab and Oracle in step 5"
  # the shipped table routes everything to the merged Python app since the security sprint; the day-1 rules are written by gateway-mode.sh legacy
  bash "$R/tools/stage/gateway-mode.sh" legacy --base "$CTX/dist/gateway/gateway.routes.json" --out "$ROUTES" > /dev/null; chmod 644 "$ROUTES"
else
  bash "$P/tools/stage/gateway-mode.sh" models --base "$CTX/dist/gateway/gateway.routes.json" --out "$ROUTES" > /dev/null; step_rc "the stage route table is the merged-Python-app table (no live service is named)" $?
  unset ALLOW_LIVE_LEGACY_READS
fi
cp "$CTX/dist/main.js" "$CTX/dist/main.p22.js"
cp "$CTX/src/gateway/test/stage-main.js" "$CTX/dist/main.js"
export GATEWAY_ROUTES_FILE=$ROUTES
# the API log is appended to by every run; this run reads only its own lines
APILOG=$LOGS/stage-api-3101.log
LOGSTART=$(wc -l < "$APILOG" 2>/dev/null || echo 0)
runlog() { tail -n +$((LOGSTART + 1)) "$APILOG"; }
bash "$API" start --port 3101 --ctx "$CTX" --legacy false; rc=$?
step_rc "tools/stage/api.sh start --port 3101 (stage database, loopback, role api, gateway composition)" $rc
[ $rc = 0 ] || { tail -20 "$LOGS/stage-api-3101.log" | sed -E 's#(postgres(ql)?://[^:/@ ]+:)[^@ ]*@#\1***@#g'; exit 1; }
unset GATEWAY_ROUTES_FILE
PID=$(cat "$RUN/api-3101.pid")
env_has() { tr '\0' '\n' < "/proc/$PID/environ" 2>/dev/null | grep -qx "$1"; }
env_has VIN_PLATFORM_ROLE=api && env_has VIN_STAGE=1 && ok "the process carries VIN_PLATFORM_ROLE=api and VIN_STAGE=1" || bad "role markers missing on the API process"
ss -Hltn | awk '{print $4}' | grep -E '[:.]3101$' | grep -qv '^127\.0\.0\.1:' && bad "port 3101 listens beyond loopback" || ok "port 3101 listens on 127.0.0.1 only"
if [ "$LIVE_PARITY" = 1 ]; then
  runlog | grep -q 'gateway ready: /m/vin/\*->oracle-legacy, /m/ops/\*->monitor-legacy, /m/\*->lab-legacy' && ok "the API logged the day-1 table: /m/vin/* -> oracle-legacy, /m/ops/* -> monitor-legacy, /m/* -> lab-legacy" || bad "the gateway did not log the day-1 table"
else
  runlog | grep -q 'gateway ready: /m/vin/\*->models, /m/ops/\*->models, /m/\*->models' && ok "the API logged the stage table: every family -> models (no live service named)" || bad "the gateway did not log the stage table"
fi
remote=$(ss -Htnp state established 2>/dev/null | grep "pid=$PID," | awk '{print $4}' | sed 's/.*://' | sort -u | tr '\n' ' ')
echo "established connections of the API after boot: remote ports ${remote:-none}"
case " $remote " in *" 5432 "*) bad "the stage API holds a connection to the LIVE Postgres :5432";; *) ok "no connection to the live Postgres (:5432)";; esac
echo "API RSS after boot: $(awk '/VmRSS/{print int($2/1024)" MB"}' /proc/$PID/status)"

e2e() { # e2e PHASE   (extra environment passes through)
  ( cd "$CTX" && export PGHOST=127.0.0.1 PGPORT=$PG_PORT PGUSER=vin_core PGDATABASE=$STAGE_DB PGPASSWORD=$pgpw \
      STAGE_BASE=http://127.0.0.1:3101 PHASE=$1 ROUTES_FILE=$ROUTES BASELINE_DIR=$BASE BASELINE_TOOLS=$BTOOLS ECHO_URL=http://127.0.0.1:$ECHO_PORT \
      E2E_TRUSTED_KEYS=$TRUSTED APP_SH=$APP && job node src/gateway/test/stage-e2e.js )
}

head1 "4. the route table pointed at the merged Python app on :8199: warming, signed assertion, parity, ops pages, the catalog from cache while Python is stopped"
if [ "${P21_SKIP_PY:-0}" = 1 ]; then
  echo "SKIPPED (P21_SKIP_PY=1): the real Python app is not exercised"
else
  # started HERE, right before the phase that polls it: its store takes a few seconds to build and the gateway must answer 202 warming meanwhile.
  # Other packages use :8199 too: wait for it again, right before this run's own start.
  n=0; while port_bound 8199 && [ $n -lt 90 ]; do [ $n = 0 ] && echo "port 8199 is bound by another run; waiting (up to 30 minutes)"; sleep 20; n=$((n+1)); done
  av=$(mem_avail_mb); echo "MemAvailable before starting Python: ${av} MB"
  if [ "$av" -lt 14000 ]; then bad "not enough memory to start the Python app"; else
    PYLOG=${P26_APP_LOG:-$LOGS/p26/app.log}; PYLOG0=$(wc -l < "$PYLOG" 2>/dev/null || echo 0)
    bash "$APP" start > "$LOGS/p21/py-start.log" 2>&1; rc=$?; tail -3 "$LOGS/p21/py-start.log"
    step_rc "the stage Python app started (p26 launcher, memory gate, memguard)" $rc
    [ $rc = 0 ] && { PY_STARTED=1; PY_UP=1; }
  fi
fi
if [ "$PY_UP" = 1 ]; then
  mkdir -p "$OUT/python"
  PARITY_OUT=$OUT/python e2e python > "$LOGS/p21/e2e-python.log" 2>&1; rc=$?   # the phase stops the Python app itself, to test the cache
  cat "$LOGS/p21/e2e-python.log"
  step_rc "stage-e2e python phase" $rc
  python3 "$BTOOLS/compare.py" compare "$BASE" "$OUT/python" > "$LOGS/p21/compare-python.log" 2>&1; rc=$?
  sed 's/^/   /' "$LOGS/p21/compare-python.log" | head -30
  step_rc "compare.py: routes through the gateway AND the signed assertion path equal the baseline" $rc
  grep -q '^RESULT: UNCHANGED' "$LOGS/p21/compare-python.log" && ok "RESULT: UNCHANGED (through Python)" || bad "compare.py did not say UNCHANGED through Python"
  rej=$(tail -n +$((PYLOG0 + 1)) "$PYLOG" 2>/dev/null | grep -c 'assertion_rejected')
  [ "$rej" = 0 ] && ok "the Python app rejected none of the gateway's assertions during this run (0 assertion_rejected lines in its own log)" || bad "Python logged $rej assertion_rejected line(s) during this run"
  bash "$APP" stop > /dev/null 2>&1
  port_bound 8199 && bad "port 8199 is still bound after the stop" || ok "the Python app is stopped; port 8199 is free for the next package"
  PY_STARTED=0
  [ "$LIVE_PARITY" = 1 ] && bash "$R/tools/stage/gateway-mode.sh" legacy --base "$CTX/dist/gateway/gateway.routes.json" --out "$ROUTES" > /dev/null   # back to the day-1 table for the (opt-in) live parity run
  sleep 2
else
  echo "SKIPPED: the Python app was not running"
fi

head1 "5. the day-1 route table against the LIVE old services: parity with the baseline through /api/m/**"
if [ "$LIVE_PARITY" != 1 ] || [ "${P21_SKIP_PARITY:-0}" = 1 ]; then echo "SKIPPED: no request is sent to the live old services in this run (live parity needs P21_LIVE_PARITY=1 AND ALLOW_LIVE_LEGACY_READS=1)"; else
mkdir -p "$OUT/parity"
PARITY_OUT=$OUT/parity e2e parity > "$LOGS/p21/e2e-parity.log" 2>&1; rc=$?
cat "$LOGS/p21/e2e-parity.log"
step_rc "stage-e2e parity phase (the day-1 table against the live old services)" $rc
echo "-- the baseline's own comparer (tools/baseline/compare.py), routes through the gateway against the P0.7 baseline"
python3 "$BTOOLS/compare.py" compare "$BASE" "$OUT/parity" > "$LOGS/p21/compare-parity.log" 2>&1; rc=$?
sed 's/^/   /' "$LOGS/p21/compare-parity.log" | head -40
step_rc "compare.py: routes and VINs through /api/m/** are UNCHANGED against the baseline" $rc
grep -q '^RESULT: UNCHANGED' "$LOGS/p21/compare-parity.log" && ok "RESULT: UNCHANGED" || bad "compare.py did not say UNCHANGED"
g=$(grep '^4T1BF1FK2EU336816' "$OUT/parity/vins100/_index.tsv" | cut -f6); w=$(grep '^4T1BF1FK2EU336816' "$BASE/vins100/_index.tsv" | cut -f6)
[ -n "$g" ] && [ "$g" = "$w" ] && ok "the golden Camry (/api/m/lab/vinprice, as_of 2026-10-20) is byte for byte the baseline's answer ($g)" || echo "note: golden Camry raw sha differs from the baseline (canonical comparison above decides): got ${g:-none} baseline ${w:-none}"
gc=$(python3 "$BTOOLS/compare.py" canon "$OUT/parity/vins100/4T1BF1FK2EU336816.json"); wc=$(python3 "$BTOOLS/compare.py" canon "$BASE/vins100/4T1BF1FK2EU336816.json")
[ "$gc" = "$wc" ] && ok "the golden Camry equals the baseline after the volatile keys (timing, cache flags) are removed" || bad "the golden Camry differs from the baseline even after the volatile keys are removed"
python3 - "$BASE/vins100/4T1BF1FK2EU336816.json" "$OUT/parity/vins100/4T1BF1FK2EU336816.json" <<'PY'
import json, sys
a, b = (json.load(open(p)) for p in sys.argv[1:3])
diffs = []
def walk(x, y, p=""):
    if isinstance(x, dict) and isinstance(y, dict):
        for k in sorted(set(x) | set(y)):
            if k not in x or k not in y: diffs.append(p + "/" + k + " (only in one)")
            else: walk(x[k], y[k], p + "/" + k)
    elif isinstance(x, list) and isinstance(y, list) and len(x) == len(y):
        for i, (u, v) in enumerate(zip(x, y)): walk(u, v, p + "/%d" % i)
    elif x != y: diffs.append(p)
walk(a, b)
VOL = ("timing_s", "fit_s", "cache", "warming")
other = [d for d in diffs if not any(("/" + v) in d for v in VOL)]
print("   golden Camry, raw JSON differences against the baseline: %d, all under the baseline's declared volatile keys %s: %s" % (len(diffs), VOL, "yes" if not other else "NO: " + ", ".join(other[:6])))
sys.exit(1 if other else 0)
PY
step_rc "the only differences of the golden Camry from the baseline bytes are the wall-clock keys the baseline itself declares volatile (timing_s, fit_s, cache, warming)" $?
python3 - "$OUT/parity/oracle-direct.json" "$OUT/parity/oracle-gw.json" <<'PY'
import json, sys
a, b = (json.load(open(p)) for p in sys.argv[1:3])
diffs = []
def walk(x, y, p=""):
    if isinstance(x, dict) and isinstance(y, dict):
        for k in sorted(set(x) | set(y)):
            if k not in x or k not in y: diffs.append(p + "/" + k + " (only in one)")
            else: walk(x[k], y[k], p + "/" + k)
    elif isinstance(x, list) and isinstance(y, list) and len(x) == len(y):
        for i, (u, v) in enumerate(zip(x, y)): walk(u, v, p + "/%d" % i)
    elif x != y: diffs.append(p)
walk(a, b)
# the Oracle times its own work: timing_s per target and prices.seconds are wall-clock readings of two separate requests
VOL = ("/timing_s", "/prices/seconds", "/fit_s", "/cache", "/warming")
other = [d for d in diffs if not any(v in d for v in VOL)]
print("   the Oracle's own answer against the answer through /api/m/vin/{vin}: %d differing value(s), all wall-clock timings: %s" % (len(diffs), "yes" if not other else "NO: " + ", ".join(other[:8])))
sys.exit(1 if other else 0)
PY
step_rc "the VIN answer through /api/m/vin/{vin} equals the old Oracle's own answer, apart from the wall-clock timings of two separate requests" $?
echo "-- requests the gateway SENT to each old service in this run (its own log): lab $(runlog | grep -c '"upstream":"lab-legacy"'), oracle $(runlog | grep -c '"upstream":"oracle-legacy"'), monitor $(runlog | grep -c '"upstream":"monitor-legacy"')"
[ "$(runlog | grep -c '"upstream":"monitor-legacy"')" = 0 ] && ok "the old monitor :8600 was never asked" || bad "a request went to the old monitor"
fi

head1 "6. the route table pointed at an echo upstream: what goes upstream, roles, CSRF, 3 in flight, 120 per minute, disable"
( export PORT=$ECHO_PORT; cd "$CTX"; setsid nohup node src/gateway/test/echo-upstream.js > "$LOGS/p21/echo.log" 2>&1 < /dev/null & echo $! > "$RUN/p21-echo.pid" )
sleep 1
ECHO_PID=$(port_pids "$ECHO_PORT" | head -1)   # the pid that really listens (not a wrapper shell)
curl -fsS --max-time 3 "http://127.0.0.1:$ECHO_PORT/__stats" > /dev/null && ok "echo upstream up on 127.0.0.1:$ECHO_PORT (pid $ECHO_PID)" || bad "echo upstream did not start"
e2e echo > "$LOGS/p21/e2e-echo.log" 2>&1; rc=$?
cat "$LOGS/p21/e2e-echo.log"
step_rc "stage-e2e echo phase" $rc
kill "$ECHO_PID" 2>/dev/null; ECHO_PID=""

head1 "7. restore, stop, live untouched"
cp "$CTX/dist/gateway/gateway.routes.json" "$ROUTES"
same_json "$ROUTES" "$R/apps/backend/src/gateway/gateway.routes.json" && ok "the committed route table is back in place (every family -> the merged Python app)" || bad "route table not restored"
leak=0
for s in "$pgpw" "$TRUSTED"; do [ -n "$s" ] && runlog | grep -qF -f <(printf %s "$s") && leak=1; done
[ "$leak" = 0 ] && ok "no secret value in the API log" || bad "a secret value appears in the API log"
echo "-- API log: errors"
runlog | grep -E 'ERROR|Unhandled' | sed 's/\x1b\[[0-9;]*m//g' | sed -E 's#(postgres(ql)?://[^:/@ ]+:)[^@ ]*@#\1***@#g' | cut -c1-200 | head -10 | sed 's/^/   log: /'
echo "-- the gateway's own log lines (route, upstream, status, ms), last 5:"
runlog | grep '"ev":"gateway"' | tail -5 | sed -E 's/.*(\{"ev".*\})/   \1/' | cut -c1-230
echo "API RSS after the run: $(awk '/VmRSS/{print int($2/1024)" MB"}' /proc/$PID/status)"
bash "$API" stop --port 3101
port_bound 3101 && bad "port 3101 is still bound after the stop" || ok "stage API stopped; port 3101 is free again"
manifest "$MA"
if diff "$MB" "$MA" > /dev/null; then ok "public manifest (rows and content hashes of all $(wc -l < "$MA") legacy tables) identical before and after"; else bad "a legacy table changed:"; diff "$MB" "$MA" | head; fi
n=$("$PGS" psql -d "$STAGE_DB" -At -c "select count(*) from users where email like '%@p21-e2e.invalid'")
[ "$n" = 0 ] && ok "no throw-away user left in the stage database" || bad "$n throw-away users left"
bash "$P/tools/stage/live-untouched.sh" > "$LOGS/p21/live-untouched.log" 2>&1; rc=$?
tail -3 "$LOGS/p21/live-untouched.log"; step_rc "live-untouched after the run" $rc
echo "elapsed $(( $(date +%s) - T0 )) s"
pgpw=""; TRUSTED=""

echo
if [ "$FAIL" = 0 ]; then echo "P2.1: ALL GREEN"; exit 0; else echo "P2.1: FAILED"; exit 1; fi

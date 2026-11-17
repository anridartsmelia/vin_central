#!/usr/bin/env bash
# tools/ci/P2.9.sh - verification of P2.9 "Web foundation (apps/frontend-next)" (plan section 9, Phase 2). RUNS ON THE GPU HOST ONLY,
# through tools/ci-host.sh P2.9 (log and exit file in ~/platform/logs/ci). Nothing here touches a live tree, a live port or the
# live database. The browser tests run against e2e/stub-server.mjs on 127.0.0.1:3191 (not a live or stage port), a stand-in for the
# door that implements the session and gateway contract and replays the answers P0.7 captured (read only).
#
# The code under test is the release synced by tools/sync-stage.sh --label p29 (override: P29_LABEL). It never repoints
# ~/platform/current-stage. node and npm are the host's user-space ones (~/envs/apps); the browser is the host's chromium-1134 with
# playwright 1.47.0 and its libraries in ~/envs/chromelibs.
#
#   0  preconditions (release, node, memory, ports, the pinned browser)
#   1  DevOps-owned files in apps/frontend-next are byte-identical to apps/frontend's (and to the manifest)
#   2  npm ci from the committed lock
#   3  the generated access policy equals docs/contracts/route-policy.json
#   4  tsc -b and vite build into apps/frontend-next/dist; entry chunk size (limit 250 kB gzip, English); no Georgian dictionary in it
#   5  i18n:check, tips:check
#   6  unit tests (vitest)
#   7  vin-central's whole stylesheet through the .vc-legacy scoper
#   8  browser tests (playwright, headless chromium): login, logout, 401 mid-session, deep link reload, role-gated menu, Georgian, 202
#   9  the REAL stage Nest at :3101 serves this build and its session works with the real error codes: starts it with tools/stage/api.sh
#      (loopback, stage database), seeds three throw-away users, runs e2e/real-door.spec.ts, removes the users, stops it. NOT RUN (said so,
#      never a pass) when :3101 is already bound by someone else or the stage API build (P2.2's) does not exist
#  10  live-untouched
SCRIPT=ci-p29
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
LABEL=${P29_LABEL:-p29}
R=${P29_RELEASE:-$P/releases/$LABEL/platform}
APP=$R/apps/frontend-next
OUT=$LOGS/p29
STUB_PORT=3191
FAIL=0
T0=$(date +%s)
mkdir -p "$OUT"
ok()   { echo "ok:   $*"; }
bad()  { echo "FAIL: $*"; FAIL=1; }
head1() { echo; echo "== $*"; }
step_rc() { if [ "$2" = 0 ]; then ok "$1"; else bad "$1 (exit $2)"; fi; }
export VIN_STAGE=1 VIN_PLATFORM_ROLE=batch
export PATH="$HOME/envs/apps/bin:$PATH"
export CI=1 npm_config_audit=false npm_config_fund=false npm_config_update_notifier=false
job() { if command -v taskset >/dev/null 2>&1 && [ "$(nproc --all)" -ge 40 ]; then nice -n 10 taskset -c 8-39 "$@"; else nice -n 10 "$@"; fi; }
gz() { gzip -9 -c "$1" | wc -c; }

head1 "0. preconditions"
[ -f "$APP/package.json" ] || { echo "no release at $R (laptop: tools/sync-stage.sh --label $LABEL)"; exit 2; }
echo "release: $(cat "$R/.release-info" 2>/dev/null)"
echo "node $(node -v), npm $(npm -v)"
av=$(mem_avail_mb); echo "MemAvailable ${av} MB"
[ "$av" -ge 6000 ] || { echo "not enough free memory (vite build and chromium need about 2 GB; memguard stops stage jobs below 12 GB)"; exit 2; }
if port_bound "$STUB_PORT"; then echo "port $STUB_PORT is already bound"; exit 2; fi
is_live_port "$STUB_PORT" && { echo "port $STUB_PORT is a live port"; exit 2; }
CHROME=$HOME/.cache/ms-playwright/chromium-1134/chrome-linux/chrome
[ -x "$CHROME" ] && ok "pinned browser present: chromium-1134" || bad "chromium-1134 not found at $CHROME"
[ -d "$HOME/envs/chromelibs/lib" ] && ok "browser libraries present (~/envs/chromelibs/lib)" || bad "no ~/envs/chromelibs/lib"
BASE=$P/baseline/routes
[ -f "$BASE/vinprice.json" ] && ok "baseline answers present for the stub ($(ls "$BASE"/*.json | wc -l) routes)" || echo "note: no baseline routes: the stub serves built-in fallbacks and the Car-page checks will fail"
bash "$P/tools/stage/live-untouched.sh" > "$OUT/live-untouched-before.log" 2>&1; step_rc "live-untouched before" $?

head1 "1. DevOps-owned files: byte for byte"
nbad=0
for f in Dockerfile nginx.conf .dockerignore .gitlab-ci.yml docker-entrypoint.d/40-vin-config.sh; do
  if cmp -s "$R/apps/frontend/$f" "$APP/$f"; then echo "  same: $f"; else echo "  DIFFERENT: $f"; nbad=$((nbad+1)); fi
done
[ "$nbad" = 0 ] && ok "5 DevOps files in apps/frontend-next equal apps/frontend's" || bad "$nbad DevOps file(s) differ"
nbad=0
while read -r sum f; do
  case "$f" in apps/frontend/*) rel=${f#apps/frontend/}; got=$(sha256sum "$APP/$rel" | cut -d' ' -f1); [ "$got" = "$sum" ] || { echo "  manifest mismatch: $rel"; nbad=$((nbad+1)); };; esac
done < <(grep -v '^#' "$R/deploy/devops-owned.sha256" | grep -v '^$')
[ "$nbad" = 0 ] && ok "and equal the sha256 in deploy/devops-owned.sha256" || bad "$nbad file(s) differ from the manifest"
bash "$R/tools/hygiene/check-devops-owned.sh" "$R" > "$OUT/devops-owned.log" 2>&1; step_rc "tools/hygiene/check-devops-owned.sh on the release: $(tail -1 "$OUT/devops-owned.log")" $?
diff -q "$APP/public/config.js" "$R/apps/frontend/public/config.js" > /dev/null && ok "public/config.js equals apps/frontend's" || bad "public/config.js differs from apps/frontend's"
grep -q "npm run build\|RUN npm run build" "$APP/Dockerfile" && grep -q '"build": "tsc -b && vite build"' "$APP/package.json" && ok "the Dockerfile's 'npm run build' exists and builds to dist/ (vite outDir 'dist')" || bad "build script or Dockerfile mismatch"

cd "$APP" || exit 2

head1 "2. npm ci"
t=$(date +%s)
job npm ci > "$OUT/npm-ci.log" 2>&1; rc=$?
tail -3 "$OUT/npm-ci.log"
step_rc "npm ci from the committed package-lock.json ($(( $(date +%s) - t )) s)" $rc
[ $rc = 0 ] || exit 1
echo "playwright $(npx playwright --version 2>&1 | tail -1), vite $(node -p "require('./node_modules/vite/package.json').version"), vitest $(node -p "require('./node_modules/vitest/package.json').version"), typescript $(node -p "require('./node_modules/typescript/package.json').version")"
[ "$(node -p "require('./node_modules/@playwright/test/package.json').version")" = 1.47.0 ] && ok "@playwright/test is exactly 1.47.0 (the host's chromium-1134)" || bad "@playwright/test is not 1.47.0"

DOCKER_NODE=$(sed -n 's/^FROM node:\([0-9]*\).*/\1/p' Dockerfile | head -1)
echo "DevOps's Dockerfile builds with node ${DOCKER_NODE:-?} (the host runs $(node -v))"
# every REQUIRED package of the lock must accept the Dockerfile's node major (the host cannot run that node, so this reads the lock's
# engines fields). An optional package that does not (a platform binary such as rollup's @napi-rs/lzma-linux-x64-gnu, which wants
# node 22.20) is skipped by npm on that node, not an error: listed, not counted.
node -e '
  const semver = require(process.env.HOME + "/envs/apps/lib/node_modules/npm/node_modules/semver");
  const major = process.argv[1]; const lock = require("./package-lock.json");
  const v = major + ".0.0", bad = [], skipped = [];
  for (const [name, p] of Object.entries(lock.packages)) {
    const r = p.engines && p.engines.node;
    if (r && !semver.satisfies(v, r) && !semver.satisfies(major + ".99.0", r)) (p.optional ? skipped : bad).push(name + " needs node " + r);
  }
  if (skipped.length) console.log("optional, skipped by npm on node " + major + ": " + skipped.join("; "));
  if (bad.length) { console.log(bad.join("\n")); process.exit(1); }
  console.log("all " + Object.keys(lock.packages).length + " packages of the lock accept node " + major + " (optional ones that do not are skipped)");
' "${DOCKER_NODE:-20}"; step_rc "the lock is installable with the Dockerfile's node ${DOCKER_NODE:-20}" $?

head1 "3. the generated access policy equals the contract"
job node scripts/gen-access-stopgap.mjs --check; step_rc "access.generated.ts matches docs/contracts/route-policy.json" $?

head1 "4. tsc -b and vite build"
t=$(date +%s)
rm -rf dist
job npm run build > "$OUT/build.log" 2>&1; rc=$?
tail -14 "$OUT/build.log"
step_rc "npm run build (tsc -b && vite build) ($(( $(date +%s) - t )) s)" $rc
[ $rc = 0 ] || { grep -n "error" "$OUT/build.log" | head -40; exit 1; }
[ -f dist/index.html ] && [ -f dist/config.js ] && ok "dist/index.html and dist/config.js exist" || bad "dist is missing index.html or config.js"
ENTRY=$(grep -o 'src="[^"]*assets/[^"]*\.js"' dist/index.html | head -1 | sed 's/^src="//; s/"$//; s#^\./##')
[ -f "dist/$ENTRY" ] || ENTRY=$(sed -n 's/.*src="\.\/\(assets\/index-[^"]*\.js\)".*/\1/p' dist/index.html | head -1)
raw=$(wc -c < "dist/$ENTRY"); g=$(gz "dist/$ENTRY")
echo "entry chunk: $ENTRY  raw $raw bytes, gzip -9 $g bytes ($(( g / 1000 )) kB)"
LIMIT=250000
[ "$g" -le "$LIMIT" ] && ok "entry chunk $g bytes gzip <= $LIMIT (limit 250 kB, English)" || bad "entry chunk $g bytes gzip > $LIMIT"
echo "all chunks:"; for f in dist/assets/*.js; do printf '  %-44s raw %8d  gzip %7d\n' "$(basename "$f")" "$(wc -c < "$f")" "$(gz "$f")"; done
echo "css:"; for f in dist/assets/*.css; do printf '  %-44s raw %8d  gzip %7d\n' "$(basename "$f")" "$(wc -c < "$f")" "$(gz "$f")"; done
tot=0; for f in dist/assets/*.js; do tot=$((tot + $(gz "$f"))); done; echo "all JS chunks together: $tot bytes gzip; dist total $(du -sk dist | cut -f1) kB"
geo() { node -e 'const s=require("fs").readFileSync(process.argv[1],"utf8");console.log((s.match(/[Ⴀ-ჿ]/g)||[]).length)' "$1"; }
geo_entry=$(geo "dist/$ENTRY")
geo_max=0; geo_file=none
for f in dist/assets/*.js; do n=$(geo "$f"); if [ "$n" -gt "$geo_max" ]; then geo_max=$n; geo_file=$(basename "$f"); fi; done
echo "Georgian letters: $geo_entry in the entry chunk; the largest holder is $geo_file with $geo_max"
[ "$geo_entry" -lt 20000 ] && [ "$geo_max" -gt 50000 ] && [ "$(basename "dist/$ENTRY")" != "$geo_file" ] \
  && ok "the Georgian dictionaries are a separate chunk ($geo_file), not in the English entry" || bad "the Georgian dictionaries are in the entry chunk or missing"
nchunks=$(ls dist/assets/*.js | wc -l)
[ "$nchunks" -ge 8 ] && ok "route-level lazy chunks: $nchunks JS files" || bad "only $nchunks JS file(s): pages are not split"
grep -q 'woff2' <(ls dist/assets) && ok "Georgian font files emitted ($(ls dist/assets/*.woff2 | wc -l))" || bad "no woff2 in dist/assets"
cat > "$OUT/bundle.json" <<EOF
{"entry":"$ENTRY","entry_raw_bytes":$raw,"entry_gzip_bytes":$g,"limit_gzip_bytes":$LIMIT,"js_chunks":$nchunks,"js_gzip_total_bytes":$tot,"georgian_letters_in_entry":$geo_entry,"georgian_chunk":"$geo_file","georgian_letters_in_chunk":$geo_max}
EOF

head1 "5. i18n:check and tips:check"
job npm run -s i18n:check > "$OUT/i18n-check.log" 2>&1; rc=$?
sed -n '1,4p;/^No errors/p;/^FAILED/p' "$OUT/i18n-check.log"
grep -E '^(ERROR|WARN) ' "$OUT/i18n-check.log" | cut -c1-150 | head -20
step_rc "i18n:check (keys, JSX prose, duplicates, glued suffixes, ban list)" $rc
[ $rc = 0 ] || sed -n '1,80p' "$OUT/i18n-check.log"
job npm run -s tips:check > "$OUT/tips-check.log" 2>&1; rc=$?
tail -12 "$OUT/tips-check.log"
step_rc "tips:check (Num explain, Field, no native title=, no direct localStorage)" $rc

head1 "6. unit tests"
job npx vitest run --reporter=default > "$OUT/vitest.log" 2>&1; rc=$?
grep -E '(✓|✗|×|FAIL|Test Files|Tests|Duration)' "$OUT/vitest.log" | tail -30
step_rc "vitest" $rc
[ $rc = 0 ] || sed -n '1,120p' "$OUT/vitest.log"

head1 "7. vin-central's stylesheet through the .vc-legacy scoper"
job node scripts/scope-legacy-css.mjs ../frontend/src/styles.css --out "$OUT/vc-legacy.scoped.css" --report 2> "$OUT/scope-legacy.log"; rc=$?
head -3 "$OUT/scope-legacy.log"
step_rc "scope-legacy-css: no unscoped selector ($(wc -c < "$OUT/vc-legacy.scoped.css") bytes out)" $rc

head1 "8. browser tests (headless chromium-1134, playwright 1.47.0)"
rm -rf test-results
# Without FONTCONFIG_FILE chromium-1134 crashes on its first page (measured): the host has no system fontconfig.
export LD_LIBRARY_PATH="$HOME/envs/chromelibs/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" FONTCONFIG_FILE="$HOME/envs/chromelibs/etc/fonts/fonts.conf"
export STUB_PORT BASELINE_ROUTES="$BASE"
job npx playwright test > "$OUT/playwright.log" 2>&1; rc=$?
grep -E '^\s+(✓|✘|-|[0-9]+ (passed|failed|skipped|flaky))|passed|failed' "$OUT/playwright.log" | tail -50
step_rc "playwright" $rc
[ $rc = 0 ] || sed -n '1,160p' "$OUT/playwright.log"
if [ -f test-results/report.json ]; then
  node -e 'const r=require("./test-results/report.json");const s=r.stats;console.log(`   playwright: ${s.expected} passed, ${s.unexpected} failed, ${s.skipped} skipped, ${s.flaky} flaky, ${Math.round(s.duration/1000)} s`)'
fi
rm -rf "$OUT/shots"; mkdir -p "$OUT/shots"; cp test-results/shots/*.png "$OUT/shots/" 2>/dev/null
echo "   screenshots: $(ls "$OUT/shots" 2>/dev/null | wc -l) in $OUT/shots"
port_bound "$STUB_PORT" && bad "the stub is still listening on $STUB_PORT" || ok "the stub server stopped (port $STUB_PORT free)"

head1 "9. the REAL stage door (Nest, :3101) serves this build and its session works with the real error codes"
# Starts the stage API with tools/stage/api.sh (role api, loopback, stage database only) pointing SERVE_WEB_DIR at THIS build, makes three
# throw-away users (@p29-e2e.invalid, random passwords in a mode-600 file, removed at the end), runs e2e/real-door.spec.ts, and stops the API.
# Never touches an API somebody else started: if :3101 is already bound the step is NOT RUN (said so, not counted as a pass).
API=$P/tools/stage/api.sh
CTXB=$P/scratch/p22-ctx
PGENV=$ENVDIR/stage-pg.env
REALDIR=$P/scratch/p29; mkdir -p "$REALDIR"; chmod 700 "$REALDIR"
CREDS=$REALDIR/real-creds.json
real_cleanup() {
  [ -n "${PGPW:-}" ] && ( cd "$APP" && export P22_CTX=$CTXB PGHOST=127.0.0.1 PGPORT=$PG_PORT PGUSER=vin_core PGDATABASE=$STAGE_DB PGPASSWORD=$PGPW && node e2e/real-door/seed.cjs cleanup ) > "$OUT/real-cleanup.log" 2>&1
  rm -f "$CREDS"
  [ "${STARTED_API:-0}" = 1 ] && bash "$API" stop --port 3101 > /dev/null 2>&1
  STARTED_API=0
}
trap 'real_cleanup; PGPW=""' EXIT
STARTED_API=0; PGPW=""
if port_bound 3101; then
  echo "NOT RUN: :3101 is already bound (by pid $(port_pids 3101 | tr '\n' ' ')): not started by this run, so not used (a real user's session test needs a database write)."
  echo "         Static serving of the build there can be checked by hand: curl http://127.0.0.1:3101/ and /config.js"
elif [ ! -f "$API" ] || [ ! -f "$CTXB/dist/main.js" ] || [ ! -f "$CTXB/node_modules/pg/package.json" ]; then
  echo "NOT RUN: the stage API is not built ($API and $CTXB/dist/main.js are P2.2's; tools/ci/P2.9.sh runs this step when they exist)."
else
  "$P/tools/stage/pg-stage.sh" status > /dev/null 2>&1 || { echo "the stage cluster is not running"; exit 2; }
  PGPW=$(envget "$PGENV" STAGE_PG_VIN_CORE_PASSWORD) || { echo "cannot read the vin_core stage password"; exit 2; }
  bash "$API" start --port 3101 --web "$APP/dist" --legacy false > "$OUT/real-api-start.log" 2>&1; rc=$?
  tail -2 "$OUT/real-api-start.log"
  step_rc "tools/stage/api.sh start --port 3101 --web <this build's dist>" $rc
  if [ $rc = 0 ]; then
    STARTED_API=1
    APIPID=$(cat "$RUN/api-3101.pid")
    tr '\0' '\n' < "/proc/$APIPID/environ" | grep -qx "SERVE_WEB_DIR=$APP/dist" && ok "the API's SERVE_WEB_DIR is this build ($APP/dist)" || bad "the API does not serve this build"
    ss -Hltn | awk '{print $4}' | grep -E '[:.]3101$' | grep -qv '^127\.0\.0\.1:' && bad "port 3101 listens beyond loopback" || ok "port 3101 listens on 127.0.0.1 only"
    ( cd "$APP" && export P22_CTX=$CTXB PGHOST=127.0.0.1 PGPORT=$PG_PORT PGUSER=vin_core PGDATABASE=$STAGE_DB PGPASSWORD=$PGPW && node e2e/real-door/seed.cjs seed "$CREDS" ) > "$OUT/real-seed.log" 2>&1; rc=$?
    cat "$OUT/real-seed.log"; step_rc "three throw-away users seeded in the stage database" $rc
    if [ $rc = 0 ]; then
      rm -rf test-results
      ( export E2E_REAL=1 E2E_BASE_URL=http://127.0.0.1:3101 E2E_CREDS=$CREDS P22_CTX=$CTXB PGHOST=127.0.0.1 PGPORT=$PG_PORT PGUSER=vin_core PGDATABASE=$STAGE_DB PGPASSWORD=$PGPW
        job npx playwright test ) > "$OUT/playwright-real.log" 2>&1; rc=$?
      # a password must not be in any log
      leak=0
      for pw in $(node -e 'const c=require(process.argv[1]);for(const k of Object.keys(c))console.log(c[k].password)' "$CREDS"); do
        if grep -qF -- "$pw" "$OUT/playwright-real.log" "$OUT/real-seed.log" "$LOGS/stage-api-3101.log" 2>/dev/null; then leak=1; fi
      done
      [ "$leak" = 0 ] && ok "no throw-away password appears in the test log, the seed log or the API log" || { bad "a password appears in a log (scrubbing it)"; for pw in $(node -e 'const c=require(process.argv[1]);for(const k of Object.keys(c))console.log(c[k].password)' "$CREDS"); do sed -i "s|$pw|<password>|g" "$OUT/playwright-real.log"; done; }
      grep -E '^\s+(✓|✘|-|[0-9]+ (passed|failed|skipped))|passed|failed|deactivated account signed out after' "$OUT/playwright-real.log" | tail -20
      step_rc "playwright against the real door" $rc
      [ $rc = 0 ] || sed -n '1,120p' "$OUT/playwright-real.log"
      cp test-results/shots/real-*.png "$OUT/shots/" 2>/dev/null
      echo "   screenshots: $(ls "$OUT/shots" | wc -l) in $OUT/shots"
    fi
    echo "-- API log: errors and secrets"
    grep -ciE 'error|exception' "$LOGS/stage-api-3101.log" | sed 's/^/   lines mentioning an error: /'
    real_cleanup
    cat "$OUT/real-cleanup.log"
    port_bound 3101 && bad "the stage API is still listening on 3101" || ok "the stage API is stopped (port 3101 free) and the throw-away users are removed"
  fi
fi

head1 "10. live-untouched"
bash "$P/tools/stage/live-untouched.sh" > "$OUT/live-untouched-after.log" 2>&1; step_rc "live-untouched after" $?
tail -3 "$OUT/live-untouched-after.log"

head1 "summary"
echo "elapsed $(( $(date +%s) - T0 )) s"
[ "$FAIL" = 0 ] && echo "P2.9 ALL GREEN" || echo "P2.9 FAILED (see FAIL lines above)"
exit $FAIL

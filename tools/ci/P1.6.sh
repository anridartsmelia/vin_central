#!/usr/bin/env bash
# tools/ci/P1.6.sh - the P1.6 verification (DevOps package, early draft): HOST ONLY. Run through tools/ci-host.sh P1.6.
#
# Checks (plan section 9, P1.6: "gen-host.py output starts a supervisor on stage with a no-op program; the files list exactly
# the env key NAMES (grep finds no values)"):
#   1  the manifest passes --check (structure, ports, roles, secrets rules, key names equal deploy/CONFIG.md)
#   2  the check BITES: ten mutated copies of the manifest and one bad env directory each fail for the expected reason
#   3  gen-host.py refuses a protected --out, a non-renderable environment and an unknown service
#   4  stage render: seven programs, launchers pass bash -n, role and stage markers, gates, cores and nice, no live port, a
#      second render is byte-identical, GENERATED.sha256 verifies
#   5  launcher behaviour on a FAKE platform root with a fixture service: env parsed not sourced, static values win, fail-fast
#      on a missing or empty key, mode 600 enforced, the secret never appears in the output
#   6  a PRIVATE supervisord (own socket, scratch dir) starts the rendered no-op program: RUNNING, role and stage markers in
#      /proc/<pid>/environ, nice and cores as rendered, clean stop, nothing left behind
#   7  Kubernetes values drafts: sixteen files, key-placement invariants (private key only in the backend, ClickHouse only in
#      batch and gpu, models ClusterIP with ingress only from the backend, dealers volume only in batch and gpu, GPU on the gpu
#      pool), names only, deterministic
#   8  deploy/DEVOPS-PLATFORM.md: generated table equals the manifest, required topics present; two bad copies fail
#   9  the host env files carry only key names the manifest lists, mode 600, every required key present (names and booleans only)
#  10  NO VALUE anywhere: every secret-like value of ~/platform/env/*.env is searched for (programmatically, nothing printed) in the
#      repository files and every generated file; the scanner is proven by a canary
#  11  tools/stage/live-untouched.sh is OK
# Nothing here starts a platform program, binds a port, writes outside ~/platform/scratch/p16, or touches a live path.
set -u
export LC_ALL=C
P=$HOME/platform
REL=${P16_RELEASE:-$P/releases/p16/platform}
[ "$(uname -s)" = Linux ] || { echo "P1.6.sh runs on the host only"; exit 2; }
[ -f "$REL/deploy/services.yaml" ] || { echo "no staged copy at $REL (laptop: tools/sync-stage.sh --label p16)"; exit 2; }
PY=python3
"$PY" -c 'import yaml' 2>/dev/null || PY=$P/scratch/venv-contracts/bin/python
"$PY" -c 'import yaml' 2>/dev/null || { echo "no PyYAML for $PY"; exit 2; }
VT=$P/venv-tools/bin
GH=$REL/tools/gen-host.py
GV=$REL/tools/gen-helm-values.py
CFG=$REL/deploy/CONFIG.md
MAN=$REL/deploy/services.yaml
DOC=$REL/deploy/DEVOPS-PLATFORM.md
[ -f "$DOC" ] || DOC=""      # the DevOps request document is kept out of the repository; section 8 is then skipped
SCR=$P/scratch/p16
rm -rf "$SCR"; mkdir -p "$SCR"
pass=0; fail=0
ok()  { echo "PASS  $*"; pass=$((pass+1)); }
bad() { echo "FAIL  $*"; fail=$((fail+1)); }
section() { echo; echo "== $*"; }

cleanup() {
  if [ -f "$SCR/smoke/run/s.pid" ]; then
    "$VT/supervisorctl" -c "$SCR/smoke/supervisord.conf" shutdown >/dev/null 2>&1 || true
    sleep 1
    kill -TERM "$(cat "$SCR/smoke/run/s.pid" 2>/dev/null)" 2>/dev/null || true
  fi
}
trap cleanup EXIT

echo "== P1.6 verification  $(date -u +%FT%TZ)  host $(hostname)"
echo "release $REL ($(cat "$REL/.release-info" 2>/dev/null | cut -c1-120))"
echo "manifest sha256 $(sha256sum "$MAN" | cut -c1-16)  python $($PY --version 2>&1)"

# ------------------------------------------------------------------------------------------------------------------
section "1. manifest check"
out=$("$PY" "$GH" --check 2>&1); rc=$?
echo "$out" | tail -3
[ $rc = 0 ] && ok "gen-host.py --check: $(echo "$out" | tail -1)" || { echo "$out" | grep FAIL; bad "gen-host.py --check failed"; }
out=$("$PY" "$GV" --check 2>&1); rc=$?
[ $rc = 0 ] && ok "gen-helm-values.py --check: $(echo "$out" | tail -1)" || { echo "$out" | grep FAIL; bad "gen-helm-values.py --check failed"; }

# ------------------------------------------------------------------------------------------------------------------
section "2. the check bites (mutated manifests and a bad env directory must fail for the expected reason)"
mutate() { # NAME SEDEXPR EXPECTED-FRAGMENT
  local n=$1 expr=$2 want=$3 d out rc
  d=$SCR/neg/$n/deploy; mkdir -p "$d"
  cp "$MAN" "$d/services.yaml"
  sed -i -e "$expr" "$d/services.yaml"
  if cmp -s "$MAN" "$d/services.yaml"; then bad "mutation $n did not change the file (the test is vacuous)"; return; fi
  out=$("$PY" "$GH" --check --manifest "$d/services.yaml" --config-md "$CFG" 2>&1); rc=$?
  if [ $rc != 0 ] && echo "$out" | grep -qF "$want"; then ok "mutation $n is rejected ($want)"; else bad "mutation $n: rc=$rc, expected a FAIL containing: $want"; echo "$out" | grep FAIL | head -3; fi
}
mutate secret-static  's|- { name: DATABASE_URL, required: true, secret: true }|- { name: DATABASE_URL, required: true, secret: true, static: { all: "x" } }|' 'secret key DATABASE_URL must carry no static value'
mutate extra-key      '/- { name: JWT_SECRET,/a\      - { name: BOGUS_KEY, required: false, secret: false }' "BOGUS_KEY"
mutate live-port      's|ports: { stage: 3101, rehearsal: 3201, host-final: 3001 }|ports: { stage: 3001, rehearsal: 3201, host-final: 3001 }|' 'is a LIVE demo port'
mutate host-bind      's|static: { host: "127.0.0.1" } }|static: { host: "0.0.0.0" } }|' 'HOST on stage must be 127.0.0.1'
mutate credential     's|static: { all: "12h" }|static: { all: "AbCdEf0123456789AbCdEf0123456789AbCdEf" }|' 'looks like a credential'
mutate role           's|role: tailer|role: wizard|' 'not an allow-listed VIN_PLATFORM_ROLE'
mutate oracle-live    's|http://127.0.0.1:1"|http://127.0.0.1:8110"|' 'VIN_ORACLE_URL on stage must point at a closed non-live port'
mutate live-env-unset 's|^      - { name: VIN_CENTRAL_HOME,.*$||' 'VIN_CENTRAL_HOME must be set on stage'
mutate live-env-live  's|"{HOME}/platform/run/no-vin-central/absent.env"|"{HOME}/VIN-Intelligence-Platform-Docs/apps/backend/.env"|' 'VINCENTRAL_ENV on stage must be a static value under'
mutate data-root      's|data_root: "{HOME}/platform/data"|data_root: "{HOME}/vin-demand-lab/backend/data"|' 'DATA_ROOT on stage must be'
mutate models-nodeport 's|service_type: ClusterIP|service_type: NodePort|' 'models must be ClusterIP'
mutate clickhouse-leak 's|^\(      command: \["python", "-m", "platform_models.worker.tailer"\]\)$|\1\n      egress_extra: [clickhouse]|' 'only batch and gpu pods may reach ClickHouse'

mkdir -p "$SCR/negenv"; chmod 700 "$SCR/negenv"
( umask 133; printf 'DATABASE_URL_BATCH=dummy\nSERVICE_TOKEN=dummy\nFOO_BAR=x\n' > "$SCR/negenv/stage-batch.env" )
out=$("$PY" "$GH" --check-env-files "$SCR/negenv" 2>&1); rc=$?
if [ $rc != 0 ] && echo "$out" | grep -qF 'key names the manifest does not list' && echo "$out" | grep -qF 'must be 600'; then
  ok "a bad env directory is rejected (an unlisted key name, mode 644)"; else bad "bad env directory not rejected as expected (rc=$rc)"; fi

# ------------------------------------------------------------------------------------------------------------------
section "3. refusals"
expect_rc() { # DESCRIPTION EXPECTED-RC COMMAND...
  local d=$1 want=$2; shift 2
  local out rc; out=$("$@" 2>&1); rc=$?
  [ "$rc" = "$want" ] && ok "$d (rc $rc)" || { bad "$d: rc $rc, expected $want"; echo "$out" | tail -2; }
}
expect_rc "--out inside ~/platform/supervisor is refused" 3 "$PY" "$GH" --env stage --out "$P/supervisor/p16-refusal-test"
[ ! -e "$P/supervisor/p16-refusal-test" ] && ok "nothing was created in ~/platform/supervisor" || bad "refused render still created a path"
expect_rc "--out inside ~/platform/bin is refused" 3 "$PY" "$GH" --env stage --out "$P/bin/x"
expect_rc "--out inside the live oracle tree is refused" 3 "$PY" "$GH" --env stage --out "$HOME/vin-oracle/p16-refusal-test"
[ ! -e "$HOME/vin-oracle/p16-refusal-test" ] && ok "nothing was created in ~/vin-oracle" || bad "refused render created a path in a live tree"
expect_rc "environment rehearsal is not renderable" 3 "$PY" "$GH" --env rehearsal --out "$SCR/x1"
expect_rc "environment host-final is not renderable" 3 "$PY" "$GH" --env host-final --out "$SCR/x2"
expect_rc "an unknown service is refused" 2 "$PY" "$GH" --env stage --only nosuch --out "$SCR/x3"
expect_rc "a k8s environment is not a host environment" 2 "$PY" "$GH" --env k8s-test --out "$SCR/x4"
expect_rc "--out is required" 2 "$PY" "$GH" --env stage

# ------------------------------------------------------------------------------------------------------------------
section "4. stage render"
out=$("$PY" "$GH" --env stage --out "$SCR/out-stage" 2>&1); rc=$?
echo "$out" | tail -2
[ $rc = 0 ] && ok "stage render succeeded" || bad "stage render failed (rc $rc)"
want="stage-api stage-api-replica2 stage-batch stage-estimate stage-gpu stage-models stage-tailer"
have=$(ls "$SCR/out-stage/bin" 2>/dev/null | tr '\n' ' ' | sed 's/ $//')
[ "$have" = "$want" ] && ok "seven programs: $have" || bad "program set is '$have', expected '$want'"
[ "$(ls "$SCR/out-stage/conf.d" | wc -l)" = 7 ] && ok "seven supervisor files" || bad "conf.d does not hold seven files"
role_of() { case "$1" in stage-api|stage-api-replica2|stage-models) echo api;; stage-estimate) echo estimate;; stage-batch) echo batch;; stage-gpu) echo gpu;; stage-tailer) echo tailer;; esac; }
for prog in $want; do
  f=$SCR/out-stage/bin/$prog; c=$SCR/out-stage/conf.d/$prog.conf; r=$(role_of "$prog"); e=0
  bash -n "$f" 2>/dev/null || { e=1; echo "  $prog: bash -n failed"; }
  grep -q '^export VIN_STAGE=1$' "$f" || { e=1; echo "  $prog: no VIN_STAGE export"; }
  grep -q "^export VIN_PLATFORM_ROLE=$r\$" "$f" || { e=1; echo "  $prog: no role export ($r)"; }
  grep -qF "environment=VIN_STAGE=\"1\",VIN_PLATFORM_ROLE=\"$r\"" "$c" || { e=1; echo "  $prog: conf lacks the role marker"; }
  grep -q '^autostart=false$' "$c" || { e=1; echo "  $prog: autostart is not false"; }
  grep -q '^\[program:'"$prog"'\]$' "$c" || { e=1; echo "  $prog: program section name wrong"; }
  grep -q 'lib.sh' "$f" && grep -q 'load_env' "$f" || { e=1; echo "  $prog: no lib.sh or env parsing"; }
  [ -x "$f" ] || { e=1; echo "  $prog: launcher not executable"; }
  [ $e = 0 ] && ok "$prog: syntax, role=$r, stage marker, autostart=false" || bad "$prog: launcher or conf is wrong"
done
for prog in stage-models stage-estimate stage-batch stage-gpu; do
  grep -q 'tools/stage/can-start.sh' "$SCR/out-stage/bin/$prog" && ok "$prog runs the memory gate (can-start.sh)" || bad "$prog has no can-start gate"
done
for prog in stage-api stage-api-replica2 stage-tailer; do
  grep -q 'can-start.sh' "$SCR/out-stage/bin/$prog" && bad "$prog should not take the heavy gate" || ok "$prog takes no heavy gate"
done
grep -q '^port_guard 3101 ' "$SCR/out-stage/bin/stage-api" && grep -q '^port_guard 3102 ' "$SCR/out-stage/bin/stage-api-replica2" \
  && grep -q '^port_guard 8199 ' "$SCR/out-stage/bin/stage-models" && ok "port guards: 3101, 3102, 8199" || bad "port guard lines wrong"
for prog in stage-models stage-estimate stage-batch stage-gpu stage-tailer; do
  grep -q '^assert_stage_data "\$DATA_ROOT"' "$SCR/out-stage/bin/$prog" || bad "$prog: no assert_stage_data"
done
grep -l '^assert_stage_data "\$DATA_ROOT"' "$SCR"/out-stage/bin/* | wc -l | grep -q '^5$' && ok "assert_stage_data in the five programs that have a DATA_ROOT" || bad "assert_stage_data placement"
for prog in stage-batch stage-gpu; do
  grep -q 'nice -n 10 taskset -c 8-39 ' "$SCR/out-stage/bin/$prog" && ok "$prog: nice 10, cores 8-39" || bad "$prog: nice or cores wrong"
done
for prog in stage-api stage-api-replica2 stage-models stage-estimate stage-tailer; do
  grep -q 'nice -n 0 taskset -c 0-7 ' "$SCR/out-stage/bin/$prog" && ok "$prog: nice 0, cores 0-7" || bad "$prog: nice or cores wrong"
done
grep -q '^numprocs=2$' "$SCR/out-stage/conf.d/stage-estimate.conf" && ok "estimate runs two processes" || bad "estimate numprocs is not 2"
if grep -rEw '3001|5190|5173|5180|8099|8110|8600|5432' "$SCR/out-stage/bin" "$SCR/out-stage/conf.d" >/dev/null; then bad "a live port appears in the stage output"; grep -rEwn '3001|5190|5173|5180|8099|8110|8600|5432' "$SCR/out-stage" | head -3; else ok "no live port in any stage launcher or conf"; fi
if grep -rEn 'echo[^;|]*\$\{?(DATABASE|JWT|SERVICE_TOKEN|ASSERTION|PASSWORD|SECRET|WORKER_TOKEN|ANTHROPIC)' "$SCR/out-stage/bin" >/dev/null; then bad "a launcher echoes a secret variable"; else ok "no launcher echoes a secret variable"; fi
if grep -q 'JWT_SECRET' "$SCR/out-stage/bin/stage-models"; then bad "JWT_SECRET is named in the models launcher"; else ok "JWT_SECRET is not named in the models launcher"; fi
grep -q 'ASSERTION_PRIVATE_KEY' "$SCR/out-stage/bin/stage-api" && ok "the api launcher requires ASSERTION_PRIVATE_KEY by name" || bad "api launcher does not require the signing key"
if grep -rq 'ASSERTION_PRIVATE_KEY' "$SCR/out-stage/bin/stage-models" "$SCR/out-stage/bin/stage-estimate" "$SCR/out-stage/bin/stage-batch" "$SCR/out-stage/bin/stage-gpu" "$SCR/out-stage/bin/stage-tailer"; then
  bad "the private signing key is named in a models launcher"; else ok "the private signing key is named in no models launcher"; fi
( cd "$SCR/out-stage" && grep -v '^#' GENERATED.sha256 | sha256sum -c --quiet - ) >/dev/null 2>&1 && ok "GENERATED.sha256 verifies" || bad "GENERATED.sha256 does not verify"
"$PY" "$GH" --env stage --out "$SCR/out-stage-2" >/dev/null 2>&1
diff -r "$SCR/out-stage" "$SCR/out-stage-2" >/dev/null 2>&1 && ok "a second render is byte-identical" || bad "render is not deterministic"
out=$("$PY" "$GH" --env stage --list 2>&1); [ "$(echo "$out" | wc -l)" = 7 ] && ok "--list shows seven programs" || bad "--list count"
echo "$out" | sed 's/^/  /'

# ------------------------------------------------------------------------------------------------------------------
section "5. launcher behaviour on a FAKE platform root (fixture service)"
FX=$SCR/fx; FP=$SCR/fakeplat
mkdir -p "$FX/deploy" "$FP/tools" "$FP/env" "$FP/logs" "$FP/run" "$FP/data"
cp -r "$REL/tools/stage" "$FP/tools/stage"
cp "$MAN" "$FX/deploy/services.yaml"
cat >> "$FX/deploy/services.yaml" <<'YAML'

  fixture-probe:
    title: "launcher test fixture"
    fixture: true
    role: tailer
    heavy: false
    status: existing
    owner: "P1.6"
    host:
      env_file: "{env_prefix}-fake.env"
      workdir: "$PLATFORM"
      command: 'echo "role=$VIN_PLATFORM_ROLE stage=$VIN_STAGE host=$HOST have_secret=${FAKE_SECRET:+yes} marker=$FAKE_MARK"'
      ports: { stage: 8299 }
      cpus: "0-7"
      nice: 10
      numprocs: 1
      stop_wait_s: 5
      start_secs: 1
    k8s: null
    env:
      - { name: HOST, required: true, secret: false, static: { host: "127.0.0.1" } }
      - { name: FAKE_SECRET, required: true, secret: true }
      - { name: FAKE_MARK, required: false, secret: false, static: { all: "fixture-ok" } }
      - { name: VIN_PLATFORM_ROLE, required: true, secret: false, envs: [host], static: { host: "tailer" } }
YAML
out=$("$PY" "$GH" --manifest "$FX/deploy/services.yaml" --config-md "$CFG" --env stage --smoke --only fixture-probe --out "$FX/out" 2>&1); rc=$?
[ $rc = 0 ] && ok "fixture rendered: $(echo "$out" | tail -1 | cut -c1-90)" || { bad "fixture render failed"; echo "$out" | tail -3; }
L=$FX/out/bin/stage-fixture-probe
FENV=$FP/env/stage-fake.env
( umask 077; printf 'FAKE_SECRET=%s\nHOST=0.0.0.0\n' "$(openssl rand -hex 16)" > "$FENV" )
fv=$(sed -n 's/^FAKE_SECRET=//p' "$FENV")
out=$(PLATFORM=$FP bash "$L" 2>&1); rc=$?
[ $rc = 0 ] && ok "fixture launcher runs (rc 0)" || { bad "fixture launcher rc $rc"; echo "$out" | tail -3; }
echo "$out" | grep -q '^role=tailer stage=1 host=127.0.0.1 have_secret=yes marker=fixture-ok$' && ok "env parsed; role and stage markers set; the manifest's static HOST wins over the env file's 0.0.0.0; the secret is present" || { bad "fixture output wrong"; echo "$out" | tail -3; }
echo "$out" | grep -qF -- "$fv" && bad "the fixture secret value appeared in the launcher output" || ok "the secret value never appears in the output"
sed -i '/^FAKE_SECRET=/d' "$FENV"
out=$(PLATFORM=$FP bash "$L" 2>&1); rc=$?
[ $rc = 6 ] && echo "$out" | grep -q 'FAKE_SECRET' && ok "a missing required key stops the launcher (rc 6) and names the key only" || bad "missing key: rc $rc"
printf 'FAKE_SECRET=\n' >> "$FENV"
out=$(PLATFORM=$FP bash "$L" 2>&1); rc=$?
[ $rc = 6 ] && ok "an empty required key stops the launcher (rc 6)" || bad "empty key: rc $rc"
printf 'FAKE_SECRET=%s\n' "$(openssl rand -hex 8)" >> "$FENV"
chmod 644 "$FENV"
out=$(PLATFORM=$FP bash "$L" 2>&1); rc=$?
[ $rc = 3 ] && echo "$out" | grep -q 'mode 600' && ok "an env file that is not mode 600 is refused (rc 3)" || bad "mode check: rc $rc"
rm -f "$FENV"
out=$(PLATFORM=$FP bash "$L" 2>&1); rc=$?
[ $rc = 3 ] && ok "a missing env file is refused (rc 3)" || bad "missing env file: rc $rc"

# ------------------------------------------------------------------------------------------------------------------
section "6. a private supervisor starts the rendered no-op program"
S=$SCR/smoke; mkdir -p "$S/run" "$S/logs" "$S/home/platform/logs"
# The program file is rendered with the DEFAULT paths (command=%(ENV_HOME)s/platform/bin/..., as it will be installed). The private
# supervisor gets a scratch HOME in which platform/bin is the render and platform/tools is the real tools directory, so supervisor's own
# %(ENV_HOME)s expansion and the launcher's $HOME/platform are both exercised, and nothing is written under the real ~/platform.
out=$("$PY" "$GH" --env stage --smoke --out "$S" 2>&1); rc=$?
ln -s "$S/bin" "$S/home/platform/bin"; ln -s "$P/tools" "$S/home/platform/tools"
grep -q '^command=%(ENV_HOME)s/platform/bin/stage-noop$' "$S/conf.d/stage-noop.conf" && ok "the program file uses the default %(ENV_HOME)s paths" || bad "default paths not rendered"
[ $rc = 0 ] && ok "no-op program rendered: $(echo "$out" | tail -1 | cut -c1-100)" || { bad "no-op render failed"; echo "$out"; }
[ "$(ls "$S/bin" | tr '\n' ' ')" = "stage-noop " ] && ok "the smoke render holds exactly stage-noop (the real set is not in it)" || bad "smoke render content: $(ls "$S/bin")"
cat > "$S/supervisord.conf" <<EOF
[unix_http_server]
file=$S/run/s.sock
chmod=0700

[supervisord]
logfile=$S/logs/supervisord.log
pidfile=$S/run/s.pid
childlogdir=$S/logs
nodaemon=false
environment=VIN_STAGE="1"

[rpcinterface:supervisor]
supervisor.rpcinterface_factory = supervisor.rpcinterface:make_main_rpcinterface

[supervisorctl]
serverurl=unix://$S/run/s.sock

[include]
files = $S/conf.d/*.conf
EOF
chmod 600 "$S/supervisord.conf"
HOME="$S/home" VIN_PLATFORM_ROLE=supervisor VIN_STAGE=1 setsid "$VT/supervisord" -i vin-p16-smoke-not-a-watchdog-job -c "$S/supervisord.conf" >/dev/null 2>&1 < /dev/null
for i in $(seq 1 20); do [ -S "$S/run/s.sock" ] && break; sleep 0.5; done
[ -S "$S/run/s.sock" ] && ok "a private supervisord is up (own socket, no port)" || bad "private supervisord did not start"
SC="$VT/supervisorctl -c $S/supervisord.conf"
st=$($SC status 2>&1); echo "$st" | sed 's/^/  /'
echo "$st" | grep -q 'stage-noop.*STOPPED' && ok "autostart=false: the program is STOPPED until started" || bad "program was not STOPPED at load"
$SC start stage-noop 2>&1 | sed 's/^/  /'
sleep 2
st=$($SC status stage-noop 2>&1); echo "  $st"
if echo "$st" | grep -q 'RUNNING'; then
  ok "stage-noop is RUNNING under the supervisor"
  pid=$($SC pid stage-noop 2>/dev/null | tr -d ' \n')
  env=$(tr '\0' '\n' < "/proc/$pid/environ" 2>/dev/null)
  echo "$env" | grep -qx 'VIN_PLATFORM_ROLE=tailer' && ok "pid $pid has VIN_PLATFORM_ROLE=tailer in its environment" || bad "role marker missing from /proc/$pid/environ"
  echo "$env" | grep -qx 'VIN_STAGE=1' && ok "pid $pid has VIN_STAGE=1" || bad "stage marker missing"
  echo "  command: $(tr '\0' ' ' < /proc/$pid/cmdline)"
  # the launcher adds 10 to the niceness it inherits (this run itself is niced by ci-host), capped at 19
  base=$(ps -o ni= -p "$(cat "$S/run/s.pid")" | tr -d ' '); want=$((base + 10)); [ "$want" -gt 19 ] && want=19
  [ "$(ps -o ni= -p "$pid" | tr -d ' ')" = "$want" ] && ok "nice +10 as rendered (supervisor $base, program $want)" || bad "nice is $(ps -o ni= -p "$pid" | tr -d ' '), expected $want (supervisor $base)"
  aff=$(taskset -cp "$pid" 2>&1 | sed 's/.*: //'); [ "$aff" = "0-7" ] && ok "cores 0-7 as rendered" || bad "affinity is $aff"
  # the memory guard and the watchdog key on exactly these markers
  grep -lazx 'VIN_STAGE=1' /proc/"$pid"/environ >/dev/null 2>&1 && ok "the memory guard's selector (VIN_STAGE=1) matches this process" || bad "memguard selector does not match"
  $SC stop stage-noop 2>&1 | sed 's/^/  /'
  sleep 1
  kill -0 "$pid" 2>/dev/null && bad "pid $pid is still alive after stop" || ok "stop is clean (pid $pid gone)"
else
  bad "stage-noop did not reach RUNNING"; tail -5 "$S/home/platform/logs/stage-noop.log" 2>/dev/null | sed 's/^/  log: /'
fi
if ss -Hltnp 2>/dev/null | grep -q "pid=$(cat "$S/run/s.pid" 2>/dev/null || echo none),"; then bad "the private supervisord holds a TCP port"; else ok "no TCP port is bound by the smoke run"; fi
$SC shutdown >/dev/null 2>&1; sleep 1
if pgrep -f 'vin-p16-smoke-not-a-watchdog-job' >/dev/null; then bad "the private supervisord is still running"; else ok "the private supervisord is shut down; nothing left behind"; fi
rm -f "$S/run/s.pid"

# ------------------------------------------------------------------------------------------------------------------
section "7. Kubernetes values drafts"
out=$("$PY" "$GV" --env all --out "$SCR/helm" 2>&1); rc=$?
echo "$out" | tail -1
n=$(ls "$SCR/helm" 2>/dev/null | wc -l)
[ $rc = 0 ] && [ "$n" = 16 ] && ok "sixteen values drafts (8 workloads x test and prod)" || bad "helm render rc $rc, $n files"
"$PY" "$GV" --env all --out "$SCR/helm2" >/dev/null 2>&1
diff -r "$SCR/helm" "$SCR/helm2" >/dev/null 2>&1 && ok "values drafts are deterministic" || bad "values drafts differ between two renders"
cat > "$SCR/helm-invariants.py" <<'PYEOF'
import glob, os, re, sys, yaml
d = sys.argv[1]
docs = {}
for p in sorted(glob.glob(os.path.join(d, "values-*.yaml"))):
    with open(p) as f:
        docs[os.path.basename(p)] = (yaml.safe_load(f), open(p).read())
bad = []
def rel(name): return name[len("values-"):].rsplit(".k8s-", 1)[0]
def keys(doc): return set(doc["vault"]["secretKeys"]) | set(doc["vault"]["configKeys"]) | set(doc["env"])
for name, (doc, text) in docs.items():
    r = rel(name)
    ks = keys(doc)
    if set(doc["env"]) & set(doc["vault"]["secretKeys"]):
        bad.append("%s: a secret key also has a static value" % name)
    for k in ("JWT_SECRET", "ASSERTION_PRIVATE_KEY", "ASSERTION_KID", "WORKER_TOKEN", "ANTHROPIC_API_KEY", "CARFAX_PASSWORD", "APIAUCTIONS_API_TOKEN"):
        if k in ks and r != "vincentralbackend":
            bad.append("%s: %s belongs to the backend image only" % (name, k))
    if "PYTHON_TRUSTED_KEYS" in ks and not r.startswith("vincentralmodels"):
        bad.append("%s: PYTHON_TRUSTED_KEYS belongs to the models images" % name)
    if "MARKET_DB_*" in ks and r not in ("vincentralmodels-batch", "vincentralmodels-gpu"):
        bad.append("%s: the ClickHouse credential is for batch and gpu only" % name)
    if "10.25.0.114" in text and r not in ("vincentralmodels-batch", "vincentralmodels-gpu"):
        bad.append("%s: ClickHouse egress outside batch and gpu" % name)
    if r in ("vincentralmodels-batch", "vincentralmodels-gpu") and "10.25.0.114/32" not in text:
        bad.append("%s: missing the ClickHouse egress" % name)
    vols = [v["name"] for v in doc["volumes"]]
    if "dealers-data" in vols and r not in ("vincentralmodels-batch", "vincentralmodels-gpu"):
        bad.append("%s: the dealers volume is for batch and gpu only" % name)
    if r.startswith("vincentralmodels") and "data-root" not in vols:
        bad.append("%s: no data-root volume" % name)
    if r in ("vincentralmodels-batch", "vincentralmodels-gpu") and "dealers-data" not in vols:
        bad.append("%s: batch and gpu need the dealers volume" % name)
    if r not in ("vincentralfrontend", "vincentralbackend") and doc["ingress"].get("enabled") is not False:
        bad.append("%s: only the web image and the existing backend ingress may have an ingress" % name)
    if r == "vincentralmodels":
        if doc["service"]["type"] != "ClusterIP":
            bad.append("%s: models must be ClusterIP" % name)
        frm = [i["fromInstance"] for i in doc["networkPolicy"]["ingress"]]
        if frm != ["vincentralbackend"]:
            bad.append("%s: models ingress must be from the backend only, got %s" % (name, frm))
        if doc["workload"]["containerPort"] != 8080:
            bad.append("%s: containerPort must be 8080" % name)
        if doc["env"].get("HOST") != "0.0.0.0":
            bad.append("%s: pod must bind 0.0.0.0 for kubelet probes" % name)
    if r == "vincentralmodels-gpu":
        if doc["resources"]["limits"].get("nvidia.com/gpu") != 1 or doc["workload"]["nodePool"] != "gpu":
            bad.append("%s: one GPU on the gpu pool" % name)
    elif doc["resources"]["limits"].get("nvidia.com/gpu"):
        bad.append("%s: only the gpu worker gets a GPU" % name)
    if r.startswith("vincentralmodels-") and r != "vincentralmodels-tailer" and doc["workload"]["terminationGracePeriodSeconds"] not in (120, 300):
        bad.append("%s: workers need a termination grace period" % name)
    if doc["networkPolicy"]["defaultDenyIngress"] is not True or doc["networkPolicy"]["defaultDenyEgress"] is not True:
        bad.append("%s: default deny is missing" % name)
    if not doc["vault"]["path"].startswith(("test/vin-central/", "prod/vin-central/")):
        bad.append("%s: odd vault path %s" % (name, doc["vault"]["path"]))
    if doc["namespace"] is None:
        bad.append("%s: no namespace" % name)
    # static values are non-secret by construction; re-check the shape
    for k, v in doc["env"].items():
        if re.fullmatch(r"[A-Za-z0-9+/=_\-]{32,}", str(v)):
            bad.append("%s: static value of %s looks like a credential" % (name, k))
    if "-----BEGIN" in text:
        bad.append("%s: a PEM block" % name)
t = {rel(n): d for n, (d, _) in docs.items()}
for need in ("vincentralfrontend", "vincentralbackend", "vincentralmodels", "vincentralmodels-estimate", "vincentralmodels-batch", "vincentralmodels-gpu", "vincentralmodels-tailer", "vincentralautomation"):
    if need not in t:
        bad.append("no values for %s" % need)
if "vincentralbackend" in t and "ASSERTION_PRIVATE_KEY" not in t["vincentralbackend"]["vault"]["secretKeys"]:
    bad.append("the backend must list ASSERTION_PRIVATE_KEY as a secret key name")
if "vincentralmodels" in t and "DATABASE_URL_MODELS" not in t["vincentralmodels"]["vault"]["secretKeys"]:
    bad.append("models must list DATABASE_URL_MODELS as a secret key name")
print("files %d" % len(docs))
for b in bad:
    print("INVARIANT FAILED: " + b)
sys.exit(1 if bad else 0)
PYEOF
out=$("$PY" "$SCR/helm-invariants.py" "$SCR/helm" 2>&1); rc=$?
[ $rc = 0 ] && ok "values invariants hold ($(echo "$out" | head -1))" || { bad "values invariants"; echo "$out" | tail -8; }

# ------------------------------------------------------------------------------------------------------------------
section "8. deploy/DEVOPS-PLATFORM.md"
if [ -z "$DOC" ]; then ok "no DevOps request document in this release: section skipped"; else
out=$("$PY" "$GV" --check-doc "$DOC" 2>&1); rc=$?
[ $rc = 0 ] && ok "document consistent with the manifest: $(echo "$out" | tail -1)" || { bad "document check"; echo "$out" | tail -6; }
mkdir -p "$SCR/negdoc"
sed 's#| web | vincentralfrontend-cai | 2 | 100m / 250m#| web | vincentralfrontend-cai | 3 | 100m / 250m#' "$DOC" > "$SCR/negdoc/a.md"
out=$("$PY" "$GV" --check-doc "$SCR/negdoc/a.md" 2>&1); rc=$?
[ $rc != 0 ] && echo "$out" | grep -q 'differs from' && ok "a hand-edited table row is detected" || bad "table drift not detected (rc $rc)"
{ cat "$DOC"; echo; echo 'JWT_SECRET=abcdef0123456789'; } > "$SCR/negdoc/b.md"
out=$("$PY" "$GV" --check-doc "$SCR/negdoc/b.md" 2>&1); rc=$?
[ $rc != 0 ] && echo "$out" | grep -q 'secret assignment' && ok "a secret-looking assignment in the document is detected" || bad "secret assignment not detected (rc $rc)"
grep -v 'RabbitMQ' "$DOC" | grep -v -i 'withdrawn' > "$SCR/negdoc/c.md"
out=$("$PY" "$GV" --check-doc "$SCR/negdoc/c.md" 2>&1); rc=$?
[ $rc != 0 ] && ok "a document without the withdrawn-ask topics is rejected" || bad "missing topics not detected"
grep -q 'DRAFT, NOT SENT' "$DOC" && ok "the document carries the NOT SENT banner (D8)" || bad "banner missing"
for k in vincentralmodels-cai vincentralmodels-estimate-cai vincentralmodels-batch-cai vincentralmodels-gpu-cai vincentralmodels-tailer-cai; do
  grep -q "$k" "$DOC" || bad "$k is not in the document"
done
fi

# ------------------------------------------------------------------------------------------------------------------
section "9. host env files: key names only"
out=$("$PY" "$GH" --check-env-files "$P/env" 2>&1); rc=$?
echo "$out" | sed 's/^PASS  /  /' | tail -3
[ $rc = 0 ] && ok "env file key names, modes and required keys agree with the manifest ($(echo "$out" | tail -1))" || { bad "env files vs manifest"; echo "$out" | grep FAIL; }
ls -l "$P/env" | awk 'NR>1 && $1 !~ /^-rw-------/ {print "  not mode 600: " $NF}' | grep . && bad "an env file is not mode 600" || ok "every file in ~/platform/env is mode 600"

# ------------------------------------------------------------------------------------------------------------------
section "10. no value anywhere"
cat > "$SCR/scan.py" <<'PYEOF'
# scan.py ENVDIR TARGET... : search the secret-like VALUES of every ENVDIR/*.env in the TARGET files and trees.
# Prints counts, file paths and key NAMES only. A value is never printed.
import glob, os, re, sys
envdir, targets = sys.argv[1], sys.argv[2:]
SENS = re.compile(r"(PASSWORD|SECRET|TOKEN|PRIVATE_KEY|API_KEY|DATABASE_URL|DSN|PEM|CREDENTIAL|PASS)")
vals = {}
env_files = 0
for path in sorted(glob.glob(os.path.join(envdir, "*.env"))):
    env_files += 1
    with open(path, errors="replace") as f:
        for line in f:
            s = line.rstrip("\n")
            if not s or s.lstrip().startswith("#") or "=" not in s:
                continue
            k, _, v = s.partition("=")
            k = k.strip(); v = v.strip().strip('"').strip("'")
            cands = []
            if len(v) >= 20 or (SENS.search(k) and len(v) >= 6):
                cands.append(v)
            m = re.match(r"^[a-z][a-z0-9+.\-]*://[^/\s:@]+:([^/\s@]+)@", v)
            if m and len(m.group(1)) >= 6:
                cands.append(m.group(1))
            for c in cands:
                vals.setdefault(c, (os.path.basename(path), k))
            del v
files = []
for t in targets:
    if os.path.isdir(t):
        for root, _, names in os.walk(t):
            for n in names:
                files.append(os.path.join(root, n))
    elif os.path.isfile(t):
        files.append(t)
hits = 0
for fp in files:
    try:
        text = open(fp, "r", errors="replace").read()
    except OSError:
        continue
    for c, (ef, k) in vals.items():
        if c in text:
            hits += 1
            print("HIT  %s contains a value of %s (%s)" % (fp, k, ef))
print("scan: %d secret-like value(s) from %d env file(s) searched in %d file(s): %d hit(s)" % (len(vals), env_files, len(files), hits))
sys.exit(1 if hits else 0)
PYEOF
CAN=$SCR/canary; mkdir -p "$CAN/env" "$CAN/files"
( umask 077; printf 'FAKE_SECRET=%s\n' "$(openssl rand -hex 20)" > "$CAN/env/canary.env" )
echo "nothing to see here" > "$CAN/files/clean.txt"
out=$("$PY" "$SCR/scan.py" "$CAN/env" "$CAN/files" 2>&1); rc=$?
[ $rc = 0 ] && echo "$out" | grep -q '1 secret-like value' && ok "scanner self-test, clean files: 0 hits" || bad "scanner self-test (clean) rc $rc: $out"
cv=$(sed -n 's/^FAKE_SECRET=//p' "$CAN/env/canary.env"); printf '%s\n' "$cv" > "$CAN/files/leak.txt"; unset cv
out=$("$PY" "$SCR/scan.py" "$CAN/env" "$CAN/files" 2>&1); rc=$?
[ $rc = 1 ] && echo "$out" | grep -q 'leak.txt' && ok "scanner self-test, planted canary: found (and the value was not printed)" || bad "scanner did not find the canary (rc $rc)"
TARGETS="$REL/deploy/services.yaml $DOC $REL/deploy/CONFIG.md $REL/tools/gen-host.py $REL/tools/gen-helm-values.py $REL/tools/gen-common.py $REL/tools/ci/P1.6.sh $SCR/out-stage $SCR/helm $SCR/smoke/bin $SCR/smoke/conf.d $SCR/fx/out $SCR/negdoc/a.md"
out=$("$PY" "$SCR/scan.py" "$P/env" $TARGETS 2>&1); rc=$?
echo "$out" | tail -4
[ $rc = 0 ] && ok "no env value appears in the manifest, the document, the generators, the CI script or any generated file ($(echo "$out" | tail -1 | sed 's/^scan: //'))" || bad "an env value appears in a repository or generated file"
# a plain grep for credential shapes, as the plan's verify line says ("grep finds no values")
if grep -rEn -- '-----BEGIN [A-Z ]*PRIVATE KEY|postgres(ql)?://[^/ :@]+:[^/ @]+@|sk-ant-[A-Za-z0-9_-]{10,}' "$REL/deploy/services.yaml" ${DOC:+"$DOC"} "$REL/tools"/gen-*.py "$REL/tools/ci/P1.6.sh" "$SCR/out-stage" "$SCR/helm" >/dev/null 2>&1; then
  bad "a credential-shaped string was found (PEM, DSN with password, API key)"
  grep -rEln -- '-----BEGIN [A-Z ]*PRIVATE KEY|postgres(ql)?://[^/ :@]+:[^/ @]+@|sk-ant-[A-Za-z0-9_-]{10,}' "$REL/deploy/services.yaml" ${DOC:+"$DOC"} "$REL/tools"/gen-*.py "$SCR/out-stage" "$SCR/helm" | head -3
else ok "grep finds no PEM block, no DSN with a password, no API key shape"; fi

# ------------------------------------------------------------------------------------------------------------------
section "11. the live trees"
out=$(bash "$P/tools/stage/live-untouched.sh" 2>&1); rc=$?
echo "$out" | tail -1
[ $rc = 0 ] && ok "live-untouched: OK" || { bad "live-untouched failed"; echo "$out" | tail -8; }

# ------------------------------------------------------------------------------------------------------------------
echo
echo "== P1.6: $pass passed, $fail failed"
[ "$fail" = 0 ]

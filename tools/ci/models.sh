#!/usr/bin/env bash
# tools/ci/models.sh - P1.4: the Python environment of the platform's model services, the STAGED lab copy and the single test entry.
# RUNS ON THE GPU HOST ONLY (ssh to 10.36.0.14 first); on the laptop it refuses. Reads the live mirrors, never writes to them.
#
#   models.sh build-env [--rebuild]   ~/platform/venv-models from apps/models/requirements.lock (hash-checked, no resolver)
#   models.sh stage-lab               cp -a the library from the host's LIVE mirror into ~/platform/releases/<label>/lab (and the
#                                     VIN Oracle package into .../oracle); data -> symlink to ~/platform/data; hashes recorded
#   models.sh hashes                  the modules hashed into the fit key: staged == live mirror (generated from estimate.py)
#   models.sh freeze                  pip freeze of the new venv == lock, and == live freeze apart from the recorded changes
#   models.sh assert-neg              the startup assert passes on the staged layout and FAILS on an editable install, a library
#                                     outside releases, a real (unsymlinked) data dir, a data symlink elsewhere, and no library
#   models.sh test [runner args]      THE single test entry: every existing script-style test (18 demand-lab files, 3 Oracle files)
#   models.sh golden                  golden numbers and baseline parity in-process on the staged library and stage data
#   models.sh verify                  all of the above in order, plus the live-untouched gate before and after (what P1.4.sh runs)
#   models.sh env                     print the exports that make a shell use the staged library (eval "$(models.sh env)")
#
# Label of the release holding the staged copy: P14_LABEL (default p14). The platform sources (apps/models) come from
# ~/platform/releases/<label>/platform (tools/sync-stage.sh --label <label> --what platform; never --activate for this).
# Heavy steps run at nice 10, on cores 8-39, one at a time, as a stage batch job (VIN_STAGE=1 VIN_PLATFORM_ROLE=batch), and only
# when tools/stage/can-start.sh allows it (memory guard). No secret is read, printed or passed on.
[ "$(uname -s)" = Linux ] || { echo "models.sh: refusing to run here: the host only (ssh to 10.36.0.14, tools/ci-host.sh P1.4)" >&2; exit 2; }
set -u
set -o pipefail
export LC_ALL=C PIP_DISABLE_PIP_VERSION_CHECK=1
P=$HOME/platform
LABEL=${P14_LABEL:-p14}
REL=$P/releases/$LABEL
LAB=$REL/lab/backend
ORA=$REL/oracle/backend
SRC=${MODELS_SRC:-$REL/platform/apps/models}
RUNNER=$SRC/tests/legacy_runner
VENV=$P/venv-models
PY=$VENV/bin/python
SYSPY=/usr/bin/python3.14
LIVE_LAB=$HOME/vin-demand-lab/backend
LIVE_ORA=$HOME/vin-oracle/backend
LIVE_PY=$LIVE_LAB/.venv/bin/python
WORK=$P/scratch/p14
OUTROOT=$P/logs/p14
PKG=${PRICE_ENGINE_PACKAGE:-$HOME/price-engine-package}
CORES=${P14_CORES:-8-39}

die() { echo "models.sh: $*" >&2; exit 1; }
say() { echo "[$(date -u +%H:%M:%SZ)] $*"; }
case "$(realpath -m "$REL")/" in "$P/releases/"?*/) :;; *) die "label '$LABEL' does not resolve under $P/releases/";; esac

# environment of every python run from here: stage batch job, staged library only, no parent secret, no live vin-central
pyenv() {
  mkdir -p "$WORK/no-vin-central"
  env -i PATH="$VENV/bin:/usr/local/bin:/usr/bin:/bin" HOME="$HOME" LANG=C LC_ALL=C TMPDIR="${TMPDIR:-/tmp}" \
    PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$LAB:$SRC" DEMAND_LAB_HOME="$LAB" VIRTUAL_ENV="$VENV" \
    VIN_CENTRAL_HOME="$WORK/no-vin-central" VINCENTRAL_ENV="$WORK/no-vin-central/absent.env" \
    VIN_ORACLE_URL="http://127.0.0.1:9" VINPRICE_WARM=0 PRICE_ENGINE_PACKAGE="$PKG" \
    VIN_STAGE=1 VIN_PLATFORM_ROLE=batch "$@"
}
HEAVY=(nice -n 10 ionice -c3 taskset -c "$CORES")
gate() { "$P/tools/stage/can-start.sh" >/dev/null 2>&1 || { "$P/tools/stage/can-start.sh" >&2; die "the memory guard refuses heavy work now; retry later"; }; }
need_src() { [ -d "$SRC" ] || die "$SRC not found: sync the platform release first (laptop: tools/sync-stage.sh --label $LABEL --what platform)"; }
need_lab() { [ -d "$LAB/demandlab" ] || die "no staged lab copy at $LAB (models.sh stage-lab)"; [ -x "$PY" ] || die "no venv at $VENV (models.sh build-env)"; }

# ------------------------------------------------------------------------------------------------------------ build-env
cmd_build_env() {
  need_src
  local lock=$SRC/requirements.lock rebuild=0
  [ "${1:-}" = --rebuild ] && rebuild=1
  [ -f "$lock" ] || die "$lock not found"
  [ -x "$SYSPY" ] || die "$SYSPY not found"
  mkdir -p "$WORK"
  if [ "$rebuild" = 1 ] && [ -e "$VENV" ]; then
    [ "$(realpath "$VENV")" = "$P/venv-models" ] || die "refusing to delete $VENV"
    say "removing $VENV (rebuild)"; rm -rf "$VENV"
  fi
  if [ ! -x "$PY" ]; then say "creating $VENV with $($SYSPY -V)"; $SYSPY -m venv "$VENV" || die "venv creation failed"; fi
  env VIN_STAGE=1 VIN_PLATFORM_ROLE=batch PYTHONDONTWRITEBYTECODE=1 nice -n 10 "$PY" -m pip install -q pip==26.2.1 || die "pip bootstrap failed"
  say "installing the lock (hash-checked, no resolver, no dependencies)"
  env VIN_STAGE=1 VIN_PLATFORM_ROLE=batch nice -n 10 "$PY" -m pip install --require-hashes --no-deps -r "$lock" 2>&1 | tail -3
  [ "${PIPESTATUS[0]}" = 0 ] || die "installing the lock failed"
  "$PY" -m pip check || die "pip check reports broken requirements"
  "$PY" -m pip freeze > "$WORK/venv-freeze.txt"
  say "venv ready: $("$PY" -V), $(wc -l < "$WORK/venv-freeze.txt") packages, freeze in $WORK/venv-freeze.txt"
}

# ------------------------------------------------------------------------------------------------------------ stage-lab
cmd_stage_lab() {
  [ -d "$LIVE_LAB/demandlab" ] || die "live mirror $LIVE_LAB not found"
  if [ -e "$LAB/demandlab" ] && [ "${STAGE_LAB_REFRESH:-0}" != 1 ]; then
    say "staged lab copy already exists at $LAB (STAGE_LAB_REFRESH=1 replaces library, tests and golden; data link is kept)"; return 0
  fi
  mkdir -p "$LAB" "$ORA"
  for d in demandlab tests golden; do rm -rf "$LAB/$d"; cp -a "$LIVE_LAB/$d" "$LAB/$d" || die "cp -a $d failed"; done
  cp -a "$LIVE_LAB/pyproject.toml" "$LAB/pyproject.toml"
  for d in vinoracle tests fixtures; do rm -rf "$ORA/$d"; cp -a "$LIVE_ORA/$d" "$ORA/$d" || die "cp -a oracle $d failed"; done
  # the copy carries the live tree's compiled files (they name live paths): drop them from the COPY only
  find "$LAB" "$ORA" -depth -name __pycache__ -type d -exec rm -rf {} + 2>/dev/null
  # data: a symlink to the stage data root, never a directory and never the live data root
  if [ -L "$LAB/data" ] || [ ! -e "$LAB/data" ]; then ln -sfn "$P/data" "$LAB/data"; else die "$LAB/data exists and is not a symlink"; fi
  [ "$(realpath "$LAB/data")" = "$(realpath "$P/data")" ] || die "data link does not resolve to the stage data root"
  [ "$(realpath "$LAB/data")" != "$(realpath "$LIVE_LAB/data")" ] || die "data link resolves to the LIVE data root"
  ( cd "$LAB" && find demandlab tests golden pyproject.toml -type f | LC_ALL=C sort | xargs sha256sum ) > "$REL/lab/SOURCE.sha256"
  ( cd "$ORA" && find vinoracle tests fixtures -type f | LC_ALL=C sort | xargs sha256sum ) > "$REL/oracle/SOURCE.sha256"
  printf 'release=%s what=lab+oracle source=host live mirrors (%s, %s) copied_utc=%s method=cp -a (read-only access to live)\n' \
    "$LABEL" "$LIVE_LAB" "$LIVE_ORA" "$(date -u +%FT%TZ)" > "$REL/lab/.release-info"
  say "staged lab copy: $LAB ($(wc -l < "$REL/lab/SOURCE.sha256") files hashed), oracle: $ORA ($(wc -l < "$REL/oracle/SOURCE.sha256") files)"
  cmd_tree_equal
}

# every copied file equals the live mirror's file (read-only comparison against the live trees)
cmd_tree_equal() {
  local bad=0 n
  n=$( cd "$LIVE_LAB" && sha256sum -c "$REL/lab/SOURCE.sha256" 2>&1 | grep -vc ': OK$' ); [ "$n" = 0 ] || { echo "FAIL  $n lab file(s) differ from the live mirror"; bad=1; }
  n=$( cd "$LIVE_ORA" && sha256sum -c "$REL/oracle/SOURCE.sha256" 2>&1 | grep -vc ': OK$' ); [ "$n" = 0 ] || { echo "FAIL  $n oracle file(s) differ from the live mirror"; bad=1; }
  [ "$bad" = 0 ] && echo "ok    every staged lab and oracle file equals the live mirror ($(wc -l < "$REL/lab/SOURCE.sha256") + $(wc -l < "$REL/oracle/SOURCE.sha256") files)"
  return $bad
}

# ------------------------------------------------------------------------------------------------------------ hashes
cmd_hashes() {
  need_src; need_lab
  cmd_tree_equal || return 1
  pyenv "$PY" "$RUNNER/env/lab_hashes.py" --live-backend "$LIVE_LAB" --write "$REL/lab/FITKEY-MODULES.sha256"
}

# ------------------------------------------------------------------------------------------------------------ freeze
cmd_freeze() {
  need_src; need_lab
  mkdir -p "$WORK"
  "$PY" -m pip freeze > "$WORK/venv-freeze.txt"
  PYTHONDONTWRITEBYTECODE=1 "$LIVE_PY" -m pip freeze > "$WORK/live-freeze.now.txt" 2>/dev/null   # read-only on the live venv
  "$PY" "$RUNNER/env/compare_freeze.py" --lock "$SRC/requirements.lock" --new "$WORK/venv-freeze.txt" --live "$WORK/live-freeze.now.txt"
}

# ------------------------------------------------------------------------------------------------------------ assert-neg
cmd_assert_neg() {
  need_src; need_lab
  local NEG=$WORK/neg NEGREL=$P/releases/_p14-neg bad=0 rc out
  rm -rf "$NEG" "$NEGREL"; mkdir -p "$NEG" "$NEGREL"
  expect() { # NAME WANT_RC GREP -- command...
    local name=$1 want=$2 pat=$3; shift 4
    out=$("$@" 2>&1); rc=$?
    if [ "$rc" = "$want" ] && { [ -z "$pat" ] || echo "$out" | grep -q -- "$pat"; }; then echo "ok    $name (exit $rc)"; else echo "FAIL  $name: exit $rc, wanted $want / '$pat'"; echo "$out" | sed 's/^/        /'; bad=1; fi
    [ "$want" = 78 ] && echo "$out" | sed -n '2,4p' | sed 's/^/        /'
  }
  mkdir -p "$WORK/no-vin-central"
  # what every staged service sets (deploy/services.yaml): the lab's dealers code must not find the LIVE vin-central .env
  local nolive=(VIN_CENTRAL_HOME="$WORK/no-vin-central" VINCENTRAL_ENV="$WORK/no-vin-central/absent.env")
  local base=(env -i PATH=/usr/bin:/bin HOME="$HOME" PYTHONDONTWRITEBYTECODE=1 "${nolive[@]}")
  # P: the staged layout holds
  expect "staged layout passes" 0 "startup assert ok" -- "${base[@]}" PYTHONPATH="$LAB:$SRC" "$PY" -m platform_models.startup_assert
  # L1 (review finding): the staged library with NO VIN_CENTRAL_HOME / VINCENTRAL_ENV would read the live backend .env: refused
  expect "live vin-central .env fallback fails" 78 "apps/backend/.env" -- env -i PATH=/usr/bin:/bin HOME="$HOME" PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$LAB:$SRC" "$PY" -m platform_models.startup_assert
  # L2: an explicit DSN naming the live Postgres port is refused (the value is never printed, only the key name)
  expect "DSN naming the live Postgres port fails" 78 "live Postgres port" -- "${base[@]}" VIN_CENTRAL_DSN="postgresql://u:p@127.0.0.1:5432/x" PYTHONPATH="$LAB:$SRC" "$PY" -m platform_models.startup_assert
  # L3: VINCENTRAL_ENV pointing into the live tree is refused even though the file is absent
  expect "VINCENTRAL_ENV in the live tree fails" 78 "live tree" -- env -i PATH=/usr/bin:/bin HOME="$HOME" PYTHONDONTWRITEBYTECODE=1 VIN_CENTRAL_HOME="$WORK/no-vin-central" VINCENTRAL_ENV="$HOME/VIN-Intelligence-Platform-Docs/apps/backend/.env" PYTHONPATH="$LAB:$SRC" "$PY" -m platform_models.startup_assert
  # R1 (review finding): VIN_PLATFORM_HOME can no longer move the trusted roots onto the live tree. A fake platform home whose
  # releases/data are symlinks to the live demand-lab, with a symlink to the live library on PYTHONPATH: refused (it passed before)
  local FAKE=$NEG/fakehome; mkdir -p "$FAKE/lib"; ln -s "$LIVE_LAB/.." "$FAKE/releases"; ln -s "$LIVE_LAB/data" "$FAKE/data"; ln -s "$LIVE_LAB/demandlab" "$FAKE/lib/demandlab"
  expect "VIN_PLATFORM_HOME cannot redirect the trusted roots" 78 "live tree" -- "${base[@]}" VIN_PLATFORM_HOME="$FAKE" PYTHONPATH="$FAKE/lib:$SRC" "$PY" -m platform_models.startup_assert
  expect "HOME alone cannot redirect them either" 78 "not under" -- env -i PATH=/usr/bin:/bin HOME="$FAKE" PYTHONDONTWRITEBYTECODE=1 "${nolive[@]}" PYTHONPATH="$FAKE/lib:$SRC" "$PY" -m platform_models.startup_assert
  # R2: even when a caller passes the live roots as ARGUMENTS the live tree is refused
  expect "live roots passed as arguments are refused" 78 "live tree" -- "${base[@]}" PYTHONPATH="$FAKE/lib:$SRC" "$PY" -c "import os,sys; from platform_models import startup_assert as a; p=a.problems(releases=os.path.expanduser('~/vin-demand-lab'), data=os.path.expanduser('~/vin-demand-lab/backend/data')); print('\n'.join(p)); sys.exit(78 if p else 0)"
  # N1: demandlab installed EDITABLE from a copy outside releases (the live-venv situation), no PYTHONPATH
  mkdir -p "$NEG/n1/backend"; cp -a "$LAB/demandlab" "$LAB/pyproject.toml" "$NEG/n1/backend/"; ln -s "$P/data" "$NEG/n1/backend/data"
  $SYSPY -m venv "$NEG/venv1" && "$NEG/venv1/bin/python" -m pip install -q python-dotenv >/dev/null 2>&1 \
    && "$NEG/venv1/bin/python" -m pip install -q --no-deps -e "$NEG/n1/backend" >/dev/null 2>&1 || { echo "FAIL  could not build the editable-install scratch venv"; bad=1; }
  expect "editable install (outside releases) fails" 78 "editable" -- "${base[@]}" PYTHONPATH="$SRC" "$NEG/venv1/bin/python" -m platform_models.startup_assert
  # N2: library outside releases, data link correct (a plain copy found by PYTHONPATH)
  expect "library outside releases fails" 78 "not under" -- "${base[@]}" PYTHONPATH="$NEG/n1/backend:$SRC" "$PY" -m platform_models.startup_assert
  # N3: library under releases but backend/data is a REAL directory (unsymlinked)
  mkdir -p "$NEGREL/lab/backend/data"; cp -a "$LAB/demandlab" "$NEGREL/lab/backend/"
  expect "unsymlinked data dir fails" 78 "DATA_DIR" -- "${base[@]}" PYTHONPATH="$NEGREL/lab/backend:$SRC" "$PY" -m platform_models.startup_assert
  # N4: library under releases, data link points somewhere else (a scratch directory, never a live path)
  mkdir -p "$NEG/other-data"; rm -rf "$NEGREL/lab/backend/data"; ln -s "$NEG/other-data" "$NEGREL/lab/backend/data"
  expect "data link to another directory fails" 78 "stage data root" -- "${base[@]}" PYTHONPATH="$NEGREL/lab/backend:$SRC" "$PY" -m platform_models.startup_assert
  # N5: no library on the path at all
  expect "no library on the path fails" 78 "cannot be imported" -- "${base[@]}" PYTHONPATH="$SRC" "$PY" -m platform_models.startup_assert
  # N6: the assert is what stops a service: enforce() exits with 78 and prints the reasons
  expect "enforce() exits 78" 78 "startup assert FAILED" -- "${base[@]}" PYTHONPATH="$NEG/n1/backend:$SRC" "$PY" -c "from platform_models import startup_assert; startup_assert.enforce(); print('RAN')"
  rm -rf "$NEG/venv1" "$NEGREL"
  [ "$bad" = 0 ] && echo "assert-neg: the startup assert passes on the staged layout and refuses the five wrong layouts, the live .env / live Postgres fallbacks and the redirected trust roots"
  return $bad
}

# ------------------------------------------------------------------------------------------------------------ test / golden
newdir() { local d=$OUTROOT/$1.$(date -u +%Y%m%dT%H%M%SZ); mkdir -p "$d"; echo "$d"; }
cmd_test() {
  need_src; need_lab
  [ -d "$ORA/vinoracle" ] || die "no staged oracle copy at $ORA (models.sh stage-lab)"
  gate
  local out; out=$(newdir legacy)
  say "legacy tests, one file at a time, nice 10 on cores $CORES; logs in $out"
  pyenv "${HEAVY[@]}" "$PY" "$RUNNER/run_legacy_tests.py" --lab "$LAB" --oracle "$ORA" --models "$SRC" --out "$out" "$@"
}
cmd_golden() {
  need_src; need_lab
  gate
  local out; out=$(newdir golden)
  say "golden numbers and baseline parity; bodies in $out"
  pyenv "${HEAVY[@]}" "$PY" "$RUNNER/golden_check.py" --out "$out" --package "$PKG"
}
cmd_live_untouched() { "$P/tools/stage/live-untouched.sh" --list 15; }

# ------------------------------------------------------------------------------------------------------------ verify
cmd_verify() {
  need_src
  local fails=0 names=()
  step() { local n=$1; shift; echo; echo "=================== $n"; if "$@"; then echo "--- $n: PASS"; else echo "--- $n: FAIL"; fails=$((fails+1)); names+=("$n"); fi; }
  step "live-untouched BEFORE" cmd_live_untouched
  step "environment: venv from the lock" cmd_build_env
  step "staged lab copy" cmd_stage_lab
  step "pip freeze equals live apart from the recorded changes" cmd_freeze
  step "fit-key module hashes equal the live mirror" cmd_hashes
  step "startup assert: pass and the five refusals" cmd_assert_neg
  step "golden numbers and baseline parity" cmd_golden
  step "legacy tests (18 demand-lab files, 3 Oracle files)" cmd_test
  step "live-untouched AFTER a full test run" cmd_live_untouched
  echo
  if [ "$fails" = 0 ]; then echo "P1.4: all verification steps passed"; else echo "P1.4: $fails step(s) failed: ${names[*]}"; fi
  [ "$fails" = 0 ]
}

cmd_env() {
  need_lab
  echo "export PYTHONDONTWRITEBYTECODE=1 PYTHONPATH='$LAB:$SRC' DEMAND_LAB_HOME='$LAB' VIRTUAL_ENV='$VENV' PATH='$VENV/bin':\$PATH"
}

sub=${1:-test}; [ $# -gt 0 ] && shift
case "$sub" in
  build-env) cmd_build_env "$@";;
  stage-lab) cmd_stage_lab "$@";;
  hashes) cmd_hashes "$@";;
  freeze) cmd_freeze "$@";;
  assert-neg) cmd_assert_neg "$@";;
  test) cmd_test "$@";;
  golden) cmd_golden "$@";;
  verify) cmd_verify "$@";;
  env) cmd_env "$@";;
  *) sed -n '2,19p' "$0"; exit 2;;
esac

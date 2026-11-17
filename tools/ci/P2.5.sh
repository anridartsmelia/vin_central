#!/usr/bin/env bash
# tools/ci/P2.5.sh - verification of P2.5 "Scraper worker capabilities" (plan section 9). RUNS ON THE GPU HOST ONLY, through tools/ci-host.sh P2.5.
#
# The code under test is the release synced by tools/sync-stage.sh --label p25 (override: P25_LABEL). Nothing here touches the stage
# database, a live tree, a live port or a scraper site: the only server is a fake backend on 127.0.0.1 with an ephemeral port that exists
# for the length of one python process. No credential is read except (optionally) the NAME-checked SERVICE_TOKEN of stage-scrape.env,
# which is passed to a child through its environment and never printed.
#
#   1  preconditions (release present, memory)
#   2  two scratch venvs (python 3.14 and 3.12) with the pinned requests and python-dotenv; playwright is NOT installed on purpose:
#      dry run and the unit tests must not need a browser
#   3  grammar check: every vinworker file parses as python 3.9 (the package says requires-python >= 3.9; the image is 3.10)
#   4  "no handler changes": the five handler files are byte-identical to the live mirror's (read-only sha256)
#   5  unit tests under both interpreters (capabilities, config, client, worker, CLI subprocesses)
#   6  the fake-claim run: real vinworker processes in dry run against a fake backend; an AutoHelperBot job is never claimed by a worker
#      without office-vpn, and a worker handed one by an unfiltered backend refuses it
#   7  no credential value in the new files; no listener left behind
#   8  informational: read-only probe of the stage Nest on :3101 when something is serving there
#   9  live-untouched
SCRIPT=ci-p25
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
LABEL=${P25_LABEL:-p25}
R=${P25_RELEASE:-$P/releases/$LABEL/platform}
S=$R/apps/scrapers
LIVE_SCRAPERS=$HOME/VIN-Intelligence-Platform-Docs/apps/scrapers
VENV_A=$P/scratch/venv-p25
VENV_B=$P/scratch/venv-p25-py312
FAIL=0
T0=$(date +%s)
ok()   { echo "ok:   $*"; }
bad()  { echo "FAIL: $*"; FAIL=1; }
head1() { echo; echo "== $*"; }
step_rc() { if [ "$2" = 0 ]; then ok "$1"; else bad "$1 (exit $2)"; fi; }

# a light batch job: marked for the memory guard and the watchdog allow-list (plan section 10 rules 7 and 8)
export VIN_STAGE=1 VIN_PLATFORM_ROLE=batch PYTHONDONTWRITEBYTECODE=1
job() { if command -v taskset >/dev/null 2>&1 && [ "$(nproc --all)" -ge 40 ]; then nice -n 10 taskset -c 8-39 "$@"; else nice -n 10 "$@"; fi; }

head1 "1. preconditions"
[ -d "$S/vinworker" ] || { echo "no release at $R (laptop: tools/sync-stage.sh --label $LABEL)"; exit 2; }
av=$(mem_avail_mb); echo "MemAvailable ${av} MB"
[ "$av" -ge 12500 ] || { echo "not enough free memory (the memguard stops stage jobs below 12 GB)"; exit 2; }
echo "release: $(cat "$R/.release-info" 2>/dev/null)"
echo "files: $(cd "$S/vinworker" && find . -name '*.py' -o -name '*.md' | sort | tr '\n' ' ')"
LISTEN_BEFORE=$(ss -Hltn | awk '{print $4}' | sort | tr '\n' ' ')

head1 "2. scratch venvs"
mk_venv() { # dir python
  if [ ! -x "$1/bin/python" ]; then "$2" -m venv "$1" || return 1; fi
  "$1/bin/python" -m pip install -q --disable-pip-version-check requests==2.32.3 python-dotenv==1.0.1 > "$LOGS/p25-pip.log" 2>&1 || { tail -5 "$LOGS/p25-pip.log"; return 1; }
  "$1/bin/python" -c 'import sys, requests, dotenv; print("   python", sys.version.split()[0], "requests", requests.__version__)'
  "$1/bin/python" -c 'import importlib.util as u, sys; sys.exit(0 if u.find_spec("playwright") is None else 1)'
}
mk_venv "$VENV_A" /usr/bin/python3; step_rc "venv python 3.14 (requests, python-dotenv, no playwright)" $?
mk_venv "$VENV_B" "$HOME/envs/py312/bin/python"; step_rc "venv python 3.12 (requests, python-dotenv, no playwright)" $?

head1 "3. grammar: every file parses as python 3.9"
"$VENV_B/bin/python" - "$S/vinworker" <<'PY'
import ast, pathlib, sys
bad = 0
files = sorted(pathlib.Path(sys.argv[1]).rglob("*.py"))
for f in files:
    try:
        ast.parse(f.read_text(), filename=str(f), feature_version=(3, 9))
    except SyntaxError as e:
        bad += 1
        print("   not python 3.9:", f, e)
print(f"   {len(files)} files, {bad} not python 3.9")
sys.exit(1 if bad else 0)
PY
step_rc "python 3.9 grammar" $?

head1 "4. no handler changes (sha256 against the live mirror, read-only)"
hand=0
if [ -d "$LIVE_SCRAPERS/vinworker/handlers" ]; then
  for f in "$LIVE_SCRAPERS"/vinworker/handlers/*.py; do
    b=$(basename "$f")
    a1=$(sha256sum < "$f" | cut -c1-64); a2=$(sha256sum < "$S/vinworker/handlers/$b" 2>/dev/null | cut -c1-64)
    if [ "$a1" = "$a2" ]; then echo "   same    handlers/$b"; else echo "   DIFFERS handlers/$b"; hand=1; fi
  done
  n1=$(ls "$LIVE_SCRAPERS"/vinworker/handlers/*.py | wc -l); n2=$(ls "$S"/vinworker/handlers/*.py | wc -l)
  [ "$n1" = "$n2" ] || { echo "   handler file count differs: live $n1, release $n2"; hand=1; }
else echo "   live mirror has no handlers directory"; hand=1; fi
step_rc "handlers/*.py identical to the live mirror" $hand
# the scraper scripts the handlers import are also outside this package's ownership
sc=0
for f in scraper.py iaai_scraper.py myauto_scraper.py autohelperbot_scraper.py; do
  [ -f "$S/$f" ] || { echo "   missing $f in the release"; sc=1; }
done
step_rc "scraper scripts the handlers import are present in the release (they are not part of this package)" $sc

head1 "5. unit tests"
for V in "$VENV_A" "$VENV_B"; do
  name=$(basename "$V")
  ( cd "$S" && job env PYTHONPATH="$S" "$V/bin/python" -m unittest discover -s vinworker/tests -t . -v ) > "$LOGS/p25-unit-$name.log" 2>&1; rc=$?
  grep -E '^(Ran |OK|FAILED)' "$LOGS/p25-unit-$name.log"
  step_rc "unit tests with $name" $rc
  [ $rc = 0 ] || { echo "-- failing output:"; grep -vE ' \.\.\. ok$' "$LOGS/p25-unit-$name.log" | head -80; }
done
n=$(grep -E '^Ran ' "$LOGS/p25-unit-venv-p25.log" | awk '{print $2}')
[ "${n:-0}" -ge 40 ] && ok "at least 40 tests ran (ran ${n:-0})" || bad "too few tests ran (${n:-0})"

head1 "6. fake-claim run (real vinworker processes, dry run, fake backend)"
( cd "$S" && job env PYTHONPATH="$S" "$VENV_A/bin/python" -m vinworker.tests.fake_claim_run ) > "$LOGS/p25-fake-claim.log" 2>&1; rc=$?
cat "$LOGS/p25-fake-claim.log"
step_rc "fake-claim run" $rc

head1 "7. hygiene"
# a credential-looking assignment with a long literal value in any new file
if grep -rEn "(TOKEN|PASSWORD|SECRET|API_KEY)[A-Z_]*[ ]*=[ ]*['\"]?[A-Za-z0-9+/_-]{20,}" "$S/vinworker" --include='*.py' --include='*.md' > "$LOGS/p25-secret-grep.log" 2>&1; then
  cat "$LOGS/p25-secret-grep.log" | sed 's/=.*/=<hidden>/'; bad "a credential-looking value in vinworker/"
else ok "no credential-looking literal in vinworker/"; fi
LISTEN_AFTER=$(ss -Hltn | awk '{print $4}' | sort | tr '\n' ' ')
[ "$LISTEN_BEFORE" = "$LISTEN_AFTER" ] && ok "listening sockets unchanged (the fake backends are gone)" || { bad "listening sockets changed"; echo "before: $LISTEN_BEFORE"; echo "after:  $LISTEN_AFTER"; }
[ -z "$(pgrep -f 'python.* -m vinworker' || true)" ] && ok "no vinworker process left" || bad "a vinworker process is still running"

head1 "8. informational: stage Nest on :3101"
if port_bound "$STAGE_NEST_PORT"; then
  ( cd "$S" && PYTHONPATH="$S" "$VENV_A/bin/python" -m vinworker.tests.fake_claim_run --probe "http://127.0.0.1:$STAGE_NEST_PORT" ) 2>&1 | sed 's/^/   /' || true
else
  echo "   nothing is serving on :$STAGE_NEST_PORT (P2.2 and P2.4 are integrated later); the capability filter is proven against the fake backend only"
fi

head1 "9. live untouched"
bash "$P/tools/stage/live-untouched.sh" > "$LOGS/p25-live-untouched.log" 2>&1; rc=$?
tail -3 "$LOGS/p25-live-untouched.log"; step_rc "live-untouched" $rc
echo "elapsed $(( $(date +%s) - T0 )) s"

echo
if [ "$FAIL" = 0 ]; then echo "P2.5: ALL GREEN"; exit 0; else echo "P2.5: FAILED"; exit 1; fi

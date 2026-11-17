#!/usr/bin/env bash
# tools/ci/p28/unit.sh - the unit tests of P2.8 (tests/compute/test_*.py and tests/worker/test_*.py): no database, no fit, no network. HOST ONLY.
# Same environment rules as the other helpers: a whitelist, the staged library on PYTHONPATH, nice 10 on cores 8-39.
SCRIPT=p28-unit
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
LABEL=${P28_LABEL:-p28}
SRC=$P/releases/$LABEL/platform/apps/models
LAB=${P28_LAB:-$P/releases/${P14_LABEL:-p14}/lab/backend}
PY=$P/venv-models/bin/python
[ -d "$SRC/tests/compute" ] || die "no release at $SRC"
cd "$SRC" || exit 1
(
  for v in $(compgen -e); do case $v in PATH|HOME|LANG|LC_ALL|USER|TMPDIR) ;; *) unset "$v" 2>/dev/null;; esac; done
  export LANG=C LC_ALL=C PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$LAB:$SRC" DEMAND_LAB_HOME="$LAB"
  export VIN_CENTRAL_HOME="$P/run/no-vin-central" VINCENTRAL_ENV="$P/run/no-vin-central/absent.env" VIN_ORACLE_URL=http://127.0.0.1:9 VINPRICE_WARM=0
  nice -n 10 taskset -c 8-39 "$PY" -m unittest discover -s tests/compute -t . -p 'test_*.py' -v 2>&1 || exit $?
  nice -n 10 taskset -c 8-39 "$PY" -m unittest discover -s tests/worker -t . -p 'test_*.py' -v 2>&1
)

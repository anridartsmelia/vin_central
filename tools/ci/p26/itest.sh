#!/usr/bin/env bash
# tools/ci/p26/itest.sh MODE [args] - run tests/server/integration.py (MODE early | main | hotswap) against the running stage app. HOST ONLY.
# The stage assertion key (ASSERTION_PRIVATE_KEY, ASSERTION_KID) is read from the mode-600 file ~/platform/env/stage-api.env and passed to the
# test process through its environment only (never a command line, never printed): the test signs short-lived assertions the way Nest will.
SCRIPT=p26-itest
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
LABEL=${P26_LABEL:-p26}
SRC=$P/releases/$LABEL/platform/apps/models
LAB=${P26_LAB:-$P/releases/${P14_LABEL:-p14}/lab/backend}
PY=$P/venv-models/bin/python
[ -d "$SRC/tests/server" ] || die "no release at $SRC"
key=$(envget "$ENVDIR/stage-api.env" ASSERTION_PRIVATE_KEY) || exit 2
kid=$(envget "$ENVDIR/stage-api.env" ASSERTION_KID) || exit 2
[ -n "$key" ] && [ -n "$kid" ] || die "ASSERTION_PRIVATE_KEY or ASSERTION_KID is empty in stage-api.env"
cd "$SRC" || exit 1
(
  for v in $(compgen -e); do case $v in PATH|HOME|LANG|LC_ALL|USER|TMPDIR) ;; *) unset "$v" 2>/dev/null;; esac; done
  export LANG=C LC_ALL=C PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$LAB:$SRC" DEMAND_LAB_HOME="$LAB"
  export VIN_CENTRAL_HOME="$P/run/no-vin-central" VINCENTRAL_ENV="$P/run/no-vin-central/absent.env" VIN_ORACLE_URL=http://127.0.0.1:9 VINPRICE_WARM=0
  export ASSERTION_PRIVATE_KEY="$key" ASSERTION_KID="$kid"
  exec nice -n 10 taskset -c 8-39 "$PY" -m tests.server.integration "$@"
)

#!/usr/bin/env bash
# tools/ci/p27/dbcheck.sh - what the router's pooled connection really is, against the STAGE database (tests/vin/pool_live.py). HOST ONLY. Reads only.
# DATABASE_URL_MODELS (role vin_models, port 5434) comes from the mode-600 file ~/platform/env/stage-models.env and travels in the environment only.
SCRIPT=p27-dbcheck
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
LABEL=${P27_LABEL:-p27}
SRC=$P/releases/$LABEL/platform/apps/models
LAB=${P27_LAB:-$P/releases/${P14_LABEL:-p14}/lab/backend}
PY=$P/venv-models/bin/python
[ -d "$SRC/tests/vin" ] || die "no release at $SRC"
dsn=$(envget "$ENVDIR/stage-models.env" DATABASE_URL_MODELS) || exit 2
[ -n "$dsn" ] || die "DATABASE_URL_MODELS is empty"
(
  for v in $(compgen -e); do case $v in PATH|HOME|LANG|LC_ALL|USER|TMPDIR) ;; *) unset "$v" 2>/dev/null;; esac; done
  export LANG=C LC_ALL=C PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$LAB:$SRC" DEMAND_LAB_HOME="$LAB" VIN_STAGE=1 VIN_PLATFORM_ROLE=batch DATABASE_URL_MODELS="$dsn"
  export VIN_CENTRAL_HOME="$P/run/no-vin-central" VINCENTRAL_ENV="$P/run/no-vin-central/absent.env" VIN_ORACLE_URL=http://127.0.0.1:9 VINPRICE_WARM=0
  cd "$SRC" && exec nice -n 10 taskset -c 8-39 "$PY" -m tests.vin.pool_live
)
rc=$?
dsn=""
exit $rc

#!/usr/bin/env bash
# tools/ci/p27/unit.sh - the P2.7 unit tests on the host (no database writes, no server; the demand-lab library is imported for names and the date rule, the stage database is
# NOT touched: the tests use hand-built rows and a closed port). RUNS ON THE GPU HOST ONLY.
#   unit.sh [unittest arguments]     default: every tests.vin module plus the P2.6 tests that guard what this package must not disturb (policy table, mount unchanged)
SCRIPT=p27-unit
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
LABEL=${P27_LABEL:-p27}
SRC=$P/releases/$LABEL/platform/apps/models
LAB=${P27_LAB:-$P/releases/${P14_LABEL:-p14}/lab/backend}
PY=$P/venv-models/bin/python
[ -d "$SRC/tests/vin" ] || die "no release at $SRC (laptop: tools/sync-stage.sh --label $LABEL --what platform)"
[ -d "$LAB/demandlab" ] || die "no staged library at $LAB"
MODS=${*:-"tests.vin.test_pool tests.vin.test_resolver tests.vin.test_bid tests.vin.test_verdict tests.vin.test_routes tests.vin.test_compat tests.vin.test_static tests.server.test_policy tests.server.test_mount tests.server.test_misc tests.server.test_identity tests.server.test_limits"}
cd "$SRC" || exit 1
# a clean environment: no secret, no live vin-central, the closed Oracle port, VIN_STAGE so the memory guard knows the process
exec env -i PATH=/usr/bin:/bin HOME="$HOME" LANG=C LC_ALL=C PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$LAB:$SRC" DEMAND_LAB_HOME="$LAB" \
  VIN_CENTRAL_HOME="$P/run/no-vin-central" VINCENTRAL_ENV="$P/run/no-vin-central/absent.env" VIN_ORACLE_URL=http://127.0.0.1:9 VINPRICE_WARM=0 \
  VIN_STAGE=1 VIN_PLATFORM_ROLE=batch nice -n 10 taskset -c 8-39 "$PY" -m unittest $MODS -v

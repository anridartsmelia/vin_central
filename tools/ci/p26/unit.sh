#!/usr/bin/env bash
# tools/ci/p26/unit.sh - the P2.6 unit tests on the host (no database writes, no server, no heavy memory: the demand-lab library is
# imported only for the legacy-page rewrite test, which does not build the store). RUNS ON THE GPU HOST ONLY.
#   unit.sh [unittest arguments]     default: every tests.server module that needs neither a server nor a scratch database
SCRIPT=p26-unit
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
LABEL=${P26_LABEL:-p26}
SRC=$P/releases/$LABEL/platform/apps/models
LAB=${P26_LAB:-$P/releases/${P14_LABEL:-p14}/lab/backend}
PY=$P/venv-models/bin/python
[ -d "$SRC/tests/server" ] || die "no release at $SRC (laptop: tools/sync-stage.sh --label $LABEL --what platform)"
[ -d "$LAB/demandlab" ] || die "no staged library at $LAB"
MODS=${*:-"tests.server.test_identity tests.server.test_limits tests.server.test_policy tests.server.test_hotswap_unit tests.server.test_misc tests.server.test_pages tests.server.test_mount"}
cd "$SRC" || exit 1
# a clean environment: no secret, no live vin-central, the closed Oracle port, VIN_STAGE so the memory guard knows the process
exec env -i PATH=/usr/bin:/bin HOME="$HOME" LANG=C LC_ALL=C PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$LAB:$SRC" DEMAND_LAB_HOME="$LAB" \
  VIN_CENTRAL_HOME="$P/run/no-vin-central" VINCENTRAL_ENV="$P/run/no-vin-central/absent.env" VIN_ORACLE_URL=http://127.0.0.1:9 VINPRICE_WARM=0 \
  VIN_STAGE=1 VIN_PLATFORM_ROLE=batch nice -n 10 taskset -c 8-39 "$PY" -m unittest $MODS -v

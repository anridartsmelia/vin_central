#!/usr/bin/env bash
# tools/ci/p28/mismatch.sh - Phase 2 review fix: a serving pointer the library cannot serve (tests/compute/integration.py mismatch). HOST ONLY, SCRATCH DATABASE ONLY.
# Creates the scratch database p28_mismatch WITH the alias set, starts the compute-path API (127.0.0.1:$P28_PORT), one estimate worker and the batch worker on it, runs
# the mode, and removes everything again. The stage database is not touched (the pointer flips happen in the scratch database). Run alone or from tools/ci/P2.8.sh.
SCRIPT=p28-mismatch
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
H=$P/tools/ci/p28
PGS=$P/tools/stage/pg-stage.sh
OUT=$LOGS/p28
DB=p28_mismatch
export P28_PORT=${P28_PORT:-8198} VIN_STAGE=1 VIN_PLATFORM_ROLE=batch
EST_SETS=(--set WORKER_LEASE_S=20 --set WORKER_HEARTBEAT_S=5)
BATCH_SETS=(--set WORKER_LEASE_S=30 --set WORKER_HEARTBEAT_S=5)
mkdir -p "$OUT" "$P/run/no-vin-central"
cleanup() { "$H/workers.sh" stopall > /dev/null 2>&1; "$H/app.sh" stop > /dev/null 2>&1; "$PGS" psql -d postgres -c "DROP DATABASE IF EXISTS $DB WITH (FORCE)" > /dev/null 2>&1; return 0; }
trap cleanup EXIT
port_bound "$P28_PORT" && die "port $P28_PORT is already bound (another package's app?); set P28_PORT"
"$H/scratch.sh" create $DB --alias || die "scratch database failed"
"$H/app.sh" start --db $DB || die "the API did not start"
for i in $(seq 1 90); do curl -s -m 3 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$P28_PORT/readyz" | grep -q 200 && break; sleep 2; done
"$H/workers.sh" start estimate estimate-a --db $DB "${EST_SETS[@]}" | tail -1
"$H/workers.sh" start batch batch-1 --db $DB "${BATCH_SETS[@]}" | tail -1
timeout 900 "$H/itest.sh" mismatch --db $DB
rc=$?
echo "== mismatch: exit $rc"
exit $rc

#!/usr/bin/env bash
# tools/stage/memguard-test.sh - proves the memory guard with DUMMY processes and a FAKE meminfo. RUNS ON THE HOST ONLY.
# Nothing real is stopped: the dummies are `sleep` processes that carry the stage markers; the guard reads a fake MemAvailable
# from a file and keeps its flag files in a scratch directory. It also proves what the guard must NOT touch.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=memguard-test
. "$HERE/lib.sh"

T=$(mktemp -d "$PLATFORM/scratch/memguard-test.XXXXXX")
export MEMGUARD_MARK=memguard-test MEMGUARD_RUN_DIR=$T MEMGUARD_MEMINFO=$T/meminfo MEMGUARD_GRACE=3 STAGE_LOG=$T/memguard.log STAGE_ECHO=0
PIDS=()
cleanup() { local p; for p in "${PIDS[@]}"; do kill -KILL "$p" 2>/dev/null; done; wait 2>/dev/null; rm -rf -- "$T"; }
trap cleanup EXIT

FAIL=0
ok()   { echo "ok:   $*"; }
bad()  { echo "FAIL: $*"; FAIL=1; }
setmem() { printf 'MemTotal:       64000000 kB\nMemAvailable:   %d kB\n' $(( $1 * 1024 )) > "$T/meminfo"; }
guard() { "$HERE/memguard.sh" --once; }
expect_alive() { if pid_alive "$2"; then ok "$1 still running"; else bad "$1 was stopped but must not be"; fi; }
expect_dead()  { if pid_alive "$2"; then bad "$1 is still running"; else ok "$1 stopped"; fi; }

# The test has its OWN marker (VIN_STAGE=memguard-test, MEMGUARD_MARK above): the guard under test matches only that marker, so a REAL
# stage program (VIN_STAGE=1) is never touched by this test. P_REAL stands for one and must survive every step.
env VIN_STAGE=memguard-test VIN_PLATFORM_ROLE=batch    sleep 600 & P_BATCH=$!;  PIDS+=("$P_BATCH")
env VIN_STAGE=memguard-test VIN_PLATFORM_ROLE=gpu      sleep 600 & P_GPU=$!;    PIDS+=("$P_GPU")
env VIN_STAGE=memguard-test VIN_PLATFORM_ROLE=estimate sleep 600 & P_EST=$!;    PIDS+=("$P_EST")
env VIN_STAGE=memguard-test VIN_PLATFORM_ROLE=api      sleep 600 & P_API=$!;    PIDS+=("$P_API")
env VIN_STAGE=memguard-test VIN_PLATFORM_ROLE=supervisor sleep 600 & P_SUP=$!;  PIDS+=("$P_SUP")
env VIN_STAGE=1 VIN_PLATFORM_ROLE=batch                sleep 600 & P_REAL=$!;   PIDS+=("$P_REAL")    # a stand-in for a real stage batch program
env VIN_PLATFORM_ROLE=batch                sleep 600 & P_NOFLAG=$!; PIDS+=("$P_NOFLAG")   # a role but no VIN_STAGE: not a stage process
( cd "$HOME/vin-demand-lab" && exec env VIN_STAGE=memguard-test VIN_PLATFORM_ROLE=batch sleep 600 ) & P_LIVE=$!; PIDS+=("$P_LIVE")  # runs inside a live tree
sleep 1
echo "dummies: batch=$P_BATCH gpu=$P_GPU estimate=$P_EST api=$P_API supervisor=$P_SUP no-VIN_STAGE=$P_NOFLAG in-live-tree=$P_LIVE"

echo "-- 1. plenty of memory (30 GB): nothing happens"
setmem 30720; guard
for n in BATCH GPU EST API SUP NOFLAG LIVE REAL; do eval "p=\$P_$n"; expect_alive "$n" "$p"; done
[ ! -e "$T/memguard.halt" ] && ok "no halt flag" || bad "halt flag raised at 30 GB"
"$HERE/can-start.sh" >/dev/null 2>&1 && ok "can-start.sh says ok" || bad "can-start.sh refused at 30 GB"

echo "-- 2. warn level (15 GB, between 12 and 20): warning and halt flag, nothing stopped"
setmem 15360; guard
for n in BATCH GPU EST API SUP NOFLAG LIVE REAL; do eval "p=\$P_$n"; expect_alive "$n" "$p"; done
[ -e "$T/memguard.halt" ] && ok "halt flag raised" || bad "no halt flag at 15 GB"
grep -q 'WARN: 15360 MB' "$T/memguard.log" && ok "WARN line logged" || bad "no WARN line"
"$HERE/can-start.sh" >/dev/null 2>&1 && bad "can-start.sh allowed a start while the halt flag is up" || ok "can-start.sh refuses while halted"

echo "-- 3. MemAvailable 10 GB (< 12 GB): tier 1 (batch and gpu) stops first"
setmem 10240; guard
expect_dead "stage batch" "$P_BATCH"; expect_dead "stage gpu" "$P_GPU"
expect_alive "estimate (tier 2)" "$P_EST"; expect_alive "api (tier 3)" "$P_API"

echo "-- 4. still low: tier 2 (estimate)"
guard
expect_dead "stage estimate" "$P_EST"; expect_alive "api (tier 3)" "$P_API"

echo "-- 5. still low: tier 3 (api)"
guard
expect_dead "stage api" "$P_API"

echo "-- 6. still low, nothing left in a tier: what must never be touched survives"
guard
expect_alive "supervisor role (never in a tier)" "$P_SUP"
expect_alive "process without VIN_STAGE (a live-like process)" "$P_NOFLAG"
expect_alive "process running inside a live tree" "$P_LIVE"
expect_alive "REAL stage program (VIN_STAGE=1, stands in for a real one)" "$P_REAL"

echo "-- 7. memory recovers (30 GB): halt flag clears"
setmem 30720; guard
[ ! -e "$T/memguard.halt" ] && ok "halt flag cleared above the resume level" || bad "halt flag still up at 30 GB"

echo "-- log:"; sed 's/^/   /' "$T/memguard.log"
[ "$FAIL" = 0 ] && echo "RESULT: memguard test PASS" || echo "RESULT: memguard test FAIL"
exit $FAIL

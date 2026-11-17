#!/bin/bash
# tools/watchdog/test-loop.sh - P0.8 real-loop test (HOST ONLY; run by tools/ci/P0.8.sh): a PATCHED COPY of the new watchdog (forced thresholds, HOME in a scratch dir,
# restricted to processes whose command line carries '#T:'), so real SIGSTOP/SIGTERM go only to my test processes.
NEW=${NEW:-$(ls "$HOME/platform/tools/server-watchdog.sh" "$HOME/platform/tools/watchdog/server-watchdog.sh" 2>/dev/null | head -1)}
SB=$HOME/platform/scratch/p08-wd-home
OUT=$HOME/platform/logs/p08-looptest.log
exec > >(tee "$OUT") 2>&1
fail=0; ok() { echo "PASS  $*"; }; bad() { echo "FAIL  $*"; fail=1; }
PY=$(command -v python3)
rm -rf "$SB"; mkdir -p "$SB"
spawn() {  # NAME ROLE MB DUTY
  local name=$1 role=$2 mb=$3 duty=$4 code
  code="#T:$name#
import time
b = bytearray(b'\\1') * ($mb * 1024 * 1024)
end = time.time() + 90
duty = $duty / 100.0
while time.time() < end:
    if duty >= 1.0:
        continue
    t = time.time()
    while time.time() - t < 0.1 * duty:
        pass
    time.sleep(0.1 * (1 - duty))
"
  if [[ $role == - ]]; then nice -n 19 setsid "$PY" -c "$code" > /dev/null 2>&1 < /dev/null &
  else nice -n 19 env "VIN_PLATFORM_ROLE=$role" setsid "$PY" -c "$code" > /dev/null 2>&1 < /dev/null &
  fi
}
stopall() { [[ -s $SB/logs/watchdog.pid ]] && kill $(cat $SB/logs/watchdog.pid) 2>/dev/null; for n in api estimate batch gpu unmarked; do pkill -9 -u "$USER" -f "#T:$n#" 2>/dev/null; done; }
trap stopall EXIT
state() { local s; s=$(awk '{print $3}' /proc/$1/stat 2>/dev/null); [[ -z $s || $s == Z ]] && echo gone || echo $s; }
run_case() {  # label  sed-expr
  local label=$1 expr=$2
  stopall; sleep 1; rm -rf "$SB"; mkdir -p "$SB"
  sed -e "$expr" -e 's/^is_job() {.*/&\n  [[ $(tr "\\0" " " 2>\/dev\/null < \/proc\/$1\/cmdline) == *"#T:"* ]] || { REASON="not a test process"; return 1; }/' "$NEW" > $SB/wd-test.sh
  bash -n $SB/wd-test.sh || { bad "patched copy has a syntax error"; return; }
  spawn api api 300 100; spawn estimate estimate 200 100; spawn batch batch 150 50; spawn gpu gpu 100 30; spawn unmarked - 80 10
  sleep 8
  declare -gA T
  for n in api estimate batch gpu unmarked; do T[$n]=$(pgrep -u "$USER" -f "#T:$n#" | head -1); done
  echo "## $label  pids: $(for n in api estimate batch gpu unmarked; do printf '%s=%s ' $n ${T[$n]}; done)"
  HOME=$SB WD_INTERVAL=3 setsid nohup bash $SB/wd-test.sh > $SB/out.txt 2>&1 < /dev/null &
  sleep 8
  echo "-- sandbox log:"; sed 's/^/   /' $SB/logs/watchdog.log
  echo "-- sandbox state: $(cat $SB/logs/watchdog.json)"
}

echo "# P0.8 real loop test $(date -u +%FT%TZ)"
live_log_before=$(sha256sum < ~/logs/watchdog.log); live_pid_before=$(cat ~/logs/watchdog.pid)

run_case "HOT CPU (threshold forced to 0, resume disabled)" 's/(( ctemp >= 90 ))/(( ctemp >= 0 ))/; s/ctemp <= 80/ctemp <= -1/'
echo "states: api=$(state ${T[api]}) estimate=$(state ${T[estimate]}) batch=$(state ${T[batch]}) gpu=$(state ${T[gpu]}) unmarked=$(state ${T[unmarked]})"
[[ $(state ${T[batch]}) == T ]] && ok "real loop SIGSTOPped the marked batch process" || bad "batch not stopped"
for n in api estimate; do s=$(state ${T[$n]}); [[ $s != T && $s != gone ]] && ok "marked $n (the busiest process) was NOT paused (state $s)" || bad "$n state $s"; done
grep -q "PAUSED cpu job ${T[batch]} " $SB/logs/watchdog.log && ok "log records PAUSED cpu job for the batch pid" || bad "no PAUSED line for batch"
grep -qE "PAUSED cpu job (${T[api]}|${T[estimate]}) " $SB/logs/watchdog.log && bad "log shows api/estimate paused" || ok "log never mentions api/estimate"

run_case "LOW MEMORY (threshold forced high)" 's/memavail < 4096/memavail < 999999999/'
echo "states: api=$(state ${T[api]}) estimate=$(state ${T[estimate]}) batch=$(state ${T[batch]}) gpu=$(state ${T[gpu]}) unmarked=$(state ${T[unmarked]})"
grep -q "STOPPED largest job ${T[batch]} " $SB/logs/watchdog.log && ok "real loop SIGTERMed the largest ELIGIBLE job: the marked batch process" || bad "no STOPPED line for batch"
[[ $(state ${T[batch]}) == gone ]] && ok "batch process is gone (terminated)" || bad "batch still $(state ${T[batch]})"
for n in api estimate; do s=$(state ${T[$n]}); [[ $s != T && $s != gone ]] && ok "marked $n (largest processes) survived (state $s)" || bad "$n state $s"; done
grep -qE "STOPPED largest job (${T[api]}|${T[estimate]}) " $SB/logs/watchdog.log && bad "api/estimate were targeted" || ok "api/estimate never targeted"

echo; echo "=== live watchdog untouched by this test"
[[ $(sha256sum < ~/logs/watchdog.log) == "$live_log_before" && $(cat ~/logs/watchdog.pid) == "$live_pid_before" ]] && ok "live pid file and log unchanged" || bad "live files changed"
stopall; sleep 1
leftover=$(pgrep -u "$USER" -f '#T:' | wc -l); [[ $leftover == 0 ]] && ok "no test process left" || bad "$leftover test processes left"
(( fail )) && echo "RESULT: FAIL" || echo "RESULT: PASS"
exit $fail

#!/bin/bash
# tools/watchdog/test-dryrun.sh - P0.8 dry-run test (HOST ONLY; run by tools/ci/P0.8.sh). Throwaway processes only; no signal to anything else.
NEW=${NEW:-$(ls "$HOME/platform/tools/server-watchdog.sh" "$HOME/platform/tools/watchdog/server-watchdog.sh" 2>/dev/null | head -1)}
ORIG=$HOME/watchdog.sh.orig
OUT=$HOME/platform/logs/p08-dryrun-test.log
exec > >(tee "$OUT") 2>&1
fail=0
ok()  { echo "PASS  $*"; }
bad() { echo "FAIL  $*"; fail=1; }
PY=$(command -v python3)
echo "# P0.8 test $(date -u +%FT%TZ) host=$(hostname) python=$PY new=$NEW"

spawn() {  # NAME ROLE(or -) MB DUTY(0-100)
  local name=$1 role=$2 mb=$3 duty=$4 code
  code="#T:$name#
import time
b = bytearray(b'\\1') * ($mb * 1024 * 1024)
end = time.time() + 150
duty = $duty / 100.0
while time.time() < end:
    if duty >= 1.0:
        continue
    t = time.time()
    while time.time() - t < 0.1 * duty:
        pass
    time.sleep(0.1 * (1 - duty))
"
  if [[ $role == - ]]; then
    nice -n 19 setsid "$PY" -c "$code" > /dev/null 2>&1 < /dev/null &
  elif [[ $role == EMPTY ]]; then
    nice -n 19 env VIN_PLATFORM_ROLE= setsid "$PY" -c "$code" > /dev/null 2>&1 < /dev/null &
  else
    nice -n 19 env "VIN_PLATFORM_ROLE=$role" setsid "$PY" -c "$code" > /dev/null 2>&1 < /dev/null &
  fi
}
cleanup() { for n in api estimate tailer supervisor redirector edge-guard batch gpu unmarked weird multi empty; do pkill -u "$USER" -f "#T:$n#" 2>/dev/null; done; pkill -u "$USER" -f 'sleep 151' 2>/dev/null; }
trap cleanup EXIT

# protected roles: busiest and largest on purpose, so the OLD logic would pick them
spawn api         api         700 100
spawn estimate    estimate    500 100
spawn tailer      tailer       60 80
spawn supervisor  supervisor   60 80
spawn redirector  redirector   60 80
spawn edge-guard  edge-guard   60 80
# job roles and unmarked
spawn batch       batch       400 50
spawn gpu         gpu         250 30
spawn unmarked    -           150 10
# odd values
spawn weird       whatever     50 70
spawn multi       'batch gpu'  50 70
spawn empty       EMPTY        50 70
# marked but not python
env VIN_PLATFORM_ROLE=batch sleep 151 > /dev/null 2>&1 < /dev/null &
sleep 9

declare -A P
for n in api estimate tailer supervisor redirector edge-guard batch gpu unmarked weird multi empty; do
  P[$n]=$(pgrep -u "$USER" -f "#T:$n#" | head -1)
  [[ -n ${P[$n]} ]] || bad "test process $n did not start"
done
SLP=$(pgrep -u "$USER" -x sleep | while read -r q; do tr '\0' ' ' < /proc/$q/cmdline | grep -q 'sleep 151' && echo $q; done | head -1)
echo "# test pids: $(for n in "${!P[@]}"; do printf '%s=%s ' $n ${P[$n]}; done) marked-sleep=$SLP"

echo; echo "=== (A) side-effect baseline"
pidf_before=$(cat ~/logs/watchdog.pid); logsz_before=$(stat -c %s ~/logs/watchdog.log); logsha_before=$(sha256sum < ~/logs/watchdog.log)
echo "live watchdog pid file=$pidf_before, log bytes=$logsz_before"

echo; echo "=== (B) OLD logic (the original script's is_job, extracted verbatim) on the same processes"
eval "$(sed -n '/^is_job()/,/^}/p' "$ORIG" | sed 's/^is_job()/old_is_job()/')"
old_busiest() { ps -u "$USER" -o pid=,pcpu= --sort=-pcpu | while read -r p c; do old_is_job $p && { echo $p; break; }; done; }
old_largest() { ps -u "$USER" -o pid=,rss= --sort=-rss | while read -r q r; do old_is_job $q && { echo $q; break; }; done; }
ob=$(old_busiest); ol=$(old_largest)
nm() { for n in "${!P[@]}"; do [[ ${P[$n]} == "$1" ]] && { echo $n; return; }; done; echo "pid $1"; }
echo "OLD would pause (cpu) : $ob  [$(nm $ob)]"
echo "OLD would stop (mem)  : $ol  [$(nm $ol)]"
[[ $(nm $ob) == api || $(nm $ob) == estimate ]] && ok "old logic picks a marked api/estimate process as the cpu victim (the problem P0.8 fixes)" || bad "old cpu pick was $(nm $ob), expected api/estimate"
[[ $(nm $ol) == api ]] && ok "old logic picks the api process as the memory victim" || bad "old mem pick was $(nm $ol), expected api"

echo; echo "=== (C) NEW dry run, all simulations, GPU pids = every test pid"
ALL=$(IFS=,; echo "${P[*]}")
R=$(bash "$NEW" --dry-run --gpu-pids "$ALL"); rc=$?
echo "$R"
[[ $rc == 0 ]] && ok "dry run exit 0" || bad "dry run exit $rc"
would=$(echo "$R" | grep '^WOULD_')
for n in api estimate tailer supervisor redirector edge-guard; do
  echo "$R" | grep "^PROC ${P[$n]} " | grep -q 'PROTECTED (role='"$n"')' && ok "$n process listed PROTECTED" || bad "$n not listed as PROTECTED"
  echo "$would" | grep -qw "${P[$n]}" && bad "$n pid ${P[$n]} appears in a WOULD_ line" || ok "$n pid absent from every WOULD_ line"
done
for n in weird multi empty; do
  echo "$R" | grep "^PROC ${P[$n]} " | grep -q 'PROTECTED (unknown role' && ok "$n (odd role value) fails safe: PROTECTED" || bad "$n not PROTECTED"
  echo "$would" | grep -qw "${P[$n]}" && bad "$n pid in WOULD_" || ok "$n pid absent from WOULD_ lines"
done
echo "$would" | grep -q "^WOULD_PAUSE gpu ${P[batch]} " && ok "marked batch is in the GPU pause list" || bad "batch missing from GPU pause list"
echo "$would" | grep -q "^WOULD_PAUSE gpu ${P[gpu]} " && ok "marked gpu is in the GPU pause list" || bad "gpu missing from GPU pause list"
echo "$would" | grep -q "^WOULD_PAUSE gpu ${P[unmarked]} " && ok "unmarked python is in the GPU pause list (behaviour unchanged)" || bad "unmarked missing from GPU pause list"
echo "$would" | grep -q "^WOULD_PAUSE cpu ${P[batch]}\$" && ok "hot CPU: the busiest ELIGIBLE job is the marked batch process (api/estimate are busier but skipped)" || bad "cpu pick is not batch"
echo "$would" | grep -q "^WOULD_RENICE load ${P[batch]}\$" && ok "high load: renice target is the marked batch process" || bad "load pick is not batch"
echo "$would" | grep -q "^WOULD_STOP mem ${P[batch]}\$" && ok "low memory: the largest ELIGIBLE job is the marked batch process (api 700 MB and estimate 500 MB are larger but skipped)" || bad "mem pick is not batch"
if [[ -n $SLP ]]; then
  echo "$R" | grep "^PROC $SLP " | grep -q 'marked but not python' && ok "marked non-python (sleep, role=batch) is listed but never a job" || bad "marked sleep not reported as expected"
  echo "$would" | grep -qw "$SLP" && bad "sleep pid in WOULD_" || ok "marked non-python pid absent from WOULD_ lines"
fi
echo "$R" | grep -q "^PROC ${P[unmarked]} .*job (unmarked)" && ok "unmarked python reported as job (unmarked)" || bad "unmarked not reported as job"
for app in 'demandlab.api:app' 'vinoracle.api:app' 'demandlab.monitor'; do
  ap=$(pgrep -u "$USER" -f "$app" | while read -r q; do tr '\0' ' ' < /proc/$q/cmdline 2>/dev/null | grep -q '^bash -c' || echo $q; done | head -1)
  [[ -n $ap ]] && echo "$R" | grep "^PROC $ap " | grep -q 'app (excluded)' && ok "live app '$app' (pid $ap) still excluded (never a job)" || bad "app '$app' (pid '$ap') not shown as excluded"
done

echo; echo "=== (D) dry run with --simulate mem only / no GPU pids on the command line (real nvidia-smi list)"
R2=$(bash "$NEW" --dry-run --simulate mem,gpu); echo "$R2" | grep -E '^(==|WOULD_|SKIP|NO_TARGET)'
echo "$R2" | grep -q "^WOULD_STOP mem ${P[batch]}\$" && ok "mem-only simulation picks batch" || bad "mem-only pick wrong"
echo "$R2" | grep -q '^WOULD_PAUSE cpu' && bad "cpu simulated though not requested" || ok "unrequested simulations not run"

echo; echo "=== (E) old vs new is_job over EVERY pid on the host (unmarked behaviour must be identical)"
eval "$(sed -n '/^platform_role()/,/^}/p;/^is_job()/,/^}/p' "$NEW" | sed 's/^is_job()/new_is_job()/')"
same=0; diffs=0; difflist=; difpids=()
for d in /proc/[0-9]*; do
  q=${d#/proc/}
  old_is_job $q; o=$?; new_is_job $q; n=$?
  platform_role $q; mk=$?
  if (( o == n )); then same=$((same+1)); else diffs=$((diffs+1)); difflist+="$q(old=$o,new=$n,role=${ROLE// /_}) "; difpids+=("$q"); fi
done
echo "pids compared: $((same+diffs)); identical verdict: $same; different: $diffs"
echo "different pids: $difflist"
# The expected set is COMPUTED, not counted (the old hard-coded 9 broke as soon as a real marked python process, such as the stage
# supervisord with role=supervisor, existed). A pid may differ only when it is marked with a protected role (not batch, not gpu).
# The nine test processes must all be in the differing set; every other differing pid must be a real marked python process.
others=0; others_list=
for q in "${difpids[@]}"; do
  platform_role $q; mk=$?
  is_test=0; for n in api estimate tailer supervisor redirector edge-guard weird multi empty; do [[ ${P[$n]} == "$q" ]] && is_test=1; done
  if (( is_test )); then continue; fi
  if (( mk == 0 )) && [[ $ROLE != batch && $ROLE != gpu ]]; then others=$((others+1)); others_list+="$q(role='$ROLE') "
  else bad "pid $q changed verdict but is not a marked protected-role python process (role '${ROLE:-unmarked}')"; fi
done
test_diffs=$((diffs - others))
(( test_diffs == 9 )) && ok "all 9 marked test processes (6 allow-list roles + 3 odd values) changed from job to protected" || bad "expected 9 test pids in the differing set, found $test_diffs"
echo "other differing pids (real marked python processes, protected by design): ${others_list:-none}"
for n in api estimate tailer supervisor redirector edge-guard weird multi empty; do echo "$difflist" | grep -q "${P[$n]}(old=0,new=1" || bad "$n not in diff list as old=job,new=protected"; done
for n in batch gpu unmarked; do echo "$difflist" | grep -q "${P[$n]}(" && bad "$n verdict changed" || ok "$n verdict unchanged (still a job)"; done

echo; echo "=== (F) the dry run changed nothing"
[[ $(cat ~/logs/watchdog.pid) == "$pidf_before" ]] && ok "live pid file untouched ($pidf_before)" || bad "pid file changed"
[[ $(stat -c %s ~/logs/watchdog.log) == "$logsz_before" ]] && [[ $(sha256sum < ~/logs/watchdog.log) == "$logsha_before" ]] && ok "live watchdog.log untouched" || bad "watchdog.log changed"
for n in "${!P[@]}"; do
  st=$(awk '{print $3}' /proc/${P[$n]}/stat 2>/dev/null)
  [[ -n $st && $st != T ]] && : || bad "$n pid ${P[$n]} state '$st' (stopped or gone)"
done
ok "all test processes still alive and not stopped (no signal was sent)"
ps -o pid,stat,ni -p "$pidf_before" | tail -1 | sed 's/^/live watchdog: /'

echo; (( fail )) && echo "RESULT: FAIL" || echo "RESULT: PASS"
exit $fail

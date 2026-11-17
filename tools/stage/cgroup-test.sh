#!/usr/bin/env bash
# tools/stage/cgroup-test.sh - does `systemd-run --user --scope -p MemoryMax=...` give us a REAL memory cap on this host?
# RUNS ON THE HOST ONLY. The plan relies on per-process RSS caps ONLY IF this works (ulimit -v is never used: it breaks torch and
# Arrow). The test allocates inside a throwaway scope with a 300 MB cap:
#   control   : 120 MB allocation under the cap must succeed
#   over cap  : 700 MB allocation must be killed by the kernel (OOM kill inside the scope), and the host must be unaffected
#   child     : a forked child allocating over the cap must be killed too (the cap is on the cgroup, not on one pid)
# Measures MemAvailable before/after. Writes ~/platform/run/cgroup-test.result: ENFORCED or NOT-ENFORCED plus the reason.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=cgroup-test
. "$HERE/lib.sh"
need_cmds systemd-run python3
export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}
[ -S "$XDG_RUNTIME_DIR/bus" ] && export DBUS_SESSION_BUS_ADDRESS=${DBUS_SESSION_BUS_ADDRESS:-unix:path=$XDG_RUNTIME_DIR/bus}
RES=$RUN/cgroup-test.result
mkdir -p "$RUN"
CAP=300M
ctl=/sys/fs/cgroup/user.slice/user-$(id -u).slice/user@$(id -u).service/cgroup.controllers
echo "user manager controllers: $(cat "$ctl" 2>/dev/null || echo unreadable)"
echo "cgroup fs: $(stat -fc %T /sys/fs/cgroup)  systemd $(systemctl --version | head -1)  user manager: $(systemctl --user is-system-running 2>&1)"
echo "MemAvailable before: $(mem_avail_mb) MB"

alloc='import sys,os,time
mb=int(sys.argv[1]); fork=len(sys.argv)>2
def grab(n):
    b=[]
    for i in range(n):
        b.append(bytearray(1024*1024)); b[-1][::4096]=b"x"*len(b[-1][::4096])
    return b
if fork:
    pid=os.fork()
    if pid==0:
        h=grab(mb); print("child allocated",mb,"MB"); sys.exit(0)
    _,st=os.waitpid(pid,0); print("child status",st); sys.exit(0 if st==0 else 9)
h=grab(mb); print("allocated",mb,"MB"); time.sleep(0.5)'
run_scope() { # label mb [fork]
  local name=vin-cgtest-$$-$RANDOM rc
  systemd-run --user --scope --quiet --collect -u "$name" -p MemoryMax=$CAP -p MemorySwapMax=0 python3 -c "$alloc" "${@:2}" 2>&1 | sed "s/^/    [$1] /"
  rc=${PIPESTATUS[0]}
  echo "    [$1] exit code $rc"
  return $rc
}

result=ENFORCED; reason=""
echo "-- control: 120 MB under a $CAP cap"
if run_scope control 120; then echo "ok: the scope started and the under-cap allocation succeeded"; else result=NOT-ENFORCED; reason="cannot even start a scope: $(systemd-run --user --scope --quiet true 2>&1 | head -2 | tr '\n' ' ')"; fi
if [ "$result" = ENFORCED ]; then
  echo "-- over cap: 700 MB under a $CAP cap (must be killed)"
  if run_scope overcap 700; then result=NOT-ENFORCED; reason="a 700 MB allocation survived a $CAP cap"; echo "FAIL: not killed"; else echo "ok: killed by the kernel"; fi
fi
if [ "$result" = ENFORCED ]; then
  echo "-- forked child over the cap (must be killed too)"
  if run_scope child 700 fork; then result=NOT-ENFORCED; reason="a forked child survived the cap"; echo "FAIL"; else echo "ok: the child was killed as well"; fi
fi
echo "MemAvailable after: $(mem_avail_mb) MB (the live API alone is ~8 GB, so a 700 MB probe is invisible)"
echo "leftover cgtest scopes: $(systemctl --user list-units --all --no-legend 'vin-cgtest-*' 2>/dev/null | wc -l)"
echo "$result ${reason:+($reason)}" > "$RES"
echo "RESULT: $result ${reason:+($reason)}"
exit 0

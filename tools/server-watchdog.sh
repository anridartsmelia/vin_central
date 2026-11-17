#!/bin/bash
# GPU-host watchdog: keeps training/backtest jobs from cooking the machine or starving it.
#   GPU >= 85°C          pause (SIGSTOP) the GPU jobs; resume (SIGCONT) at <= 75°C
#   CPU >= 90°C          pause the busiest job; resume at <= 80°C
#   RAM available < 4 GB stop (SIGTERM) the largest job before the kernel picks something worse
#   load > 2x cores      renice the busiest jobs to +15
#   disk < 20 GB free    log only
# "Jobs" are the platform account's python processes that are NOT one of the apps (uvicorn APIs, the
# monitor, Postgres, Vite, the Nest backend). Apps are never paused or stopped.
#
# Role allow-list (platform processes). A process may carry VIN_PLATFORM_ROLE in its
# environment (read from /proc/<pid>/environ, never sourced):
#   api estimate tailer supervisor redirector edge-guard   never paused, stopped or reniced
#   batch gpu                                              the ONLY platform roles that are jobs
#                                                          (when the command line is python)
#   any other value, or an environ that cannot be read     protected (fail safe: never act on
#                                                          what cannot be classified)
# A process without the variable is judged exactly as before (python, not an app).
#
# Dry run (changes nothing, signals nothing, writes no pid/log/state file):
#   server-watchdog.sh --dry-run [--simulate gpu,cpu,mem,load] [--gpu-pids PID,PID]
# lists every python or marked process with its verdict, then says which pids it WOULD
# pause / stop / renice under a simulated hot GPU, hot CPU, low memory and high load.
# Status: ~/logs/watchdog.json (shown on the training monitor); events: ~/logs/watchdog.log
LOG=~/logs/watchdog.log; STATE=~/logs/watchdog.json
INTERVAL=${WD_INTERVAL:-30}; NPROC=$(nproc)
DRYRUN=0; SIM=gpu,cpu,mem,load; SIM_GPU_PIDS=
while (( $# )); do
  case $1 in
    --dry-run) DRYRUN=1 ;;
    --simulate) shift; SIM=$1 ;;
    --gpu-pids) shift; SIM_GPU_PIDS=${1//,/ } ;;
    *) echo "usage: $0 [--dry-run [--simulate gpu,cpu,mem,load] [--gpu-pids PID,PID]]" >&2; exit 2 ;;
  esac
  shift
done
if (( ! DRYRUN )); then mkdir -p ~/logs; echo $$ > ~/logs/watchdog.pid; fi
declare -A paused   # pid -> reason (gpu|cpu)
log() { echo "$(date '+%F %T') $*" >> $LOG; }
# platform_role PID -> sets ROLE; rc 0 = marked (ROLE may be empty), 1 = unmarked, 2 = environ unreadable
platform_role() {
  local kv; ROLE=
  [[ -d /proc/$1 ]] || return 1
  [[ -r /proc/$1/environ ]] || return 2
  while IFS= read -r -d '' kv; do
    if [[ $kv == VIN_PLATFORM_ROLE=* ]]; then ROLE=${kv#*=}; return 0; fi
  done 2>/dev/null < /proc/$1/environ
  return 1
}
is_job() {  # pid -> true when it is a job we may act on; REASON says why (used by --dry-run)
  local a rc; REASON=; ROLE=
  a=$(tr '\0' ' ' 2>/dev/null < /proc/$1/cmdline) || { REASON="gone"; return 1; }
  [[ $(stat -c %U /proc/$1 2>/dev/null) == "$USER" ]] || { REASON="not mine"; return 1; }
  [[ $a =~ python ]] || { REASON="not python"; return 1; }
  platform_role $1; rc=$?
  if (( rc == 0 )); then
    case $ROLE in
      batch|gpu) REASON="job (role=$ROLE)"; return 0 ;;
      api|estimate|tailer|supervisor|redirector|edge-guard) REASON="PROTECTED (role=$ROLE)" ;;
      *) REASON="PROTECTED (unknown role '$ROLE')" ;;
    esac
    return 1
  elif (( rc == 2 )); then REASON="PROTECTED (environ unreadable)"; return 1
  fi
  [[ $a =~ uvicorn|demandlab\.monitor|watchdog|vite|dist/main ]] && { REASON="app (excluded)"; return 1; }
  REASON="job (unmarked)"
  return 0
}
cpu_temp() {
  local m=0 v f
  for f in /sys/class/hwmon/hwmon*/temp*_input /sys/class/thermal/thermal_zone*/temp; do
    [[ -r $f ]] || continue; v=$(cat $f 2>/dev/null) || continue
    (( v > m && v < 130000 )) && m=$v
  done
  echo $(( m / 1000 ))
}
busiest_job() { ps -u "$USER" -o pid=,pcpu= --sort=-pcpu | while read -r p c; do is_job $p && { echo $p; break; }; done; }
largest_job() { ps -u "$USER" -o pid=,rss= --sort=-rss | while read -r q r; do is_job $q && { echo $q; break; }; done; }

dry_run() {
  local p rss pcpu nice cmd role n=0 gp
  echo "# watchdog dry run: no signal is sent, nothing is written (pid $$, user $USER, $NPROC cores)"
  echo "# every python or marked process of $USER; verdict as the live loop would judge it"
  printf '# %-8s %-10s %7s %5s  %s\n' PID ROLE RSS_MB CPU% "VERDICT | COMMAND"
  while read -r p rss pcpu nice; do
    cmd=$(tr '\0\n' '  ' 2>/dev/null < /proc/$p/cmdline | cut -c1-70); [[ -n $cmd ]] || continue
    is_job $p; rc=$?; role=${ROLE:--}
    if [[ $REASON == "not python" ]]; then   # shown only when marked; never a job
      platform_role $p || continue; role=${ROLE:--}; REASON="marked but not python (never a job)"
    fi
    printf 'PROC %-8s %-10s %7s %5s  %s | %s\n' "$p" "$role" "$(( rss / 1024 ))" "$pcpu" "$REASON" "$cmd"
    (( rc == 0 )) && n=$((n+1))
  done < <(ps -u "$USER" -o pid=,rss=,pcpu=,ni= --sort=-pcpu)
  echo "# eligible jobs: $n"
  if [[ ,$SIM, == *,gpu,* ]]; then
    gp=${SIM_GPU_PIDS:-$(nvidia-smi --query-compute-apps=pid --format=csv,noheader 2>/dev/null | tr -d ' ')}
    echo "== simulated GPU >= 85C: would SIGSTOP these of the GPU pids [${gp:-none}]"
    for p in $gp; do
      if is_job $p; then echo "WOULD_PAUSE gpu $p ($REASON)"; else echo "SKIP gpu $p ($REASON)"; fi
    done
  fi
  if [[ ,$SIM, == *,cpu,* ]]; then
    p=$(busiest_job); echo "== simulated CPU >= 90C: would SIGSTOP the busiest job"
    if [[ -n $p ]]; then echo "WOULD_PAUSE cpu $p"; else echo "NO_TARGET cpu"; fi
  fi
  if [[ ,$SIM, == *,mem,* ]]; then
    p=$(largest_job); echo "== simulated RAM available < 4 GB: would SIGTERM the largest job"
    if [[ -n $p ]]; then echo "WOULD_STOP mem $p"; else echo "NO_TARGET mem"; fi
  fi
  if [[ ,$SIM, == *,load,* ]]; then
    p=$(busiest_job); echo "== simulated load > 2x cores: would renice +15 the busiest job"
    if [[ -n $p ]]; then echo "WOULD_RENICE load $p"; else echo "NO_TARGET load"; fi
  fi
  echo "# dry run done"
}
if (( DRYRUN )); then dry_run; exit 0; fi

log "watchdog started (pid $$, every ${INTERVAL}s, $NPROC cores)"
log "role allow-list on: VIN_PLATFORM_ROLE in {api estimate tailer supervisor redirector edge-guard} is never touched; only {batch gpu} are jobs"
while true; do
  read -r gtemp gutil gmem gpow < <(nvidia-smi --query-gpu=temperature.gpu,utilization.gpu,memory.used,power.draw --format=csv,noheader,nounits 2>/dev/null | tr -d ' ' | tr ',' ' ')
  gpids=$(nvidia-smi --query-compute-apps=pid --format=csv,noheader 2>/dev/null | tr -d ' ')
  ctemp=$(cpu_temp); load1=$(cut -d' ' -f1 /proc/loadavg)
  memavail=$(( $(awk '/MemAvailable/{print $2}' /proc/meminfo) / 1024 ))
  diskfree=$(df -BG --output=avail ~ | tail -1 | tr -dc 0-9)
  actions=()
  # GPU heat
  if [[ -n $gtemp ]] && (( gtemp >= 85 )); then
    for p in $gpids; do
      if is_job $p && [[ -z ${paused[$p]} ]]; then kill -STOP $p && paused[$p]=gpu && log "PAUSED gpu job $p (GPU ${gtemp}°C)" && actions+=("pause $p"); fi
    done
  fi
  # CPU heat
  if (( ctemp >= 90 )); then
    p=$(busiest_job); if [[ -n $p && -z ${paused[$p]} ]]; then kill -STOP $p && paused[$p]=cpu && log "PAUSED cpu job $p (CPU ${ctemp}°C)" && actions+=("pause $p"); fi
  fi
  # resume when cool again (or when the process is gone)
  for p in "${!paused[@]}"; do
    if [[ ! -d /proc/$p ]]; then unset "paused[$p]"; continue; fi
    if { [[ ${paused[$p]} == gpu ]] && (( ${gtemp:-0} <= 75 )); } || { [[ ${paused[$p]} == cpu ]] && (( ctemp <= 80 )); }; then
      kill -CONT $p && log "RESUMED job $p (GPU ${gtemp}°C, CPU ${ctemp}°C)" && actions+=("resume $p"); unset "paused[$p]"
    fi
  done
  # memory
  if (( memavail < 4096 )); then
    p=$(largest_job)
    [[ -n $p ]] && kill -TERM $p && log "STOPPED largest job $p (RAM available ${memavail} MB)" && actions+=("stop $p")
  fi
  # load
  if awk -v l=$load1 -v n=$NPROC 'BEGIN{exit !(l > 2*n)}'; then
    p=$(busiest_job); [[ -n $p ]] && renice -n 15 -p $p >/dev/null 2>&1 && log "reniced job $p (load $load1)" && actions+=("renice $p")
  fi
  (( diskfree < 20 )) && log "LOW DISK: ${diskfree} GB free"
  printf '{"t":"%s","gpu_c":%s,"gpu_util":%s,"gpu_mem_mb":%s,"gpu_w":%s,"cpu_c":%s,"load1":%s,"cores":%s,"ram_avail_mb":%s,"disk_free_gb":%s,"paused":[%s],"last_actions":"%s"}\n' \
    "$(date -u +%FT%TZ)" "${gtemp:-null}" "${gutil:-null}" "${gmem:-null}" "${gpow:-null}" "${ctemp:-null}" "$load1" "$NPROC" "$memavail" "${diskfree:-null}" \
    "$(IFS=,; echo "${!paused[*]}")" "${actions[*]}" > $STATE
  sleep $INTERVAL
done

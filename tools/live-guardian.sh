#!/bin/bash
# Live-demo guardian (host). Every 60 s checks the seven live apps; if one has been down for 3 checks in a row it runs
# ~/start_all.sh, which only starts what is down (idempotent). At most one restart attempt per 10 minutes.
# It never kills anything and never touches stage processes. Log: ~/platform/logs/live-guardian.log
# Started with VIN_PLATFORM_ROLE=supervisor so the watchdog never pauses or kills it.
#   start: VIN_PLATFORM_ROLE=supervisor setsid nohup bash ~/platform/tools/live-guardian.sh > /dev/null 2>&1 < /dev/null &
#   stop:  kill $(cat ~/platform/run/live-guardian.pid)
LOG=~/platform/logs/live-guardian.log
echo $$ > ~/platform/run/live-guardian.pid
declare -A down      # port -> consecutive failed checks
last_try=0
log() { echo "$(date -u +%FT%TZ) $*" >> $LOG; }
log "guardian started (pid $$)"
while true; do
  bad=()
  for p in 3001 5173 5180 5190 8099 8110 8600; do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 6 "http://127.0.0.1:$p/")
    if [ "$code" = "000" ]; then down[$p]=$(( ${down[$p]:-0} + 1 )); else
      [ "${down[$p]:-0}" -ge 3 ] && log "port $p is back (HTTP $code)"; down[$p]=0; fi
    [ "${down[$p]:-0}" -ge 3 ] && bad+=("$p")
  done
  if [ ${#bad[@]} -gt 0 ] && [ $(( $(date +%s) - last_try )) -ge 600 ]; then
    last_try=$(date +%s)
    log "DOWN for 3+ checks: ${bad[*]} -> running start_all.sh"
    bash ~/start_all.sh >> $LOG 2>&1
  fi
  sleep 60
done

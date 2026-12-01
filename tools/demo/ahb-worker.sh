#!/usr/bin/env bash
# tools/demo/ahb-worker.sh start|stop|status|health|run <vinworker args> - the AutoHelperBot scrape worker of the DEMO. RUNS ON THE HOST ONLY.
# The demo's counterpart of ~/platform/scrapers/ahb-worker-3103.sh (stage). It takes the jobs the demo's AutoHelperBot buttons queue
# (scrapers.sh on first). Not restarted after a reboot or a crash, and down.sh does not stop it: run start / stop yourself.
#   code      vinworker + autohelperbot_scraper.py of the stage release the active demo release was frozen from (RELEASE.txt from=),
#             or of the stage release set with `ahb-worker.sh code <label>` (AHB_CODE in features.env; `code clear` goes back)
#   python    the live scrapers venv (same requirements; playwright + chromium already there)
#   sign-in   AUTOHELPERBOT_EMAIL/PASSWORD from the live scrapers .env (ENV_FILE); never printed
#   backend   the demo Nest on loopback (127.0.0.1:<port> on a loopback bind, else the 127.0.0.1:8188 listener); SERVICE_TOKEN =
#             SERVICE_TOKEN_WORKER_SCRAPE of demo-service-tokens.env (client worker-scrape in the demo database)
#   jobs      SOURCES=autohelperbot only, OFFICE_VPN=true. Copart/IAAI stay off: Imperva hCaptcha from this host (never bypass).
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=demo-ahb-worker
. "$HERE/lib.sh"
LIVE=$HOME/VIN-Intelligence-Platform-Docs/apps/scrapers
BASE=$PLATFORM/scrapers
PIDF=$BASE/ahb-worker-demo.pid
LOGF=$DEMO_LOGS/ahb-worker.log

backend_url() {
  if [ "$(demo_bind)" = 127.0.0.1 ] && [ -z "$(net_get TLS_CERT_FILE "")" ]; then echo "http://127.0.0.1:$(demo_port)"
  else echo "http://127.0.0.1:$DEMO_SELF_PORT"; fi
}

setup_env() {
  local rel tok
  # The scraper code: the stage release named by AHB_CODE (environment, else features.env, set with `code <label>`), else the
  # stage release the demo was frozen from. The worker protocol is the same in both, so a newer scraper can serve the demo.
  rel=${AHB_CODE:-$(feat_get AHB_CODE "")}
  [ -n "$rel" ] || rel=$(sed -n 's/^from=//p' "$DEMO_CURRENT/RELEASE.txt" | head -1)
  [ -n "$rel" ] && [ -d "$rel/apps/scrapers/vinworker" ] || die "no vinworker in '${rel}' (AHB_CODE, or the stage release the demo was frozen from)"
  echo "scraper code: $rel"
  [ -x "$LIVE/.venv/bin/python" ] || die "no scrapers venv at $LIVE/.venv"
  [ "$(stat -c %a "$ENV_TOKENS")" = 600 ] || die "$ENV_TOKENS must be mode 600"
  tok=$(sed -n 's/^SERVICE_TOKEN_WORKER_SCRAPE=//p' "$ENV_TOKENS" | head -1 | tr -d '\r"')
  [ -n "$tok" ] || die "SERVICE_TOKEN_WORKER_SCRAPE is empty in $ENV_TOKENS"
  export SERVICE_TOKEN="$tok"; tok=""
  export WORKER_TOKEN=""                       # never the live shared token (the live .env has one)
  export BACKEND_URL; BACKEND_URL=$(backend_url)
  export ENV_FILE="$LIVE/.env" SCRAPERS_HOME="$rel/apps/scrapers"
  export SOURCES=autohelperbot OFFICE_VPN=true QUEUE=scrape WORKERS=1 HEADLESS=true WORKER_ID=gpuhost-ahb-demo
  export PROFILES_DIR="$BASE/profiles-demo" DATA_DIR="$BASE/data-demo" HEARTBEAT_FILE="$BASE/ahb-worker-demo.heartbeat"
  export FONTCONFIG_FILE=$HOME/envs/chromelibs/etc/fonts/fonts.conf LD_LIBRARY_PATH=$HOME/envs/chromelibs/lib
  export VIN_DEMO=1 VIN_PLATFORM_ROLE=batch PYTHONDONTWRITEBYTECODE=1
  mkdir -p "$BASE" "$DEMO_LOGS"
  cd "$rel/apps/scrapers" || die "cannot enter $rel/apps/scrapers"
}
alive() { pidfile_alive "$PIDF"; }

case "${1:-}" in
  start)
    alive && { echo "already running (pid $(cat "$PIDF"))"; exit 0; }
    [ "$(feat_get SCRAPERS off)" = on ] || echo "note: the demo's scrape buttons are off; run scrapers.sh on, or no job will be queued"
    setup_env
    setsid nohup "$LIVE/.venv/bin/python" -m vinworker start >> "$LOGF" 2>&1 < /dev/null &
    echo $! > "$PIDF"; sleep 3
    alive && echo "started pid $(cat "$PIDF"); log $LOGF" || { echo "did not stay up; tail:"; tail -20 "$LOGF"; exit 1; } ;;
  stop)
    alive || { echo "not running"; exit 0; }
    p=$(cat "$PIDF"); kill -TERM -- "-$p" 2>/dev/null || kill -TERM "$p"
    for _ in $(seq 1 30); do kill -0 "$p" 2>/dev/null || break; sleep 1; done
    kill -0 "$p" 2>/dev/null && echo "still running after 30 s (pid $p)" || { rm -f "$PIDF"; echo "stopped"; } ;;
  status)
    alive && echo "running pid $(cat "$PIDF")" || echo "not running"; tail -5 "$LOGF" 2>/dev/null ;;
  health) setup_env; exec "$LIVE/.venv/bin/python" -m vinworker health ;;
  run)    setup_env; shift; exec "$LIVE/.venv/bin/python" -m vinworker "$@" ;;
  code)   # code <stage release label> | code clear : which scraper code the worker runs (takes effect on the next start)
    lbl=${2:-}; tmp=$(mktemp)
    [ -f "$DEMO_FEATURES" ] && grep -v '^AHB_CODE=' "$DEMO_FEATURES" > "$tmp"
    if [ "$lbl" != clear ]; then
      echo "$lbl" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$' || { rm -f "$tmp"; die "usage: $0 code <stage release label>|clear"; }
      d=$PLATFORM/releases/$lbl/platform
      [ -d "$d/apps/scrapers/vinworker" ] || { rm -f "$tmp"; die "no vinworker in $d"; }
      echo "AHB_CODE=$d" >> "$tmp"
    fi
    cat "$tmp" > "$DEMO_FEATURES"; rm -f "$tmp"
    echo "scraper code: $([ "$lbl" = clear ] && echo "the demo's own release" || echo "$d") (restart the worker: stop, start)" ;;
  *) echo "usage: $0 start|stop|status|health|run <vinworker args>|code <label>|clear"; exit 2 ;;
esac

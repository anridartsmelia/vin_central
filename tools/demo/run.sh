#!/usr/bin/env bash
# tools/demo/run.sh <component> - the launcher of ONE demo program; the demo supervisord runs it (tools/demo/programs.conf). HOST ONLY.
#
#   components: nest | models | estimate | batch | tailer | memguard
#
# It builds a WHITELISTED environment for the program and then exec's it (so supervisord signals the program itself):
#   every program  VIN_DEMO=1, VIN_PLATFORM_ROLE (api, estimate, batch, tailer, supervisor), no VIN_STAGE, the frozen release ~/platform/demo/current,
#                  the demo database vin_central_demo on 127.0.0.1:5434 (refused otherwise), data root ~/platform/data, VIN_ORACLE_URL on a closed port
#   nest           node api/demo-main.js; HOST/PORT/TRUST_PROXY/COOKIE_SECURE/TLS from ~/platform/demo/net.env (go-live.sh writes it; default 127.0.0.1:8080),
#                  secrets parsed from ~/platform/env/demo-api.env, web app from the release, chat app at /chat/ when the release has one,
#                  the chat's engine key from ~/platform/env/demo-assistant.env, gateway table ~/platform/demo/run/gateway.routes.json
#                  (generated here: every rule to the demo models app 127.0.0.1:8189, no other upstream), scheduler OFF, migrations OFF
#   models         uvicorn platform_models.server.app:app on 127.0.0.1:8189 only
#   estimate/batch/tailer  the workers (python -m platform_models.worker.runner estimate|batch, platform_models.worker.tailer)
# Secrets reach a program only through its environment: never a command line, never printed. Heavy starts are gated on free memory and on the
# host watchdog's role allow-list (as tools/stage/can-start.sh does); a refused start exits 1 and supervisord retries later.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=demo-run
STAGE_ECHO=1
. "$HERE/lib.sh"
C=${1:-}
REL=$(readlink -f "$DEMO_CURRENT" 2>/dev/null) || REL=""
[ -n "$REL" ] && [ -d "$REL/api" ] || die "no active demo release at $DEMO_CURRENT (tools/demo/freeze.sh <label> --activate)"
LAB=$(readlink -f "$REL/lab")
PY=$VENV_MODELS/bin/python
MIN_MB=${DEMO_MIN_START_MB:-8192}

gate() { # heavy start gate: memory and the watchdog allow-list
  local avail wdpid
  avail=$(mem_avail_mb)
  [ "${avail:-0}" -ge "$MIN_MB" ] || die "refused: ${avail} MB available < ${MIN_MB} MB"
  [ -e "$DEMO_RUN/demo.down" ] && die "refused: the demo was taken down on purpose ($DEMO_RUN/demo.down; tools/demo/up.sh removes it)"
  grep -q 'role allow-list on' "$HOME/watchdog.sh" 2>/dev/null || die "refused: the host watchdog has no role allow-list"
  wdpid=$(cat "$HOME/logs/watchdog.pid" 2>/dev/null)
  [ -n "$wdpid" ] && pid_alive "$wdpid" || die "refused: no watchdog process is running"
}

clean_env() { # drop everything but the basics from this shell's environment
  local v
  for v in $(compgen -e); do case $v in PATH|HOME|LANG|LC_ALL|USER|TMPDIR) ;; *) unset "$v" 2>/dev/null;; esac; done
  export LANG=C LC_ALL=C VIN_DEMO=1
}

py_common() { # ROLE DSNKEY ENVFILE
  local role=$1 key=$2 f=$3 dsn
  [ -x "$PY" ] || die "no python at $PY"
  [ -d "$LAB/demandlab" ] || die "no staged library at $LAB"
  dsn=$(envget "$f" "$key") || die "cannot read $key"
  dsn_check "$dsn" "$DEMO_DB" || die "$key in $f does not target 127.0.0.1:5434/$DEMO_DB; refusing to start"
  clean_env
  export PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$LAB:$REL/models" DEMAND_LAB_HOME="$LAB" VIRTUAL_ENV="$VENV_MODELS"
  export VIN_PLATFORM_ROLE="$role" VINPRICE_WARM=0 VIN_ORACLE_URL=http://127.0.0.1:9 FIT_VERSION="${DEMO_FIT_VERSION:-demo-1}"
  export VIN_CENTRAL_HOME="$DEMO_RUN/no-vin-central" VINCENTRAL_ENV="$DEMO_RUN/no-vin-central/absent.env" DATA_ROOT="$PLATFORM/data"
  export PRICE_ENGINE_PACKAGE="$HOME/price-engine-package" WORKER_NAME="demo-$C" "$key=$dsn"
  mkdir -p "$DEMO_RUN/no-vin-central"
  cd "$REL/models" || die "cannot cd to $REL/models"
}

routes() { # the demo's own gateway table: every rule to the demo models app, no other upstream
  local base=$REL/routes.base.json
  [ -f "$base" ] || base=$REL/api/dist/gateway/gateway.routes.json
  [ -f "$base" ] || die "no gateway table in the release"
  mkdir -p "$DEMO_RUN"
  jq --arg url "http://127.0.0.1:$DEMO_PY_PORT" '
      .upstreams = {models: (.upstreams.models + {url: $url})}
    | .rules = [.rules[] | .to = "models"]' "$base" > "$DEMO_ROUTES.tmp" || die "could not write the demo gateway table"
  chmod 644 "$DEMO_ROUTES.tmp"; mv -f "$DEMO_ROUTES.tmp" "$DEMO_ROUTES"
  # no live port may appear in the demo table
  local p
  for p in $LIVE_PORTS; do grep -q "127.0.0.1:$p\"" "$DEMO_ROUTES" && die "the demo gateway table names live port $p"; done
  return 0
}

load_env_file() { # parse KEY=VALUE lines into the environment (never printed)
  local f=$1 line k v mode
  mode=$(stat -c %a "$f"); [ "$mode" = 600 ] || die "$f must be mode 600 (is $mode)"
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in ''|\#*) continue;; esac
    k=${line%%=*}; v=${line#*=}
    [[ "$k" =~ ^[A-Z][A-Z0-9_]*$ ]] || continue
    export "$k=$v"
  done < "$f"
}

case "$C" in
  nest)
    [ -f "$REL/api/demo-main.js" ] && [ -f "$REL/api/dist/main.js" ] || die "the release has no built API"
    [ -f "$REL/web/index.html" ] || die "the release has no web app"
    port=$(demo_port); bind=$(demo_bind)
    is_live_port "$port" && die "DEMO_PORT $port is a live port"
    case " $STAGE_APP_PORTS $STAGE_BOOT_PORTS $DEMO_APP_PORTS 22 " in *" $port "*) die "DEMO_PORT $port is reserved";; esac
    case "$bind" in
      127.0.0.1) :;;
      0.0.0.0|::) [ "$(net_get DEMO_ALL_INTERFACES 0)" = 1 ] || die "DEMO_BIND $bind needs DEMO_ALL_INTERFACES=1 (go-live.sh --all-interfaces)";;
      *) ip -o addr show 2>/dev/null | awk '{split($4,a,"/"); print a[1]}' | grep -qx "$bind" || die "DEMO_BIND $bind is not an address of this host";;
    esac
    routes
    trust=$(net_get TRUST_PROXY ""); csec=$(net_get COOKIE_SECURE false); cert=$(net_get TLS_CERT_FILE ""); key=$(net_get TLS_KEY_FILE ""); origins=$(net_get EXTRA_ORIGINS "")
    clean_env
    load_env_file "$ENV_API"
    dsn_check "${DATABASE_URL:-}" "$DEMO_DB" || die "DATABASE_URL in demo-api.env does not target 127.0.0.1:5434/$DEMO_DB; refusing to start"
    [ -n "${JWT_SECRET:-}" ] || die "JWT_SECRET is empty in demo-api.env"
    export VIN_PLATFORM_ROLE=api HOST="$bind" PORT="$port"
    export COOKIE_NAME=${COOKIE_NAME:-vc_session_demo} COOKIE_SECURE="$csec" JWT_ISSUER=${JWT_ISSUER:-vin-central-demo}
    o="http://localhost:$port,http://127.0.0.1:$port"
    [ "$bind" != 127.0.0.1 ] && o="$o,http://$bind:$port,https://$bind:$port"
    [ -n "$origins" ] && o="$o,$origins"
    export FRONTEND_ORIGIN="$o"
    [ -n "$trust" ] && export TRUST_PROXY="$trust"
    if [ -n "$cert" ] || [ -n "$key" ]; then export TLS_CERT_FILE="$cert" TLS_KEY_FILE="$key"; fi
    [ "$(net_get DEMO_ALL_INTERFACES 0)" = 1 ] && export DEMO_ALLOW_ALL_INTERFACES=1
    export SCHEDULER_ENABLED=false DB_MIGRATE=false DB_SYNC=false MODELS_URL="http://127.0.0.1:$DEMO_PY_PORT" GATEWAY_ROUTES_FILE="$DEMO_ROUTES"
    # No /metrics on the demo (nothing scrapes it; on a network bind it would publish the route inventory).
    # The legacy shared worker token stays off: the demo runs no scraper or worker that uses it.
    # DEMO_PAID_OFF: the backend refuses scraping and worker-queue work (503 provider_not_configured) on this instance, and lets a paid
    # route through only when its key is set. scrapers.sh on (features.env SCRAPERS=on) lifts it, as on stage; the scrape buttons
    # then queue jobs, which only a running scrape worker (ahb-worker.sh) takes.
    paid_off=true; [ "$(feat_get SCRAPERS off)" = on ] && paid_off=false
    export METRICS_ENABLED=false DEMO_PAID_OFF=$paid_off
    export LOG_FORMAT=json WORKER_TOKEN_LEGACY=false CARFAX_STORAGE_DIR="$DEMO/storage/carfax" SERVE_WEB_DIR="$REL/web" NODE_ENV=production
    # The chat app (apps/assistant-web) at /chat/, same origin, login and CSRF as the web app (older frozen releases have none)
    [ -f "$REL/chat/index.html" ] && export SERVE_CHAT_DIR="$REL/chat"
    # the chat's engine key: only the ANTHROPIC_API_KEY line of its OWN file (as tools/stage/api.sh does), passed as ASSISTANT_ANTHROPIC_API_KEY so it
    # never switches on the paid AI assessment. No file or an empty value: the chat answers "not configured". Never printed.
    unset ASSISTANT_ANTHROPIC_API_KEY
    if [ -f "$ENV_ASSISTANT" ]; then
      amode=$(stat -c %a "$ENV_ASSISTANT"); [ "$amode" = 600 ] || die "$ENV_ASSISTANT must be mode 600 (is $amode)"
      akey=$(sed -n 's/^ANTHROPIC_API_KEY=//p' "$ENV_ASSISTANT" | head -1 | tr -d '\r')
      akey=${akey#\"}; akey=${akey%\"}; akey=${akey#\'}; akey=${akey%\'}
      [ -n "$akey" ] && export ASSISTANT_ANTHROPIC_API_KEY="$akey"
      akey=""
    fi
    # the chat's spend caps: those agreed for the shared stage door 3103, unless demo-api.env sets its own
    export ASSISTANT_USER_DAILY_CAP_USD=${ASSISTANT_USER_DAILY_CAP_USD:-5} ASSISTANT_DAILY_CAP_USD=${ASSISTANT_DAILY_CAP_USD:-20}
    # the chat's tools call this API as the signed-in user over http on loopback. On a network bind or with our own TLS nothing answers there,
    # so demo-main.js also listens on 127.0.0.1:DEMO_SELF_PORT (http, loopback only) and the tools use that.
    if [ "$bind" != 127.0.0.1 ] || [ -n "$cert" ]; then export DEMO_SELF_PORT ASSISTANT_SELF_URL="http://127.0.0.1:$DEMO_SELF_PORT"; fi
    mkdir -p "$CARFAX_STORAGE_DIR"
    cd "$REL/api" || die "cannot cd to $REL/api"
    exec node demo-main.js
    ;;
  models)
    gate
    port_bound "$DEMO_PY_PORT" && die "port $DEMO_PY_PORT is already bound"
    keys=$(envget "$ENV_MODELS" PYTHON_TRUSTED_KEYS) || die "cannot read PYTHON_TRUSTED_KEYS"
    [ -n "$keys" ] || die "PYTHON_TRUSTED_KEYS is empty"
    py_common api DATABASE_URL_MODELS "$ENV_MODELS"
    export HOST=127.0.0.1 PORT="$DEMO_PY_PORT" PYTHON_TRUSTED_KEYS="$keys" LOG_LEVEL=INFO
    keys=""
    exec nice -n 5 taskset -c 0-7 "$PY" -m uvicorn platform_models.server.app:app --host 127.0.0.1 --port "$DEMO_PY_PORT" --workers 1 --log-level warning
    ;;
  estimate)
    gate
    py_common estimate DATABASE_URL_MODELS "$ENV_MODELS"
    exec nice -n 5 taskset -c 0-7 "$PY" -m platform_models.worker.runner estimate
    ;;
  batch)
    gate
    py_common batch DATABASE_URL_BATCH "$ENV_BATCH"
    exec nice -n 10 taskset -c 8-39 "$PY" -m platform_models.worker.runner batch
    ;;
  tailer)
    gate
    py_common tailer DATABASE_URL_BATCH "$ENV_BATCH"
    exec nice -n 10 taskset -c 0-7 "$PY" -m platform_models.worker.tailer
    ;;
  memguard)
    clean_env
    export VIN_PLATFORM_ROLE=supervisor
    exec bash "$HERE/memguard.sh"
    ;;
  *) die "usage: run.sh nest|models|estimate|batch|tailer|memguard";;
esac

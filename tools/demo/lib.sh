# tools/demo/lib.sh - sourced by the DEMO tools (frozen demo instance). RUNS ON THE GPU HOST ONLY.
# Builds on tools/stage/lib.sh (env-file parser, port guard, live-path checks); adds the demo's own names.
# No credential is printed or logged. Env files are PARSED (envget), never sourced.
#
# The demo instance:
#   Nest (API + web + gateway)  127.0.0.1:${DEMO_PORT:-8080}  (go-live.sh rebinds ONLY this one to a chosen interface)
#   Python models app           127.0.0.1:8189 (never beyond loopback)
#   estimate worker, batch worker, tailer
#   database vin_central_demo on the STAGE cluster 127.0.0.1:5434 (never the live cluster 5432)
#   data root ~/platform/data (shared with stage: the staged library pins it), frozen release ~/platform/demo/current
# Every demo process carries VIN_DEMO=1 and VIN_PLATFORM_ROLE (api, estimate, batch, tailer, supervisor) and NOT VIN_STAGE=1:
# the stage memory guard therefore never touches the demo, and the demo memory guard (tools/demo/memguard.sh) stops stage
# processes first and demo processes only when no stage process is left.
DEMO_TOOLS_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
STAGE_LOG=${STAGE_LOG:-$HOME/platform/logs/demo.log}
# the stage helpers live next to us on the host (~/platform/tools/stage) and in the repository (tools/stage)
# shellcheck disable=SC1091
. "$DEMO_TOOLS_DIR/../stage/lib.sh"

DEMO=$PLATFORM/demo
DEMO_RUN=$DEMO/run
DEMO_LOGS=$PLATFORM/logs/demo
DEMO_RELEASES=$DEMO/releases
DEMO_CURRENT=$DEMO/current
DEMO_DB=vin_central_demo
DEMO_DB_NEXT=vin_central_demo_next
DEMO_PY_PORT=8189
# A second, loopback-only http listener of the demo Nest for the chat assistant's own calls (ASSISTANT_SELF_URL), used only
# when the main listener is on a network address or serves HTTPS (run.sh nest, demo-main.js)
DEMO_SELF_PORT=8188
DEMO_PORT_DEFAULT=8080
DEMO_NET=$DEMO/net.env              # bind address, port, proxy, cookie and TLS settings of the demo Nest (no secret; go-live.sh writes it)
DEMO_FEATURES=$DEMO/features.env    # optional features of the demo Nest, today SCRAPERS=on|off (no secret; scrapers.sh writes it)
DEMO_ROUTES=$DEMO_RUN/gateway.routes.json
DEMO_SUPCONF=$DEMO/supervisor/supervisord.conf
DEMO_SUPSOCK=$DEMO_RUN/supervisor.sock
DEMO_SUPPID=$DEMO_RUN/supervisord.pid
SUPCTL_BIN=$PLATFORM/venv-tools/bin/supervisorctl
SUPD_BIN=$PLATFORM/venv-tools/bin/supervisord
VENV_MODELS=$PLATFORM/venv-models
# demo env files (mode 600; tools/demo/gen-env.sh creates them)
ENV_API=$ENVDIR/demo-api.env
ENV_MODELS=$ENVDIR/demo-models.env
ENV_BATCH=$ENVDIR/demo-batch.env
ENV_TOKENS=$ENVDIR/demo-service-tokens.env
# the chat assistant's engine key (optional, mode 600; only its ANTHROPIC_API_KEY line is read; the owner puts it there)
ENV_ASSISTANT=$ENVDIR/demo-assistant.env
# demo application ports (never a live port, never a stage port)
DEMO_APP_PORTS="$DEMO_PY_PORT $DEMO_SELF_PORT"

dlog() { log "$@"; }

# envset FILE: the KEY names of a mode-600 env file (never values)
env_keys() { sed -n 's/^\([A-Z][A-Z0-9_]*\)=.*/\1/p' "$1" | tr '\n' ' '; }

# dsn_check DSN DBNAME -> 0 when the DSN targets 127.0.0.1:5434/DBNAME (the stage cluster, the demo database); never prints the DSN
dsn_check() {
  case "$1" in
    *@127.0.0.1:5434/"$2"|*@127.0.0.1:5434/"$2"\?*|*@localhost:5434/"$2"|*@localhost:5434/"$2"\?*) return 0;;
    *) return 1;;
  esac
}

# net_get KEY [default] -> a value of the (non-secret) network settings file
net_get() {
  local v=""
  [ -f "$DEMO_NET" ] && v=$(sed -n "s/^$1=//p" "$DEMO_NET" | tail -1)
  [ -n "$v" ] && printf '%s' "$v" || printf '%s' "${2:-}"
}

# feat_get KEY [default] -> a value of the (non-secret) feature settings file
feat_get() {
  local v=""
  [ -f "$DEMO_FEATURES" ] && v=$(sed -n "s/^$1=//p" "$DEMO_FEATURES" | tail -1)
  [ -n "$v" ] && printf '%s' "$v" || printf '%s' "${2:-}"
}

demo_port() { net_get DEMO_PORT "$DEMO_PORT_DEFAULT"; }
demo_bind() { net_get DEMO_BIND 127.0.0.1; }

supctl() { "$SUPCTL_BIN" -c "$DEMO_SUPCONF" "$@"; }
sup_running() { pidfile_alive "$DEMO_SUPPID" && [ -S "$DEMO_SUPSOCK" ]; }

# a pid that belongs to the demo (VIN_DEMO=1 in its environment)
is_demo_pid() { grep -qazx 'VIN_DEMO=1' "/proc/$1/environ" 2>/dev/null; }

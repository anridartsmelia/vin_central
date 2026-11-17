# tools/stage/lib.sh - sourced stage tools. RUNS ON THE GPU HOST ONLY.
# No credential is printed or logged. Env files are PARSED (envget), never sourced.
[ "$(uname -s)" = Linux ] || { echo "${SCRIPT:-stage}: refusing to run here: the stage tools run on the GPU host only (ssh to 10.36.0.14 first)" >&2; exit 2; }
set -u
set -o pipefail
export PATH="$HOME/envs/apps/bin:/usr/local/bin:/usr/bin:/bin"
export LC_ALL=C
USER=${USER:-$(id -un)}

PLATFORM=${PLATFORM:-$HOME/platform}
STAGE_TOOLS_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# ports.env is shipped next to this file
# shellcheck disable=SC1091
. "$STAGE_TOOLS_DIR/ports.env"

LIVE_TREES="$HOME/VIN-Intelligence-Platform-Docs $HOME/vin-demand-lab $HOME/vin-oracle"
LIVE_DATA_ROOT=${LIVE_DATA_ROOT:-$HOME/vin-demand-lab/backend/data}
LIVE_PGDATA=$HOME/pgdata
MARKER=${PHASE0_MARKER:-$PLATFORM/.phase0-marker}

STAGE_DATA=${STAGE_DATA:-$PLATFORM/data}
PG_DIR=${PG_DIR:-$PLATFORM/pg-stage}
PG_SOCK=${PG_SOCK:-$PLATFORM/run/pg-stage-sock}
PG_PORT=$STAGE_PG_PORT
STAGE_DB=vin_central_stage
RUN=$PLATFORM/run
LOGS=$PLATFORM/logs
ENVDIR=$PLATFORM/env
STAGE_LOG=${STAGE_LOG:-$LOGS/stage.log}
BACKUPS=${BACKUPS:-$HOME/backups}

log() {
  local line
  line="$(date -u +%FT%TZ) ${SCRIPT:-stage} $*"
  [ -d "$LOGS" ] && printf '%s\n' "$line" >> "$STAGE_LOG"
  if [ -t 1 ] || [ "${STAGE_ECHO:-1}" = 1 ]; then printf '%s\n' "$line"; fi
  return 0
}
die() { log "FAIL $*"; echo "${SCRIPT:-stage}: $*" >&2; exit 1; }
need_cmds() { local c; for c in "$@"; do command -v "$c" >/dev/null 2>&1 || die "missing command: $c"; done; }

# ---- secrets: parse, never source, never print -------------------------------------------------------------------
# envget FILE KEY -> the value on stdout (callers keep it in a variable; never pass it as an argument or echo it).
envget() {
  local f=$1 k=$2 mode
  [ -r "$f" ] || { echo "${SCRIPT:-stage}: cannot read env file $f" >&2; return 1; }
  mode=$(stat -c %a "$f")
  [ "$mode" = 600 ] || { echo "${SCRIPT:-stage}: $f must be mode 600 (is $mode)" >&2; return 1; }
  sed -n "s/^${k}=//p" "$f" | head -1
}
# hex_only VALUE -> succeeds when the value is a non-empty hex string (the P0.0 passwords are hex, so no quoting issue)
hex_only() { [[ -n "$1" && "$1" =~ ^[0-9a-f]+$ ]]; }

# ---- ports ------------------------------------------------------------------------------------------------------
is_live_port() { local p; for p in $LIVE_PORTS; do [ "$p" = "$1" ] && return 0; done; return 1; }
# the pid(s) listening on a TCP port, or nothing
port_pids() { ss -Hltnp 2>/dev/null | awk -v p=":$1" '$4 ~ p"$" {print}' | grep -o 'pid=[0-9]*' | cut -d= -f2 | sort -u; }
port_bound() { ss -Hltn 2>/dev/null | awk '{print $4}' | grep -Eq "[:.]$1\$"; }
# port_guard PORT [PIDFILE]: refuse to bind a live port unless CUTOVER=1; never bind a port that is already bound by someone else
# (a PIDFILE whose pid owns the port means "already ours": returns 0).
port_guard() {
  local port=$1 pf=${2:-} pid
  if is_live_port "$port" && [ "${CUTOVER:-0}" != 1 ]; then
    echo "${SCRIPT:-stage}: REFUSED: port $port is a LIVE demo port (frozen; set CUTOVER=1 only at the cutover)" >&2
    return 3
  fi
  if port_bound "$port"; then
    if [ -n "$pf" ] && [ -f "$pf" ] && port_pids "$port" | grep -qx "$(cat "$pf" 2>/dev/null)"; then return 0; fi
    echo "${SCRIPT:-stage}: REFUSED: port $port is already bound (by pid $(port_pids "$port" | tr '\n' ' '))" >&2
    return 4
  fi
  return 0
}

# ---- paths ------------------------------------------------------------------------------------------------------
# path_in_live PATH -> 0 when PATH resolves into a live tree or the live cluster directory
path_in_live() {
  local real t rt
  real=$(realpath -m -- "$1")
  for t in $LIVE_TREES $LIVE_PGDATA; do
    rt=$(realpath -m -- "$t")
    case "$real/" in "$rt"/*) return 0;; esac
  done
  return 1
}
# assert_stage_data PATH: the data root a stage process may use must resolve under ~/platform/data and never into a live tree.
assert_stage_data() {
  local real stage
  real=$(realpath -- "$1" 2>/dev/null) || { echo "assert_stage_data: $1 does not resolve" >&2; return 1; }
  stage=$(realpath -m -- "$STAGE_DATA")
  case "$real/" in "$stage"/*) :;; *) echo "assert_stage_data: $1 resolves to $real, outside $stage" >&2; return 1;; esac
  if path_in_live "$real"; then echo "assert_stage_data: $real is inside a live tree" >&2; return 1; fi
  return 0
}

pid_alive() { # alive and not a zombie
  local s
  s=$(sed 's/^.*) //' "/proc/$1/stat" 2>/dev/null | cut -c1) || return 1
  [ -n "$s" ] && [ "$s" != Z ]
}
pidfile_alive() { [ -f "$1" ] && pid_alive "$(cat "$1" 2>/dev/null)"; }
mem_avail_mb() { awk '/^MemAvailable:/{print int($2/1024)}' "${MEMGUARD_MEMINFO:-/proc/meminfo}"; }

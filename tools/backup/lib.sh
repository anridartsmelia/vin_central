# tools/backup/lib.sh - sourced backup tools. Runs on the GPU host only.
# No credential is read, printed or stored here: the live cluster trusts local socket connections (pg_hba), so no password
# is needed, and no .env file is ever sourced.
[ "$(uname -s)" = Linux ] || { echo "${SCRIPT:-backup}: refusing to run here: backups run on the GPU host only (ssh to 10.36.0.14 first)" >&2; exit 2; }
set -u
set -o pipefail
umask 077
export PATH="$HOME/envs/apps/bin:/usr/local/bin:/usr/bin:/bin"
export LC_ALL=C PGCONNECT_TIMEOUT=10

BACKUP_ROOT=${BACKUP_ROOT:-$HOME/backups}
# D3: the second copy is a second directory on this host (no copy leaves the host; dealer PII stays here).
BACKUP_COPY2=${BACKUP_COPY2:-$HOME/backups-copy2}
LOG="$BACKUP_ROOT/backup.log"
LIVE_PGHOST=${LIVE_PGHOST:-/tmp}
LIVE_PGPORT=${LIVE_PGPORT:-5432}
LIVE_DB=${LIVE_DB:-vin_central}
DUMP_USER=${DUMP_USER:-vin}            # pg_dump runs as the application role (non-superuser)
GLOBALS_USER=${GLOBALS_USER:-postgres} # pg_dumpall --globals-only needs a superuser to read the password hashes
MIN_FREE_GB=${MIN_FREE_GB:-20}
LIVE_TREES="$HOME/vin-demand-lab $HOME/vin-oracle $HOME/VIN-Intelligence-Platform-Docs"
STAMP_RE='^[0-9]{8}T[0-9]{6}Z$'

log() {
  local line
  line="$(date -u +%FT%TZ) ${SCRIPT:-backup} $*"
  [ -d "$BACKUP_ROOT" ] && printf '%s\n' "$line" >> "$LOG"
  if [ -t 1 ] || [ "${BACKUP_ECHO:-0}" = 1 ]; then printf '%s\n' "$line"; fi
  return 0
}
die() { log "FAIL $*"; echo "${SCRIPT:-backup}: $*" >&2; exit 1; }

need_cmds() { local c; for c in "$@"; do command -v "$c" >/dev/null 2>&1 || die "missing command: $c"; done; }

# Backups must never be written inside a live tree.
live_guard() {
  local real t rt
  real=$(realpath -m "$1")
  for t in $LIVE_TREES; do
    rt=$(realpath -m "$t")
    case "$real/" in "$rt"/*) die "refusing: $1 is inside the live tree $t";; esac
  done
}

# Create a backup root (0700, marker file so prune.sh only ever acts on a directory this tool made).
init_root() {
  live_guard "$1"
  mkdir -p -m 700 "$1" "$1/.locks"
  chmod 700 "$1" "$1/.locks"
  [ -e "$1/.vin-backup-root" ] || : > "$1/.vin-backup-root"
}

disk_guard() {
  local avail
  avail=$(df -Pk "$1" | awk 'NR==2{print int($4/1048576)}')
  [ "${avail:-0}" -ge "$MIN_FREE_GB" ] || die "only ${avail:-0} GB free under $1 (need $MIN_FREE_GB)"
}

# Newest complete pg set stamp in a directory (a set is complete when its .sha256 exists; it is written last).
latest_pg_stamp() { ls -1 "$1" 2>/dev/null | sed -n 's/^vin_central-\([0-9]\{8\}T[0-9]\{6\}Z\)\.sha256$/\1/p' | sort | tail -1; }

human() { numfmt --to=iec --suffix=B "$1" 2>/dev/null || echo "$1 B"; }

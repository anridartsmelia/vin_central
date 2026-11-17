#!/usr/bin/env bash
# tools/pg-rehearsal/lib.sh - helpers shared hardening rehearsal. RUNS ON THE GPU HOST ONLY. Sourced, never run.
#
# What the rehearsal may touch (rules 2, 3 and 6):
#   - the SCRATCH cluster in ~/scratch/pg-rehearsal on 127.0.0.1:5433 (this tool creates and removes only that directory);
#   - ~/platform/logs/pg-rehearsal/ (reports);
#   - READ-ONLY: the newest verified dump set in ~/backups/pg/daily, ~/vin-oracle (Oracle source is COPIED out of it),
#     ~/vin-demand-lab/backend/.venv (its python is executed, with PYTHONDONTWRITEBYTECODE), ~/platform/scratch/api-build/dist
#     (the Phase-0 Nest build is executed with its own cwd).
# It never connects to port 5432 or 5434, never reads the live cluster directory or its pg_hba, never writes into a live tree.
# Secrets: rehearsal passwords are generated here (openssl rand), live in mode-600 files under the scratch root, travel only in
# the environment of a child process or on a pipe, and are never printed or put on a command line.
HERE_REH=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=${SCRIPT:-pg-rehearsal}
# shellcheck disable=SC1091
. "$HERE_REH/../stage/lib.sh"      # Linux-only guard, PATH (postgres 16 and node 22 under ~/envs/apps/bin), envget, hex_only, ports
umask 077

REH_STAMP=${REH_STAMP:-$(date -u +%Y%m%dT%H%M%SZ)}
REH_PORT=$SCRATCH_PG_PORT
REH_PARENT=$HOME/scratch
REH_ROOT=$REH_PARENT/pg-rehearsal
REH_LOGDIR=$PLATFORM/logs/pg-rehearsal
REPORT=${REPORT:-$REH_LOGDIR/$REH_STAMP.report.txt}
REH_NEST_PORT=${REH_NEST_PORT:-3301}        # rehearsal-only, loopback, torn down at the end (not a stage port, not a live port)
BACKUP_SRC=$HOME/backups/pg/daily           # read-only: the dump set to restore
ORACLE_SRC=$HOME/vin-oracle/backend/vinoracle
ORACLE_PY=$HOME/vin-demand-lab/backend/.venv/bin/python3
NEST_DIST=$PLATFORM/scratch/api-build/dist
BACKUP_TOOLS=${BACKUP_TOOLS:-$PLATFORM/tools/backup}

# ---- output -----------------------------------------------------------------------------------------------------
mkdir -p -m 700 "$REH_LOGDIR"
say() { printf '%s\n' "$*" | tee -a "$REPORT"; }
log() { printf '%s %s %s\n' "$(date -u +%FT%TZ)" "$SCRIPT" "$*" >> "$REH_LOGDIR/pg-rehearsal.log"; }
die() { log "FAIL $*"; printf '%s: %s\n' "$SCRIPT" "$*" | tee -a "$REPORT" >&2; exit 1; }
need() { local c; for c in "$@"; do command -v "$c" >/dev/null 2>&1 || die "missing command: $c"; done; }

# ---- guards -----------------------------------------------------------------------------------------------------
guard_root() {
  [ "$REH_PORT" = 5433 ] || die "the rehearsal cluster port must be 5433 (is $REH_PORT)"
  [ "$(realpath -m -- "$REH_ROOT")" = "$(realpath -m -- "$HOME/scratch")/pg-rehearsal" ] || die "unsafe rehearsal root $REH_ROOT"
  [ ! -L "$REH_ROOT" ] || die "$REH_ROOT is a symlink"
  path_in_live "$REH_ROOT" && die "refusing: $REH_ROOT is inside a live tree"
  return 0
}
# the only place a recursive delete is ever issued
destroy_root() {
  guard_root
  [ -d "$REH_ROOT" ] || return 0
  [ -e "$REH_ROOT/.pg-rehearsal-root" ] || die "refusing to remove $REH_ROOT: it has no marker file (not made by this tool)"
  rm -rf -- "$REH_ROOT"
}

# ---- connection state (set by the orchestrator as the rehearsal moves through its stages) ------------------------------
SOCK=/tmp          # the unix socket directory the cluster currently uses
SU_PW=""           # the superuser password in force ("" while auth is trust)
GEN=1              # which password generation is in force (1 = before rotation, 2 = after)

pwfile() { printf '%s/env/pw.gen%s.env' "$REH_ROOT" "${1:-$GEN}"; }
pwget() { envget "$(pwfile "${2:-}")" "$1"; }   # KEY [GEN] -> value on stdout (callers keep it in a variable)

# psql as the rehearsal superuser over the CURRENT socket; the password reaches the child through its environment only
NOPASS=/nonexistent/pgpass   # a pgpass path that does not exist: libpq ignores it silently (/dev/null makes it warn)
rsu() { PGPASSFILE=$NOPASS PGPASSWORD=$SU_PW psql -X -q -At -v ON_ERROR_STOP=1 -w -h "$SOCK" -p "$REH_PORT" -U postgres "$@"; }
# as another role over the current socket or TCP (no password unless PW is given in the caller's environment)
rpsql_as() { # user host db args...
  local u=$1 h=$2 d=$3; shift 3
  PGPASSFILE=${PGPASSFILE:-$NOPASS} PGCONNECT_TIMEOUT=5 psql -X -q -At -w -h "$h" -p "$REH_PORT" -U "$u" -d "$d" "$@"
}

# a short, secret-free label for a client error (never the raw text, which could echo a DSN)
redact() { sed -E 's/password=[^ ]+/password=***/g; s#(postgres(ql)?://[^:/@ ]+:)[^@ ]+@#\1***@#g'; }
errclass() {
  local t
  t=$(tr '\n' ' ')
  case "$t" in
    *"password authentication failed"*) echo "auth: password authentication failed";;
    *"no password supplied"*|*"fe_sendauth"*) echo "auth: no password supplied";;
    *"no pg_hba.conf entry"*) echo "auth: no pg_hba entry";;
    *"No such file or directory"*) echo "connect: socket not found";;
    *"Connection refused"*|*"connection refused"*) echo "connect: refused";;
    *"permission denied"*|*"InsufficientPrivilege"*) echo "permission denied";;
    *) printf 'other: %s\n' "$(printf '%s' "$t" | redact | cut -c1-110)";;
  esac
}

# ---- password files ---------------------------------------------------------------------------------------------------
PW_KEYS="REH_PG_SUPERUSER_PASSWORD REH_PG_VIN_OWNER_PASSWORD REH_PG_VIN_CORE_PASSWORD REH_PG_VIN_MODELS_PASSWORD REH_PG_VIN_BATCH_PASSWORD REH_PG_VIN_BACKUP_PASSWORD"
gen_pw_file() { # file: one fresh hex value per key (openssl rand, straight into the file)
  local f=$1 k
  : > "$f"; chmod 600 "$f"
  for k in $PW_KEYS; do printf '%s=%s\n' "$k" "$(openssl rand -hex 16)" >> "$f"; done
}
# set_role_pw ROLE KEY [GEN]: ALTER ROLE over a pipe with every server-log path that could copy the statement switched off first
set_role_pw() {
  local role=$1 key=$2 g=${3:-$GEN} pw
  pw=$(pwget "$key" "$g") || return 1
  hex_only "$pw" || return 1
  printf "SET log_statement = 'none';\nSET log_min_error_statement = 'panic';\nSET log_min_duration_statement = -1;\nALTER ROLE %s WITH PASSWORD '%s';\n" "$role" "$pw" \
    | rsu -d postgres -f - > /dev/null 2>&1
  local rc=$?
  pw=""
  return $rc
}
# write_env_file FILE KEY=VALUE... : builtin printf only, so no value reaches a command line
write_env_file() { local f=$1; shift; : > "$f"; chmod 600 "$f"; local kv; for kv in "$@"; do printf '%s\n' "$kv" >> "$f"; done; }

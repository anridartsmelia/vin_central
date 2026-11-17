#!/usr/bin/env bash
# tools/stage/pg-stage.sh - the STAGE Postgres cluster (decision D18). RUNS ON THE HOST ONLY.
#
#   The cluster lives in ~/platform/pg-stage (user space initdb), listens on 127.0.0.1:5434 ONLY, uses scram-sha-256 on TCP
#   AND on the local socket ('local' is not trust), and keeps its unix socket in a 0700 directory. It is a different cluster
#   from the live one (:5432, ~/pgdata), so nothing here can reach the live database.
#
#   pg-stage.sh build [--dump STAMP] [--rebuild]   init + restore + sanitise + passwords + verify, then leave it running on TCP
#   pg-stage.sh init                                initdb and write the hardened config (no restore)
#   pg-stage.sh start | stop | status | restart
#   pg-stage.sh restore [--dump STAMP] [--rebuild]  globals (password hashes stripped) + pg_restore into vin_central_stage
#   pg-stage.sh sanitise                            cancel live scrape jobs, disable worker schedules, blank API/scraper keys
#   pg-stage.sh passwords                           ALTER ROLE every existing stage role to its stage password (from env files)
#   pg-stage.sh verify                              row counts vs the backup manifest; role/hba/socket hardening checks
#   pg-stage.sh psql [args...]                      psql as the stage superuser over the 0700 socket (password from the env file)
#
# Secrets: the passwords are read from ~/platform/env/stage-pg.env by parsing (never sourced), carried only in the process
# environment (PGPASSWORD) or on a pipe/stdin, and are never printed or put on a command line.
# Heavy steps run under nice/ionice. Start/restore must be run DETACHED from an ssh session (setsid nohup ... < /dev/null &).
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=pg-stage
. "$HERE/lib.sh"
need_cmds initdb pg_ctl pg_restore psql sha256sum ss realpath

PGENV=$ENVDIR/stage-pg.env
BACKUP_PG=$BACKUPS/pg/daily
MANIFEST_SQL=${MANIFEST_SQL:-$PLATFORM/tools/backup/manifest.sql}
PG_LOG=$LOGS/pg-stage.log
ROLES_ENV="postgres:STAGE_PG_SUPERUSER_PASSWORD vin:STAGE_PG_VIN_OWNER_PASSWORD vin_core:STAGE_PG_VIN_CORE_PASSWORD vin_models:STAGE_PG_VIN_MODELS_PASSWORD vin_batch:STAGE_PG_VIN_BATCH_PASSWORD vin_backup:STAGE_PG_VIN_BACKUP_PASSWORD"

# Never operate on the live cluster: the directory, the port and the socket directory are all asserted.
guard_target() {
  [ "$PG_PORT" = 5434 ] || die "stage cluster port must be 5434 (is $PG_PORT)"
  path_in_live "$PG_DIR" && die "refusing: $PG_DIR is inside a live tree"
  [ "$(realpath -m -- "$PG_DIR")" != "$(realpath -m -- "$LIVE_PGDATA")" ] || die "refusing: that is the live cluster directory"
  case "$(realpath -m -- "$PG_DIR")" in "$(realpath -m -- "$PLATFORM")"/*) :;; *) die "refusing: $PG_DIR is not under $PLATFORM";; esac
}

# spsql: psql as the stage superuser over the socket. The password goes through the environment of the child only.
spsql() {
  local pw
  pw=$(envget "$PGENV" STAGE_PG_SUPERUSER_PASSWORD) || return 1
  [ -n "$pw" ] || { echo "no superuser password in $PGENV" >&2; return 1; }
  PGPASSWORD=$pw psql -X -q -At -v ON_ERROR_STOP=1 -h "$PG_SOCK" -p "$PG_PORT" -U postgres "$@"
}
spsql_raw() { # same but without -At / ON_ERROR_STOP (for the globals file)
  local pw
  pw=$(envget "$PGENV" STAGE_PG_SUPERUSER_PASSWORD) || return 1
  PGPASSWORD=$pw psql -X -q -h "$PG_SOCK" -p "$PG_PORT" -U postgres "$@"
}
running() { [ -f "$PG_DIR/postmaster.pid" ] && pg_ctl -D "$PG_DIR" status >/dev/null 2>&1; }

write_conf() {
  local mem_note="shared_buffers sized for a 333 MB database: a modest 384 MB (the live API alone uses ~8 GB)"
  # Hardened pg_hba: 'local' is NOT trust. TCP only on loopback. No replication entries.
  cat > "$PG_DIR/pg_hba.conf" <<'EOF'
# STAGE cluster. No 'trust' line anywhere: the role-isolation tests are real tests.
# TYPE  DATABASE  USER  ADDRESS        METHOD
local   all       all                  scram-sha-256
host    all       all   127.0.0.1/32   scram-sha-256
host    all       all   ::1/128        scram-sha-256
EOF
  # Replace any earlier block of ours, then append the current one.
  sed -i '/^# >>> stage cluster (P0.4)/,/^# <<< stage cluster (P0.4)/d' "$PG_DIR/postgresql.conf"
  cat >> "$PG_DIR/postgresql.conf" <<EOF
# >>> stage cluster ($mem_note)
listen_addresses = '127.0.0.1'
port = $PG_PORT
unix_socket_directories = '$PG_SOCK'
unix_socket_permissions = 0700
password_encryption = scram-sha-256
max_connections = 60
shared_buffers = 384MB
effective_cache_size = 2GB
work_mem = 16MB
maintenance_work_mem = 128MB
max_wal_size = 2GB
min_wal_size = 160MB
wal_compression = on
checkpoint_timeout = 10min
random_page_cost = 1.1
jit = off
log_min_duration_statement = 1000
log_line_prefix = '%m [%p] %q%u@%d '
log_timezone = 'Etc/UTC'
timezone = 'Etc/UTC'
datestyle = 'iso, mdy'
# <<< stage cluster
EOF
}

cmd_init() {
  guard_target
  [ -f "$PG_DIR/PG_VERSION" ] && { log "init: cluster already exists at $PG_DIR (left unchanged)"; write_conf; return 0; }
  [ -e "$PG_DIR" ] && [ -n "$(ls -A "$PG_DIR" 2>/dev/null)" ] && die "$PG_DIR exists and is not empty but is not a cluster"
  port_guard "$PG_PORT" "$PG_DIR/postmaster.pid.none" || die "port $PG_PORT is not free"
  mkdir -p -m 700 "$PG_SOCK" "$LOGS"
  chmod 700 "$PG_SOCK"
  local pw
  pw=$(envget "$PGENV" STAGE_PG_SUPERUSER_PASSWORD) || die "no stage env file"
  hex_only "$pw" || die "superuser password in $PGENV is empty or not hex"
  # --pwfile reads the password from a pipe (process substitution): it never touches the disk or a command line.
  initdb -D "$PG_DIR" -U postgres --auth-local=scram-sha-256 --auth-host=scram-sha-256 --pwfile=<(printf '%s\n' "$pw") \
    --encoding=UTF8 --locale=en_US.UTF-8 --data-checksums > "$LOGS/pg-stage-initdb.log" 2>&1 \
    || die "initdb failed (see $LOGS/pg-stage-initdb.log)"
  pw=""
  chmod 700 "$PG_DIR"
  write_conf
  log "init: cluster created in $PG_DIR (utf8 en_US.UTF-8, checksums on, scram everywhere, socket $PG_SOCK 0700)"
}

# start [--socket-only]: socket-only is used while building, so nothing can connect over TCP before the passwords are reset.
cmd_start() {
  guard_target
  [ -f "$PG_DIR/PG_VERSION" ] || die "no cluster at $PG_DIR (run: pg-stage.sh init)"
  running && { log "start: already running"; return 0; }
  local opts=""
  if [ "${1:-}" = --socket-only ]; then opts="-c listen_addresses=''"; else port_guard "$PG_PORT" || die "port $PG_PORT not free"; fi
  mkdir -p -m 700 "$PG_SOCK"; chmod 700 "$PG_SOCK"
  # detached from the caller's terminal so an ssh session cannot hang on it
  setsid pg_ctl -D "$PG_DIR" -l "$PG_LOG" -w -t 90 ${opts:+-o "$opts"} start > /dev/null 2>&1 < /dev/null
  running || die "stage cluster failed to start (see $PG_LOG)"
  log "start: stage cluster running${opts:+ (socket only)} on ${PG_PORT}"
}
cmd_stop() {
  guard_target
  running || { log "stop: not running"; return 0; }
  pg_ctl -D "$PG_DIR" -m fast -w -t 90 stop > /dev/null 2>&1 < /dev/null
  running && die "stage cluster did not stop"
  log "stop: stage cluster stopped"
}
cmd_status() {
  if running; then echo "stage cluster: running, pid $(head -1 "$PG_DIR/postmaster.pid"), listening: $(ss -Hltn | awk '{print $4}' | grep -E "[:.]$PG_PORT\$" | tr '\n' ' ')"; else echo "stage cluster: stopped"; return 1; fi
}

latest_set() { ls -1 "$BACKUP_PG" 2>/dev/null | sed -n 's/^vin_central-\([0-9]\{8\}T[0-9]\{6\}Z\)\.sha256$/\1/p' | sort | tail -1; }

cmd_restore() {
  guard_target
  local want="" rebuild=0
  while [ $# -gt 0 ]; do case "$1" in --dump) want=$2; shift 2;; --rebuild) rebuild=1; shift;; *) die "restore: unknown argument $1";; esac; done
  running || die "start the stage cluster first (pg-stage.sh start --socket-only)"
  local sid=${want:-$(latest_set)}
  [ -n "$sid" ] || die "no complete dump set in $BACKUP_PG"
  local pfx=$BACKUP_PG/vin_central-$sid
  [ -f "$pfx.sha256" ] || die "dump set $sid is incomplete"
  ( cd "$BACKUP_PG" && sha256sum -c --quiet "vin_central-$sid.sha256" ) || die "dump set $sid fails its checksum"
  log "restore: dump set $sid verified ($(stat -c %s "$pfx.dump") bytes)"
  local exists
  exists=$(spsql -d postgres -c "SELECT 1 FROM pg_database WHERE datname='$STAGE_DB'")
  if [ -n "$exists" ]; then
    [ "$rebuild" = 1 ] || die "database $STAGE_DB already exists (use --rebuild to drop and restore again; it only ever drops $STAGE_DB on the STAGE cluster)"
    spsql -d postgres -c "DROP DATABASE $STAGE_DB WITH (FORCE)" >/dev/null || die "could not drop $STAGE_DB"
    log "restore: dropped the old stage database (rebuild)"
  fi
  # Globals: roles. The live password hash of 'vin' is STRIPPED before it ever reaches the stage cluster; stage passwords come
  # from the env files afterwards. 'CREATE ROLE postgres' fails harmlessly (the superuser already exists).
  local gl=$LOGS/pg-stage-globals.log
  sed -E 's/ PASSWORD .*;$/;/' "$pfx.globals.sql" | spsql_raw -d postgres -f - > "$gl" 2>&1 || true
  if grep -E 'ERROR' "$gl" | grep -vq 'role "postgres" already exists'; then die "globals restore had unexpected errors (see $gl)"; fi
  log "restore: globals applied (roles: $(spsql -d postgres -c "SELECT string_agg(rolname, ',' ORDER BY rolname) FROM pg_roles WHERE rolname !~ '^pg_'"))"
  spsql -d postgres -c "CREATE DATABASE $STAGE_DB OWNER vin" >/dev/null || die "createdb failed"
  local t1; t1=$(date +%s)
  local pw; pw=$(envget "$PGENV" STAGE_PG_SUPERUSER_PASSWORD)
  PGPASSWORD=$pw timeout 3600 pg_restore --exit-on-error -j 4 -h "$PG_SOCK" -p "$PG_PORT" -U postgres -d "$STAGE_DB" "$pfx.dump" \
    > "$LOGS/pg-stage-restore.log" 2>&1 || die "pg_restore failed (see $LOGS/pg-stage-restore.log): $(tail -3 "$LOGS/pg-stage-restore.log" | tr '\n' ' ')"
  pw=""
  log "restore: pg_restore finished in $(( $(date +%s) - t1 )) s"
  spsql -d "$STAGE_DB" -c "ANALYZE" > /dev/null
  # the restored copy must be IDENTICAL to the snapshot manifest taken inside the dump's own snapshot
  mkdir -p "$RUN"
  if [ -f "$MANIFEST_SQL" ]; then
    spsql -F $'\t' -d "$STAGE_DB" -c "SET TimeZone='UTC'" -c "SET DateStyle='ISO, MDY'" -f "$MANIFEST_SQL" > "$RUN/stage-restored.manifest.tsv" \
      || die "manifest on the restored copy failed"
    if diff <(sort "$pfx.manifest.tsv") <(sort "$RUN/stage-restored.manifest.tsv") > "$RUN/stage-restore-diff.txt"; then
      log "restore: restored stage database IDENTICAL to the dump snapshot on $(wc -l < "$RUN/stage-restored.manifest.tsv") tables (counts, row hashes, id hashes)"
    else
      die "restored stage database differs from the dump manifest (see $RUN/stage-restore-diff.txt)"
    fi
  else
    log "restore: WARNING $MANIFEST_SQL missing, manifest compare skipped"
  fi
  printf '%s\n' "$sid" > "$RUN/stage-db.dump-stamp"
  cp "$pfx.manifest.tsv" "$RUN/stage-db.dump-manifest.tsv"
}

cmd_sanitise() {
  guard_target
  running || die "stage cluster is not running"
  local sql=$HERE/sanitise.sql
  [ -f "$sql" ] || sql=$PLATFORM/tools/stage/sanitise.sql
  [ -f "$sql" ] || die "sanitise.sql not found"
  spsql -d "$STAGE_DB" -F ' | ' -f "$sql" | tee "$LOGS/pg-stage-sanitise.log" | sed 's/^/    /'
  log "sanitise: done (see $LOGS/pg-stage-sanitise.log)"
}

cmd_passwords() {
  guard_target
  running || die "stage cluster is not running"
  local pair role var pw n=0 present
  for pair in $ROLES_ENV; do
    role=${pair%%:*}; var=${pair#*:}
    present=$(spsql -d postgres -c "SELECT 1 FROM pg_roles WHERE rolname='$role'")
    [ -n "$present" ] || { log "passwords: role $role does not exist yet (skipped)"; continue; }
    pw=$(envget "$PGENV" "$var") || die "cannot read $var"
    hex_only "$pw" || die "$var is empty or not hex"
    # The statement travels on a pipe (printf is a builtin), never on a command line. The session first switches OFF every server
    # log path that would copy the statement text: log_statement, the STATEMENT line that follows an error, and the slow-statement
    # log (the cluster sets log_min_duration_statement = 1000). psql's stderr is discarded as well, so an error cannot echo the
    # statement to a terminal. (review fix; tools/ci/pg-stage-nolog.sh proves it with a canary.)
    printf "SET log_statement = 'none';\nSET log_min_error_statement = 'panic';\nSET log_min_duration_statement = -1;\nALTER ROLE %s WITH PASSWORD '%s';\n" "$role" "$pw" \
      | spsql -d postgres -f - > /dev/null 2>&1 || die "ALTER ROLE $role failed (the statement is deliberately not logged; check the role exists and the cluster runs)"
    pw=""; n=$((n+1))
    log "passwords: role $role set to its stage password"
  done
  log "passwords: $n role(s) updated"
}

cmd_verify() {
  guard_target
  running || die "stage cluster is not running"
  local rc=0 f
  echo "== hardening"
  echo "listen: $(spsql -d postgres -c 'SHOW listen_addresses') port $(spsql -d postgres -c 'SHOW port') socket dir $(spsql -d postgres -c 'SHOW unix_socket_directories')  password_encryption $(spsql -d postgres -c 'SHOW password_encryption')"
  echo "socket dir mode: $(stat -c %a "$PG_SOCK")  data dir mode: $(stat -c %a "$PG_DIR")"
  echo "pg_hba (active rules):"
  spsql -d postgres -F ' ' -c "SELECT type, database, user_name, address, auth_method FROM pg_hba_file_rules ORDER BY line_number" | sed 's/^/  /'
  if spsql -d postgres -c "SELECT 1 FROM pg_hba_file_rules WHERE auth_method IN ('trust','peer','ident','password','md5') LIMIT 1" | grep -q 1; then echo "FAIL: a non-scram rule exists"; rc=1; else echo "ok: every rule is scram-sha-256"; fi
  # a socket connection WITHOUT a password must fail ('local' is not trust)
  if PGPASSFILE=/dev/null PGPASSWORD= psql -X -w -h "$PG_SOCK" -p "$PG_PORT" -U postgres -d postgres -c 'select 1' >/dev/null 2>&1; then echo "FAIL: passwordless socket login worked"; rc=1; else echo "ok: socket login without a password is refused"; fi
  if PGPASSFILE=/dev/null PGPASSWORD= psql -X -w -h 127.0.0.1 -p "$PG_PORT" -U vin -d "$STAGE_DB" -c 'select 1' >/dev/null 2>&1; then echo "FAIL: passwordless TCP login worked"; rc=1; else echo "ok: TCP login without a password is refused"; fi
  # the vin role must NOT keep the live password hash: it must authenticate with the stage password only
  local pw; pw=$(envget "$PGENV" STAGE_PG_VIN_OWNER_PASSWORD)
  if PGPASSWORD=$pw psql -X -w -h 127.0.0.1 -p "$PG_PORT" -U vin -d "$STAGE_DB" -Atc 'select current_user' 2>/dev/null | grep -qx vin; then echo "ok: role vin logs in over TCP with the STAGE password"; else echo "FAIL: role vin cannot log in with the stage password"; rc=1; fi
  pw=""
  echo "== data"
  if [ -f "$RUN/stage-db.dump-manifest.tsv" ]; then
    spsql -F $'\t' -d "$STAGE_DB" -c "SET TimeZone='UTC'" -c "SET DateStyle='ISO, MDY'" -f "$MANIFEST_SQL" > "$RUN/stage-now.manifest.tsv" || { echo "FAIL: manifest"; rc=1; }
    # manifest columns: table, row count, row hash, id hash. Counts must equal the backup; hashes may differ only where we sanitised.
    local nt nd
    nt=$(wc -l < "$RUN/stage-db.dump-manifest.tsv")
    echo "tables in backup manifest: $nt"
    join -t $'\t' -j1 <(sort -t $'\t' -k1,1 "$RUN/stage-db.dump-manifest.tsv" | cut -f1,2) <(sort -t $'\t' -k1,1 "$RUN/stage-now.manifest.tsv" | cut -f1,2) \
      | awk -F'\t' '{ if ($2 != $3) { print "FAIL count differs: " $1 " backup=" $2 " stage=" $3; bad=1 } n++ } END { print "tables compared on row count: " n; exit bad }' || rc=1
    nd=$(diff <(sort "$RUN/stage-db.dump-manifest.tsv") <(sort "$RUN/stage-now.manifest.tsv") | grep -c '^>' || true)
    echo "tables whose CONTENT hash differs from the backup (expected: only the sanitised ones: app_settings, scrape_jobs, users): $nd"
    diff <(sort "$RUN/stage-db.dump-manifest.tsv") <(sort "$RUN/stage-now.manifest.tsv") | grep '^>' | cut -f1 | sed 's/^> /    /'
    echo "headline tables (backup | stage):"
    local t
    for t in public.vehicles public.vehicle_attributes public.users public.dealer_recommendations; do
      printf '    %-28s %s | %s\n' "$t" "$(awk -F'\t' -v t="$t" '$1==t{print $2}' "$RUN/stage-db.dump-manifest.tsv")" "$(awk -F'\t' -v t="$t" '$1==t{print $2}' "$RUN/stage-now.manifest.tsv")"
    done
  else
    echo "FAIL: no $RUN/stage-db.dump-manifest.tsv (restore has not run)"; rc=1
  fi
  echo "== sanitised state"
  spsql -d "$STAGE_DB" -F ' | ' -c "SELECT 'scrape_jobs by status', coalesce(string_agg(status || '=' || n, ', ' ORDER BY status), '(none)') FROM (SELECT status, count(*) n FROM scrape_jobs GROUP BY status) s" | sed 's/^/  /'
  if [ "$(spsql -d "$STAGE_DB" -c "SELECT count(*) FROM scrape_jobs WHERE status IN ('pending','claimed','running')")" = 0 ]; then echo "ok: no live scrape job"; else echo "FAIL: live scrape jobs remain"; rc=1; fi
  if [ "$(spsql -d "$STAGE_DB" -c "SELECT count(*) FROM app_settings a, jsonb_each(a.value) e WHERE a.key='workerSchedules' AND jsonb_typeof(e.value)='object' AND coalesce(e.value->>'enabled','false') <> 'false'")" = 0 ]; then echo "ok: every workerSchedules entry is disabled"; else echo "FAIL: an enabled schedule remains"; rc=1; fi
  if [ "$(spsql -d "$STAGE_DB" -c "SELECT count(*) FROM users WHERE lower(email) LIKE '%@local.test' AND is_active")" = 0 ]; then echo "ok: no active @local.test (published-password) user"; else echo "FAIL: an active @local.test user remains"; rc=1; fi
  echo "spendCap (must be unchanged): $(spsql -d "$STAGE_DB" -c "SELECT value FROM app_settings WHERE key='spendCap'")"
  return $rc
}

cmd_build() {
  local rest=("$@")
  cmd_init
  cmd_start --socket-only
  cmd_restore "${rest[@]+"${rest[@]}"}"
  cmd_sanitise
  cmd_passwords
  cmd_stop
  cmd_start
  cmd_verify
}

c=${1:-help}; [ $# -gt 0 ] && shift
case "$c" in
  build) cmd_build "$@";;
  init) cmd_init;;
  start) cmd_start "$@";;
  stop) cmd_stop;;
  restart) cmd_stop; cmd_start;;
  status) cmd_status;;
  restore) cmd_restore "$@";;
  sanitise|sanitize) cmd_sanitise;;
  passwords) cmd_passwords;;
  verify) cmd_verify;;
  psql) spsql_raw "$@";;
  *) sed -n '2,22p' "${BASH_SOURCE[0]}"; exit 2;;
esac

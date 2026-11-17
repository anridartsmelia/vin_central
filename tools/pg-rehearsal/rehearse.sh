#!/usr/bin/env bash
# tools/pg-rehearsal/rehearse.sh - P1.7 hardening rehearsal (P1.7; section 10 rule 6). RUNS ON THE GPU HOST ONLY.
#
#   rehearse.sh run [--keep]    the whole rehearsal, end to end, then destroy the scratch cluster (--keep leaves it running)
#   rehearse.sh status          is a rehearsal cluster or process still around?
#   rehearse.sh destroy         stop and remove what a failed run left behind (only ~/scratch/pg-rehearsal and its processes)
# Starts postgres and a Nest process: run it DETACHED from an ssh session (setsid nohup ... < /dev/null &), or through
# tools/ci-host.sh P1.7. Report: ~/platform/logs/pg-rehearsal/<stamp>.report.txt (+ .results.tsv). Exit 0 = every check passed.
#
# What it rehearses: the changes P6.1 makes to the LIVE cluster, on a copy, in the order the runbook uses.
#   S0  the scratch cluster restored from the latest live dump with a COPY of the live pg_hba.conf (hba-live.conf: 'local' trust,
#       TCP scram-sha-256, as read from the live file on 2026-10-20) and the socket in /tmp; the four
# application roles exist; the old Oracle's database code, the new Nest, new Python clients and the P0.1 backup tool all work
#   L   lockout drill: the hardened hba applied BEFORE the superuser has a password (what P6.1 must not do), and the recovery
#   S1  superuser password first, then the hardened hba by RELOAD (TCP is scram already; 'local' stops being trust, replication lines go)
#   S2  rotation of 'vin' and every app role (ALTER ROLE ... PASSWORD), services still holding the old passwords
#   S3  ONE restart: socket directory moved to a 0700 folder, WAL archiving on
#   S4  services and tools reconfigured: every NEW client must connect; the old Oracle with its committed default DSN must fail;
#       the superuser backup path must still produce a dump that restores identically
#   R   rollback drill: the saved hba and socket setting and the saved 'vin' verifier put back, timed
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=pg-rehearsal
. "$HERE/lib.sh"
STAGE_TOOLS=$(cd "$HERE/../stage" && pwd)
RES=$REH_LOGDIR/$REH_STAMP.results.tsv
FAILS=0
KEEP=0

cmd=${1:-help}; [ $# -gt 0 ] && shift
while [ $# -gt 0 ]; do case "$1" in --keep) KEEP=1; shift;; *) die "unknown argument $1";; esac; done

# ---- small helpers -------------------------------------------------------------------------------------------------
now() { date +%s.%N; }
since() { awk -v a="$1" -v b="$(now)" 'BEGIN{printf "%.1f", b-a}'; }
row() { # stage client status detail
  printf '  %-30s %-20s %-5s %s\n' "$1" "$2" "$3" "$4" | tee -a "$REPORT"
  printf '%s\t%s\t%s\t%s\n' "$1" "$2" "$3" "$4" >> "$RES"
}
status_of() { awk -F'\t' -v s="$1" -v c="$2" '$1==s && $2==c {st=$3} END{print st}' "$RES"; }
detail_of() { awk -F'\t' -v s="$1" -v c="$2" '$1==s && $2==c {d=$4} END{print d}' "$RES"; }
chk() { # name rc detail   (rc 0 = pass)
  if [ "$2" = 0 ]; then say "  PASS  $1 - $3"; else say "  FAIL  $1 - $3"; FAILS=$((FAILS+1)); fi
}
pg_running() { [ -f "$REH_ROOT/data/postmaster.pid" ] && pg_ctl -D "$REH_ROOT/data" status >/dev/null 2>&1; }
pg_up() { PGPASSFILE=$NOPASS pg_isready -q -h "$SOCK" -p "$REH_PORT"; }
latest_stamp() { ls -1 "$1" 2>/dev/null | sed -n 's/^vin_central-\([0-9]\{8\}T[0-9]\{6\}Z\)\.sha256$/\1/p' | sort | tail -1; }

# ---- cluster -------------------------------------------------------------------------------------------------------
# write_conf live|hardened: replaces our block in postgresql.conf. live = what the plan says the live cluster is; hardened = what P6.1 sets.
write_conf() {
  local mode=$1 f="$REH_ROOT/data/postgresql.conf"
  sed -i '/^# >>> p17/,/^# <<< p17/d' "$f"
  {
    echo "# >>> p17 ($mode)"
    echo "port = $REH_PORT"
    echo "listen_addresses = '127.0.0.1'"
    echo "max_connections = 40"
    echo "shared_buffers = 128MB"
    echo "fsync = off"
    echo "synchronous_commit = off"
    echo "full_page_writes = off"
    echo "logging_collector = off"
    echo "log_line_prefix = '%m [%p] %q%u@%d '"
    if [ "$mode" = live ]; then
      echo "unix_socket_directories = '/tmp'"
      echo "unix_socket_permissions = 0777"
    else
      echo "unix_socket_directories = '$REH_ROOT/sock'"
      echo "unix_socket_permissions = 0700"
      echo "password_encryption = scram-sha-256"
      echo "archive_mode = on"
      echo "archive_command = 'test ! -f $REH_ROOT/wal-archive/%f && cp %p $REH_ROOT/wal-archive/%f'"
    fi
    echo "# <<< p17"
  } >> "$f"
}
wait_up() { local i; for i in $(seq 1 180); do pg_running && pg_up && return 0; sleep 0.5; done; return 1; }
pg_start() {
  setsid pg_ctl -D "$REH_ROOT/data" -l "$REH_ROOT/server.log" -w -t 90 start > /dev/null 2>&1 < /dev/null
  wait_up
}
pg_restart() { # measured until a connection works; the caller sets SOCK BEFORE calling (the socket directory is the thing that changes)
  local t0; t0=$(now)
  setsid pg_ctl -D "$REH_ROOT/data" -m fast -w -t 90 -l "$REH_ROOT/server.log" restart > /dev/null 2>&1 < /dev/null
  wait_up
  local rc=$?
  RESTART_SECS=$(since "$t0")
  return $rc
}

# ---- Nest (the NEW API: Phase-0 build, role vin_core) ----------------------------------------------------------------
svc_env_files() { # gen: the env files the services and tools of that password generation carry
  local g=$1 d="$REH_ROOT/env" r pair var h pw
  write_env_file "$d/py-models.gen$g.env" "DATABASE_URL_MODELS=postgresql://vin_models:$(pwget REH_PG_VIN_MODELS_PASSWORD "$g")@127.0.0.1:$REH_PORT/vin_central"
  write_env_file "$d/py-batch.gen$g.env" "DATABASE_URL_BATCH=postgresql://vin_batch:$(pwget REH_PG_VIN_BATCH_PASSWORD "$g")@127.0.0.1:$REH_PORT/vin_central"
  write_env_file "$d/nest.gen$g.env" \
    "DATABASE_URL=postgresql://vin_core:$(pwget REH_PG_VIN_CORE_PASSWORD "$g")@127.0.0.1:$REH_PORT/vin_central" \
    "JWT_SECRET=$(envget "$d/jwt.env" JWT_SECRET)" \
    "HOST=127.0.0.1" "PORT=$REH_NEST_PORT" "SCHEDULER_ENABLED=false" "DB_SYNC=false" "DB_MIGRATE=false" \
    "FRONTEND_ORIGIN=http://127.0.0.1:$REH_NEST_PORT" "COOKIE_NAME=vc_session_rehearsal" "NODE_ENV=production"
  # a pgpass file for the tools (libpq reads it by itself; unix-socket connections match the host name 'localhost')
  : > "$d/pgpass.gen$g"; chmod 600 "$d/pgpass.gen$g"
  for pair in postgres:REH_PG_SUPERUSER_PASSWORD vin:REH_PG_VIN_OWNER_PASSWORD vin_core:REH_PG_VIN_CORE_PASSWORD vin_models:REH_PG_VIN_MODELS_PASSWORD vin_batch:REH_PG_VIN_BATCH_PASSWORD vin_backup:REH_PG_VIN_BACKUP_PASSWORD; do
    r=${pair%%:*}; var=${pair#*:}; pw=$(pwget "$var" "$g")
    for h in localhost 127.0.0.1 /tmp "$REH_ROOT/sock"; do printf '%s:%s:*:%s:%s\n' "$h" "$REH_PORT" "$r" "$pw" >> "$d/pgpass.gen$g"; done
  done
  pw=""
}
nest_stop() {
  # the pid is taken from the LISTENING PORT (3301 is ours alone), never from a launcher pid that may have forked
  local pid i
  pid=$(port_pids "$REH_NEST_PORT" | head -1)
  if [ -n "$pid" ] && pid_alive "$pid" && tr '\0' ' ' < "/proc/$pid/cmdline" | grep -q "/scratch/pg-rehearsal/"; then
    kill "$pid" 2>/dev/null
    for i in 1 2 3 4 5 6 7 8 9 10; do pid_alive "$pid" || break; sleep 1; done
    pid_alive "$pid" && kill -9 "$pid" 2>/dev/null
    sleep 1
  fi
  rm -f "$REH_ROOT/pids/nest"
  return 0
}
nest_start() { # gen
  local g=$1 ef i code
  ef="$REH_ROOT/env/nest.gen$g.env"
  nest_stop
  port_guard "$REH_NEST_PORT" || return 1
  ( cd "$REH_ROOT/nest-run" && nohup env -i PATH="$PATH" HOME="$REH_ROOT/nest-run" VIN_PLATFORM_ROLE=api VIN_STAGE=1 \
      "$HOME/envs/apps/bin/node" --env-file="$ef" "$NEST_DIST/main.js" > "$REH_ROOT/nest.gen$g.log" 2>&1 < /dev/null &
    echo $! > "$REH_ROOT/pids/nest" )
  for i in $(seq 1 45); do
    code=$(curl -s -m 3 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$REH_NEST_PORT/api/health/live" 2>/dev/null)
    [ "$code" = 200 ] && return 0
    pid_alive "$(cat "$REH_ROOT/pids/nest" 2>/dev/null)" || return 1
    sleep 1
  done
  return 1
}

# ---- probes (each prints one row) ----------------------------------------------------------------------------------------
probe_oracle() { # stage
  local out rc
  out=$(timeout 60 "$ORACLE_PY" "$HERE/oracle_probe.py" --src "$REH_ROOT/oracle-old" 2>&1); rc=$?
  if [ "$rc" = 0 ]; then row "$1" oracle-old-default-dsn ok "vin-central half up, $(printf '%s' "$out" | grep -o '"vehicles": [0-9]*' | cut -d' ' -f2) vehicles"
  else row "$1" oracle-old-default-dsn FAIL "$(printf '%s' "$out" | errclass)"; fi
}
probe_nest() { # stage label
  local code
  code=$(curl -s -m 8 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$REH_NEST_PORT/api/health/ready" 2>/dev/null)
  if [ "$code" = 200 ]; then row "$1" "$2" ok "GET /api/health/ready -> 200 (SELECT 1 through the pool)"
  else row "$1" "$2" FAIL "GET /api/health/ready -> $code"; fi
}
probe_py() { # stage label models|batch gen host-or-empty
  local st=$1 label=$2 which=$3 g=$4 host=$5 key out rc
  case "$which" in models) key=DATABASE_URL_MODELS;; batch) key=DATABASE_URL_BATCH;; esac
  out=$(timeout 60 "$ORACLE_PY" "$HERE/pgprobe.py" --env-file "$REH_ROOT/env/py-$which.gen$g.env" --key "$key" ${host:+--host "$host"} 2>&1); rc=$?
  if [ "$rc" = 0 ] && printf '%s' "$out" | grep -q '"users_denied": true'; then
    row "$st" "$label" ok "connected as $(printf '%s' "$out" | grep -o '"user": "[a-z_]*"' | cut -d'"' -f4), reads vehicles, users denied"
  elif [ "$rc" = 0 ]; then row "$st" "$label" FAIL "connected but the users table is READABLE"
  else row "$st" "$label" FAIL "$(printf '%s' "$out" | errclass)"; fi
}
probe_psql_vin_old() { # stage: the way the P0.1 tools and the hygiene runbook reach the cluster today
  local out
  out=$(rpsql_as vin /tmp vin_central -c 'select 1' 2>&1) && row "$1" psql-vin-tmp-nopw ok "psql -h /tmp -U vin, no password" \
    || row "$1" psql-vin-tmp-nopw FAIL "$(printf '%s' "$out" | errclass)"
}
probe_su() { # stage gen
  local out pw
  pw=$(pwget REH_PG_SUPERUSER_PASSWORD "$2")
  out=$(PGPASSWORD=$pw rpsql_as postgres "$SOCK" postgres -c 'select current_user' 2>&1) && row "$1" superuser-socket ok "postgres over $SOCK with its password" \
    || row "$1" superuser-socket FAIL "$(printf '%s' "$out" | errclass)"
  pw=""
}
probe_backup() { # stage old|new gen: the REAL tools/backup/pg-backup.sh, pointed at the scratch cluster and a scratch backup root
  local st=$1 kind=$2 g=$3 out rc host du pf
  case "$REH_ROOT/bk" in "$REH_ROOT"/*) :;; *) die "backup root is not under the scratch root";; esac
  if [ "$kind" = old ]; then host=/tmp; du=vin; pf=$NOPASS; else host=$SOCK; du=vin_backup; pf="$REH_ROOT/env/pgpass.gen$g"; fi
  [ -f "$BACKUP_TOOLS/pg-backup.sh" ] || { row "$st" "backup-$kind" FAIL "no $BACKUP_TOOLS/pg-backup.sh"; return; }
  out=$(timeout 180 env -i HOME="$HOME" PATH="$PATH" PGPASSFILE="$pf" \
        BACKUP_ROOT="$REH_ROOT/bk" BACKUP_COPY2="$REH_ROOT/bk2" LIVE_PGHOST="$host" LIVE_PGPORT="$REH_PORT" LIVE_DB=vin_central \
        DUMP_USER="$du" GLOBALS_USER=postgres MIN_FREE_GB=1 bash "$BACKUP_TOOLS/pg-backup.sh" < /dev/null 2>&1); rc=$?
  if [ "$rc" = 0 ]; then row "$st" "backup-$kind" ok "pg-backup.sh as $du (+ postgres for globals) via $host: $(printf '%s' "$out" | tail -1 | cut -c1-80)"
  else row "$st" "backup-$kind" FAIL "$(printf '%s' "$out" | tail -2 | errclass)"; fi
}
matrix_old() { # clients exactly as deployed today: committed default DSN, gen1 env files, socket /tmp, no pgpass
  say "-- old clients, as deployed today ($1)"
  probe_oracle "$1"
  probe_nest "$1" nest-running-old-env
  probe_py "$1" py-models-tcp-old models 1 ""
  probe_py "$1" py-batch-tcp-old batch 1 ""
  probe_psql_vin_old "$1"
  probe_backup "$1" old 1
}
matrix_new() { # stage gen: new clients with the passwords of that generation, over TCP and over the CURRENT socket directory
  say "-- new clients with generation-$2 passwords ($1)"
  probe_py "$1" py-models-tcp models "$2" ""
  probe_py "$1" py-models-sock models "$2" "$SOCK"
  probe_py "$1" py-batch-tcp batch "$2" ""
  probe_py "$1" py-batch-sock batch "$2" "$SOCK"
  probe_su "$1" "$2"
  probe_backup "$1" new "$2"
}

manifest_of() { # db out
  PGPASSFILE=$NOPASS PGPASSWORD=$SU_PW psql -X -q -At -F $'\t' -v ON_ERROR_STOP=1 -w -h "$SOCK" -p "$REH_PORT" -U postgres -d "$1" \
    -c "SET TimeZone='UTC'" -c "SET DateStyle='ISO, MDY'" -f "$BACKUP_TOOLS/manifest.sql" > "$2"
}
hba_all_scram() { # 0 when every active rule is scram-sha-256
  [ "$(rsu -d postgres -c "SELECT count(*) FROM pg_hba_file_rules WHERE auth_method <> 'scram-sha-256' OR error IS NOT NULL")" = 0 ] \
    && [ "$(rsu -d postgres -c "SELECT count(*) FROM pg_hba_file_rules")" -ge 3 ]
}

# ---- teardown ------------------------------------------------------------------------------------------------------------
teardown() {
  nest_stop
  if [ -d "$REH_ROOT/data" ] && [ -f "$REH_ROOT/data/postmaster.pid" ]; then
    pg_ctl -D "$REH_ROOT/data" -m immediate -w -t 60 stop > /dev/null 2>&1 < /dev/null
  fi
  if [ "$KEEP" = 1 ]; then log "scratch kept at $REH_ROOT (--keep)"; return 0; fi
  destroy_root
}

preflight() {
  guard_root
  need initdb pg_ctl pg_restore pg_dump pg_dumpall pg_isready psql openssl curl ss node flock sha256sum timeout setsid realpath
  [ -x "$ORACLE_PY" ] || die "no python at $ORACLE_PY"
  [ -f "$NEST_DIST/main.js" ] || die "no Nest build at $NEST_DIST"
  [ -f "$BACKUP_TOOLS/manifest.sql" ] || die "no $BACKUP_TOOLS/manifest.sql (sync tools/backup first)"
  [ -f "$STAGE_TOOLS/sanitise.sql" ] || die "no $STAGE_TOOLS/sanitise.sql"
  bash "$STAGE_TOOLS/can-start.sh" > "$REH_LOGDIR/$REH_STAMP.can-start.txt" 2>&1 || die "stage start gate refused: $(tail -1 "$REH_LOGDIR/$REH_STAMP.can-start.txt")"
  # never overlap the monthly restore test (it also uses :5433)
  if [ -d "$HOME/backups/.locks" ]; then exec 9>"$HOME/backups/.locks/restore-test.lock"; flock -n 9 || die "a restore-test is running (it uses port 5433 too)"; fi
  if port_bound "$REH_PORT" || ls "/tmp/.s.PGSQL.$REH_PORT" >/dev/null 2>&1; then die "port $REH_PORT is in use: refusing to start the rehearsal cluster"; fi
  port_bound "$REH_NEST_PORT" && die "port $REH_NEST_PORT is in use"
  if [ -e "$REH_ROOT" ]; then
    log "leftover $REH_ROOT from an earlier run: removing"
    [ -f "$REH_ROOT/data/postmaster.pid" ] && pg_ctl -D "$REH_ROOT/data" -m immediate -w -t 60 stop > /dev/null 2>&1 < /dev/null
    destroy_root
  fi
  SID=$(latest_stamp "$BACKUP_SRC")
  [ -n "$SID" ] || die "no complete dump set in $BACKUP_SRC"
  PFX=$BACKUP_SRC/vin_central-$SID
  ( cd "$BACKUP_SRC" && sha256sum -c --quiet "vin_central-$SID.sha256" ) || die "dump set $SID fails its checksum"
}

# =================================================================================================================================
do_run() {
  : > "$REPORT"; : > "$RES"; chmod 600 "$REPORT" "$RES"
  local T0 t0 out rc i pw
  T0=$(now)
  preflight
  say "P1.7 hardening rehearsal $REH_STAMP on $(hostname)  postgres $(pg_ctl --version 2>/dev/null | awk '{print $3}')  mem available $(mem_avail_mb) MB"
  say "dump set restored: $SID ($(stat -c %s "$PFX.dump") bytes, sha256 verified); scratch root $REH_ROOT; port $REH_PORT; live and stage clusters are never contacted"
  trap 'teardown' EXIT

  # ---- S0 -----------------------------------------------------------------------------------------------------------------
  say "== S0 live-like cluster (copy of the real live hba: local trust, TCP scram; socket in /tmp), restored from the live dump"
  mkdir -m 700 "$REH_ROOT"; : > "$REH_ROOT/.pg-rehearsal-root"
  mkdir -m 700 "$REH_ROOT/env" "$REH_ROOT/sock" "$REH_ROOT/bk" "$REH_ROOT/bk2" "$REH_ROOT/wal-archive" "$REH_ROOT/cfg" "$REH_ROOT/nest-run" "$REH_ROOT/oracle-old" "$REH_ROOT/pids"
  gen_pw_file "$(pwfile 1)"; gen_pw_file "$(pwfile 2)"
  printf 'JWT_SECRET=%s\n' "$(openssl rand -hex 32)" > "$REH_ROOT/env/jwt.env"; chmod 600 "$REH_ROOT/env/jwt.env"
  initdb -D "$REH_ROOT/data" -U postgres -A trust --encoding=UTF8 --locale=en_US.UTF-8 > "$REH_ROOT/initdb.log" 2>&1 || die "initdb failed (see $REH_ROOT/initdb.log)"
  cp "$HERE/hba-live.conf" "$REH_ROOT/data/pg_hba.conf"
  write_conf live
  pg_start || die "scratch cluster failed to start (see $REH_ROOT/server.log)"
  say "  cluster up: socket $SOCK, listen 127.0.0.1:$REH_PORT, hba = copy of the live file (local trust, TCP scram-sha-256)"
  # globals as they are (the restored role hashes stay inside this scratch directory, exactly as restore-test does), then the database
  PGPASSFILE=$NOPASS psql -X -q -h "$SOCK" -p "$REH_PORT" -U postgres -d postgres -f "$PFX.globals.sql" > "$REH_ROOT/globals.log" 2>&1
  if grep -E 'ERROR' "$REH_ROOT/globals.log" | grep -vq 'role "postgres" already exists'; then die "globals restore had unexpected errors (see $REH_ROOT/globals.log)"; fi
  rsu -d postgres -c "CREATE DATABASE vin_central OWNER vin" > /dev/null || die "createdb failed"
  t0=$(now)
  timeout 900 pg_restore --exit-on-error -j 4 -h "$SOCK" -p "$REH_PORT" -U postgres -d vin_central "$PFX.dump" > "$REH_ROOT/restore.log" 2>&1 \
    || die "pg_restore failed: $(tail -3 "$REH_ROOT/restore.log" | tr '\n' ' ')"
  say "  restored in $(since "$t0") s"
  manifest_of vin_central "$REH_ROOT/restored.tsv" || die "manifest on the restored copy failed"
  if diff <(sort "$PFX.manifest.tsv") <(sort "$REH_ROOT/restored.tsv") > "$REH_ROOT/diff.txt"; then
    chk restore-identical 0 "restored copy IDENTICAL to the dump snapshot on all $(wc -l < "$REH_ROOT/restored.tsv") tables (counts, row hashes, id hashes)"
  else chk restore-identical 1 "restored copy differs from the dump manifest"; fi
  say "  role inventory restored from the live globals (types only, never values):"
  rsu -d postgres -F ' | ' -c "SELECT rolname, CASE WHEN rolsuper THEN 'superuser' ELSE 'regular' END, CASE WHEN rolcanlogin THEN 'login' ELSE 'nologin' END, CASE WHEN rolpassword IS NULL THEN 'no-password' WHEN rolpassword LIKE 'SCRAM-SHA-256\$%' THEN 'scram-verifier' WHEN rolpassword LIKE 'md5%' THEN 'md5-verifier' ELSE 'other' END FROM pg_authid WHERE rolname !~ '^pg_' ORDER BY 1" | sed 's/^/    /' | tee -a "$REPORT"
  VIN_HASH_BEFORE=$(rsu -d postgres -c "SELECT md5(coalesce(rolpassword, '-')) FROM pg_authid WHERE rolname = 'vin'")
  # the saved verifier of 'vin' (from the dump set, never printed): the rollback of the rotation
  grep -E "^ALTER ROLE vin WITH .* PASSWORD '" "$PFX.globals.sql" | sed -E "s/^ALTER ROLE vin WITH .* (PASSWORD '[^']*');\$/ALTER ROLE vin \1;/" > "$REH_ROOT/cfg/rollback-vin-pw.sql"
  chmod 600 "$REH_ROOT/cfg/rollback-vin-pw.sql"
  # sanitise BEFORE any service starts (the stage rule): no live job, no schedule, no dev login, no key in the settings
  rsu -d vin_central -F ' | ' -f "$STAGE_TOOLS/sanitise.sql" > "$REH_ROOT/sanitise.log" 2>&1 || die "sanitise failed (see $REH_ROOT/sanitise.log)"
  [ "$(rsu -d vin_central -c "SELECT count(*) FROM scrape_jobs WHERE status IN ('pending','claimed','running')")" = 0 ] || die "live scrape jobs remain after sanitise"
  [ "$(rsu -d vin_central -c "SELECT count(*) FROM users WHERE lower(email) LIKE '%@local.test' AND is_active")" = 0 ] || die "an active @local.test user remains"
  say "  sanitised (stage rules): no live scrape job, schedules disabled, no active @local.test user"
  # The four application roles (passwords generation 1; TCP clients are checked against them already: the live hba is scram on TCP)
  rsu -d postgres -f "$HERE/roles-rehearsal.sql" > /dev/null || die "roles-rehearsal.sql failed"
  for pair in vin_core:REH_PG_VIN_CORE_PASSWORD vin_models:REH_PG_VIN_MODELS_PASSWORD vin_batch:REH_PG_VIN_BATCH_PASSWORD vin_backup:REH_PG_VIN_BACKUP_PASSWORD; do
    set_role_pw "${pair%%:*}" "${pair#*:}" 1 || die "setting the password of ${pair%%:*} failed"
  done
  say "  roles vin_core, vin_models, vin_batch, vin_backup created with generation-1 passwords (P5.0 step)"
  # old Oracle: a copy of its source (the live tree is only READ), checked identical
  mkdir "$REH_ROOT/oracle-old/vinoracle"; cp -p "$ORACLE_SRC"/*.py "$REH_ROOT/oracle-old/vinoracle/"
  [ "$(sha256sum < "$ORACLE_SRC/sources.py")" = "$(sha256sum < "$REH_ROOT/oracle-old/vinoracle/sources.py")" ] || die "oracle copy differs"
  say "  old Oracle: source copied from the live mirror (read only), sources.py sha256 $(sha256sum < "$REH_ROOT/oracle-old/vinoracle/sources.py" | cut -c1-16)"
  svc_env_files 1
  nest_start 1 || die "the Nest build did not start (see $REH_ROOT/nest.gen1.log)"
  say "  Nest (Phase-0 build, role vin_core, SCHEDULER_ENABLED=false) listening on 127.0.0.1:$REH_NEST_PORT"
  matrix_old S0
  local bad=0 c
  for c in oracle-old-default-dsn nest-running-old-env py-models-tcp-old py-batch-tcp-old psql-vin-tmp-nopw backup-old; do
    [ "$(status_of S0 $c)" = ok ] || bad=$((bad+1))
  done
  chk S0-all-old-clients-work $([ "$bad" = 0 ] && echo 0 || echo 1) "before the change every client connects ($bad failing)"

  # ---- L: lockout drill ----------------------------------------------------------------------------------------------------
  say "== L lockout drill: hardened hba applied while the superuser has NO password (the wrong order)"
  cp "$REH_ROOT/data/pg_hba.conf" "$REH_ROOT/cfg/pg_hba.before"
  cp "$HERE/hba-hardened.conf" "$REH_ROOT/data/pg_hba.conf"
  pg_ctl -D "$REH_ROOT/data" reload > /dev/null 2>&1; sleep 1
  if out=$(PGPASSFILE=$NOPASS psql -X -At -w -h "$SOCK" -p "$REH_PORT" -U postgres -d postgres -c 'select 1' 2>&1); then
    LOCKED=0; say "  the superuser still got in: the restored globals gave postgres a password-less or accepted path (unexpected)"
  else LOCKED=1; say "  locked out as expected: $(printf '%s' "$out" | errclass)"; fi
  t0=$(now)
  cp "$REH_ROOT/cfg/pg_hba.before" "$REH_ROOT/data/pg_hba.conf"
  pg_ctl -D "$REH_ROOT/data" reload > /dev/null 2>&1; sleep 1
  rsu -d postgres -c 'select 1' > /dev/null 2>&1 && REC=0 || REC=1
  chk lockout-drill $(( LOCKED == 1 && REC == 0 ? 0 : 1 )) "wrong order locks the superuser out ($LOCKED); restoring the hba file as the OS user and reloading recovers in $(since "$t0") s (recovered=$((1-REC)))"

  # ---- S1: superuser password first, then hba by reload --------------------------------------------------------------------------
  say "== S1 superuser password set FIRST, then the hardened hba by reload"
  set_role_pw postgres REH_PG_SUPERUSER_PASSWORD 1 || die "setting the superuser password failed"
  SU_PW=$(pwget REH_PG_SUPERUSER_PASSWORD 1)
  cp "$HERE/hba-hardened.conf" "$REH_ROOT/data/pg_hba.conf"
  pg_ctl -D "$REH_ROOT/data" reload > /dev/null 2>&1; sleep 1
  hba_all_scram && say "  hba reloaded: every active rule is scram-sha-256 (no restart needed for this step)" || die "hardened hba not active"
  nest_start 1 || die "Nest did not restart under the hardened hba (see $REH_ROOT/nest.gen1.log)"
  matrix_old S1-hba-only
  matrix_new S1-hba-only 1

  # ---- S2: rotation -------------------------------------------------------------------------------------------------------------
  say "== S2 rotation: 'vin' and every app role get generation-2 passwords; services still hold generation 1"
  t0=$(now)
  for pair in vin:REH_PG_VIN_OWNER_PASSWORD vin_core:REH_PG_VIN_CORE_PASSWORD vin_models:REH_PG_VIN_MODELS_PASSWORD vin_batch:REH_PG_VIN_BATCH_PASSWORD vin_backup:REH_PG_VIN_BACKUP_PASSWORD postgres:REH_PG_SUPERUSER_PASSWORD; do
    set_role_pw "${pair%%:*}" "${pair#*:}" 2 || die "rotating ${pair%%:*} failed"
    [ "${pair%%:*}" = postgres ] && SU_PW=$(pwget REH_PG_SUPERUSER_PASSWORD 2)
  done
  say "  six roles rotated in $(since "$t0") s (existing sessions are NOT terminated by a password change)"
  matrix_old S2-rotated-immediately
  say "  ... waiting 14 s for the Nest pool to recycle its idle connection"
  sleep 14
  probe_nest S2-rotated-after-14s nest-running-old-env

  # ---- S3: the one restart ----------------------------------------------------------------------------------------------------
  say "== S3 ONE restart: socket directory moved to a 0700 folder, WAL archiving switched on"
  cp "$REH_ROOT/data/postgresql.conf" "$REH_ROOT/cfg/postgresql.conf.before"
  write_conf hardened
  SOCK="$REH_ROOT/sock"
  pg_restart || die "the cluster did not come back after the restart (see $REH_ROOT/server.log)"
  pg_up || die "no connection through the new socket directory"
  say "  restarted in $RESTART_SECS s; socket dir mode $(stat -c %a "$REH_ROOT/sock"); old socket /tmp/.s.PGSQL.$REH_PORT present: $([ -S /tmp/.s.PGSQL.$REH_PORT ] && echo yes || echo no)"
  matrix_old S3-restarted-stale-clients

  # ---- S4 ---------------------------------------------------------------------------------------------------------------------
  say "== S4 services and tools reconfigured (generation-2 passwords, new socket directory)"
  svc_env_files 2
  nest_start 2 || { chk S4-nest-fresh 1 "Nest did not start with the new env (see $REH_ROOT/nest.gen2.log)"; }
  probe_nest S4-final nest-fresh-new-env
  matrix_new S4-final 2
  probe_oracle S4-final
  probe_psql_vin_old S4-final
  probe_backup S4-final old 1
  say "  the superuser backup path, end to end: restore the dump the new-pattern backup just wrote into a throwaway database and compare"
  NEWSET=$(latest_stamp "$REH_ROOT/bk/pg/daily")
  if [ -n "$NEWSET" ] && [ "$(status_of S4-final backup-new)" = ok ]; then
    rsu -d postgres -c "CREATE DATABASE rehearsal_restore OWNER postgres" > /dev/null
    pw=$SU_PW
    timeout 600 env PGPASSFILE=$NOPASS PGPASSWORD="$pw" pg_restore --exit-on-error -j 4 -h "$SOCK" -p "$REH_PORT" -U postgres -d rehearsal_restore "$REH_ROOT/bk/pg/daily/vin_central-$NEWSET.dump" > "$REH_ROOT/restore2.log" 2>&1
    rc=$?
    manifest_of rehearsal_restore "$REH_ROOT/restored2.tsv" 2>/dev/null
    if [ "$rc" = 0 ] && diff <(sort "$REH_ROOT/bk/pg/daily/vin_central-$NEWSET.manifest.tsv") <(sort "$REH_ROOT/restored2.tsv") > /dev/null; then
      chk backup-restores-identical 0 "dump written by pg-backup.sh as vin_backup restores IDENTICALLY (set $NEWSET, $(wc -l < "$REH_ROOT/restored2.tsv") tables)"
    else chk backup-restores-identical 1 "restore of the new-pattern dump failed or differs (rc=$rc)"; fi
  else chk backup-restores-identical 1 "no dump set was produced by the new-pattern backup"; fi

  # ---- checks of the end state ---------------------------------------------------------------------------------------------------
  say "== checks of the end state"
  local newok=0
  for c in py-models-tcp py-models-sock py-batch-tcp py-batch-sock superuser-socket backup-new; do [ "$(status_of S4-final $c)" = ok ] || newok=1; done
  [ "$(status_of S4-final nest-fresh-new-env)" = ok ] || newok=1
  chk new-services-connect $newok "Nest (vin_core), Python models and batch clients (TCP and the new socket), superuser and the new backup pattern"
  chk oracle-works-before $([ "$(status_of S0 oracle-old-default-dsn)" = ok ] && echo 0 || echo 1) "S0: the old Oracle's committed default DSN works against the live-like cluster"
  chk oracle-fails-after $([ "$(status_of S4-final oracle-old-default-dsn)" = FAIL ] && detail_of S4-final oracle-old-default-dsn | grep -q '^auth:' && echo 0 || echo 1) "S4: the old Oracle with its committed default DSN FAILS ($(detail_of S4-final oracle-old-default-dsn))"
  say "  (observed) the old Oracle at S1, hba hardened but nothing rotated: $(status_of S1-hba-only oracle-old-default-dsn) - $(detail_of S1-hba-only oracle-old-default-dsn)"
  say "  (observed) the old backup pattern at S4: $(status_of S4-final backup-old) - $(detail_of S4-final backup-old); psql -h /tmp -U vin: $(status_of S4-final psql-vin-tmp-nopw) - $(detail_of S4-final psql-vin-tmp-nopw)"
  hba_all_scram; chk hba-all-scram $? "pg_hba_file_rules: every rule scram-sha-256, none trust/peer/md5, no error rows"
  local ps pt
  PGPASSFILE=$NOPASS psql -X -w -h "$SOCK" -p "$REH_PORT" -U postgres -d postgres -c 'select 1' > /dev/null 2>&1; ps=$?
  PGPASSFILE=$NOPASS psql -X -w -h 127.0.0.1 -p "$REH_PORT" -U vin_core -d vin_central -c 'select 1' > /dev/null 2>&1; pt=$?
  chk passwordless-refused $(( ps != 0 && pt != 0 ? 0 : 1 )) "a connection without a password is refused on the socket (exit $ps) and on TCP (exit $pt)"
  chk socket-dir-0700 $([ "$(stat -c %a "$REH_ROOT/sock")" = 700 ] && [ "$(rsu -d postgres -c 'SHOW unix_socket_directories')" = "$REH_ROOT/sock" ] && [ ! -S /tmp/.s.PGSQL.$REH_PORT ] && echo 0 || echo 1) "one socket directory, mode 700; nothing left in /tmp"
  chk listen-loopback-only $([ "$(ss -Hltn | awk '{print $4}' | grep -E "[:.]$REH_PORT\$" | grep -vc '^127\.0\.0\.1:')" = 0 ] && echo 0 || echo 1) "port $REH_PORT listens on 127.0.0.1 only"
  chk scram-secrets $([ "$(rsu -d postgres -c "SELECT count(*) FROM pg_authid WHERE rolname IN ('postgres','vin','vin_core','vin_models','vin_batch','vin_backup') AND (rolpassword IS NULL OR rolpassword NOT LIKE 'SCRAM-SHA-256\$%')")" = 0 ] && echo 0 || echo 1) "the rotated roles all hold SCRAM verifiers"
  # WAL archiving
  rsu -d postgres -c "SELECT pg_switch_wal()" > /dev/null; sleep 4
  local nwal fails
  nwal=$(ls -1 "$REH_ROOT/wal-archive" | wc -l); fails=$(rsu -d postgres -c "SELECT failed_count FROM pg_stat_archiver")
  chk wal-archiving $([ "$nwal" -ge 1 ] && [ "${fails:-1}" = 0 ] && echo 0 || echo 1) "archive_mode on after the one restart: $nwal segment(s) archived, failed_count=$fails"
  # no password text anywhere a log could carry it
  local leaks=0 k v
  for g in 1 2; do for k in $PW_KEYS; do
    v=$(pwget "$k" "$g")
    n=$(cat "$REH_ROOT/server.log" "$REH_ROOT"/nest.gen*.log "$REPORT" 2>/dev/null | grep -c -F -- "$v"); leaks=$((leaks + n))
  done; done; v=""
  chk no-password-in-logs $([ "$leaks" = 0 ] && echo 0 || echo 1) "server log, Nest logs and this report contain none of the 12 generated passwords (matches: $leaks)"

  # ---- R: rollback drill ---------------------------------------------------------------------------------------------------------
  say "== R rollback drill: the saved hba, the saved socket setting and the saved 'vin' verifier put back"
  nest_stop
  t0=$(now)
  cp "$REH_ROOT/cfg/pg_hba.before" "$REH_ROOT/data/pg_hba.conf"
  cp "$REH_ROOT/cfg/postgresql.conf.before" "$REH_ROOT/data/postgresql.conf"
  SOCK=/tmp
  pg_restart || die "the cluster did not restart during the rollback"
  if [ -s "$REH_ROOT/cfg/rollback-vin-pw.sql" ]; then
    { printf "SET log_statement = 'none';\nSET log_min_error_statement = 'panic';\nSET log_min_duration_statement = -1;\n"; cat "$REH_ROOT/cfg/rollback-vin-pw.sql"; } | rsu -d postgres -f - > /dev/null 2>&1
  else
    printf 'ALTER ROLE vin PASSWORD NULL;\n' | rsu -d postgres -f - > /dev/null 2>&1
  fi
  RB=$(since "$t0")
  probe_oracle R-rolled-back
  probe_psql_vin_old R-rolled-back
  probe_backup R-rolled-back old 1
  chk rollback $([ "$(status_of R-rolled-back oracle-old-default-dsn)" = ok ] && [ "$(status_of R-rolled-back psql-vin-tmp-nopw)" = ok ] && [ "$(status_of R-rolled-back backup-old)" = ok ] && [ "$(rsu -d postgres -c "SELECT md5(coalesce(rolpassword, '-')) FROM pg_authid WHERE rolname = 'vin'")" = "$VIN_HASH_BEFORE" ] && echo 0 || echo 1) "old hba and socket back with one restart, 'vin' verifier identical to the pre-change one, old clients work again: $RB s (restart $RESTART_SECS s)"

  say "== summary: $FAILS failing check(s); elapsed $(since "$T0") s; mem available now $(mem_avail_mb) MB"
  say "report: $REPORT"
  return $(( FAILS == 0 ? 0 : 1 ))
}

case "$cmd" in
  run) do_run; exit $?;;
  status)
    guard_root
    if pg_running; then echo "rehearsal cluster running ($REH_ROOT)"; else echo "no rehearsal cluster process"; fi
    [ -e "$REH_ROOT" ] && echo "directory present: $REH_ROOT" || echo "no directory"
    [ -f "$REH_ROOT/pids/nest" ] && pid_alive "$(cat "$REH_ROOT/pids/nest")" && echo "rehearsal Nest running"
    exit 0;;
  destroy)
    guard_root
    nest_stop
    [ -f "$REH_ROOT/data/postmaster.pid" ] && pg_ctl -D "$REH_ROOT/data" -m immediate -w -t 60 stop > /dev/null 2>&1 < /dev/null
    destroy_root; echo "rehearsal removed"; exit 0;;
  *) sed -n '2,24p' "${BASH_SOURCE[0]}"; exit 2;;
esac

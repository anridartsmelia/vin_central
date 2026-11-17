#!/usr/bin/env bash
# tools/demo/refresh-from-live.sh - give the demo a fresh copy of the LIVE data. RUNS ON THE HOST ONLY. Detach it (5-10 minutes):
#   setsid nohup ~/platform/tools/demo/refresh-from-live.sh > ~/platform/logs/demo/refresh.log 2>&1 < /dev/null &
#
#   refresh-from-live.sh [--skip-data] [--skip-db] [--skip-registry] [--no-restart] [--dump FILE]
#
# 1 data   rsync -a of derived, vincentral, reference, snapshots from the LIVE data root (~/vin-demand-lab/backend/data, READ ONLY) into
#          ~/platform/data (the stage data root, which the staged library pins; no --delete, lock files skipped; checkpoints, dealers and
#          migrate are never copied), then `registry verify` on the stage database (reported, not fatal: a changed file shows as drift there).
# 2 dump   a READ-ONLY pg_dump of the LIVE database vin_central (socket /tmp, port 5432, role vin, default_transaction_read_only=on) into
#          ~/platform/demo/db/live-<stamp>.dump (mode 600). This is the ONLY access to the live cluster. (--dump FILE uses an existing dump.)
# 3 build  on the STAGE cluster (127.0.0.1:5434, never the live one): a NEW database vin_central_demo_next (dropped first if left over), pg_restore,
#          bootstrap (roles.sql, schemas.sql, the @local.test deactivation), the platform migrations (node dist/platform-db/cli.js apply as vin_core),
#          tools/demo/sanitise.sql (pending scrape jobs cancelled, every workerSchedules entry disabled, users and password hashes KEPT),
#          service clients from demo-service-tokens.env; then the REGISTRY on the new copy: adopt ~/platform/data, promote the serving set
#          (--no-mirror: CURRENT.json in the data root stays the stage's file), registry verify.
# 4 swap   the demo programs that run are stopped; vin_central_demo -> vin_central_demo_prev (the one before is dropped), _next -> vin_central_demo.
#          (downtime: the rename plus the restart, about a minute)
# 5 registry  only with --skip-db: adopt/promote/verify on the running vin_central_demo (a data-only refresh).
# 6 restart   the demo programs that were running before (unless --no-restart).
# Needs: a frozen release (~/platform/demo/current), the demo env files (gen-env.sh), the stage cluster running.
# Never prints a password or a DSN. Never writes into a live tree.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=demo-refresh
. "$HERE/lib.sh"
need_cmds pg_dump pg_restore psql rsync jq node
umask 077
SKIP_DATA=0; SKIP_DB=0; SKIP_REG=0; RESTART=1; DUMP=""
while [ $# -gt 0 ]; do
  case "$1" in
    --skip-data) SKIP_DATA=1; shift;;
    --skip-db) SKIP_DB=1; shift;;
    --skip-registry) SKIP_REG=1; shift;;
    --no-restart) RESTART=0; shift;;
    --dump) DUMP=${2:-}; shift 2;;
    *) die "unknown argument $1";;
  esac
done
REL=$(readlink -f "$DEMO_CURRENT") || die "no active demo release (tools/demo/freeze.sh <label> --activate)"
[ -f "$REL/api/dist/platform-db/cli.js" ] || die "the demo release $REL has no platform-db runner"
LAB=$(readlink -f "$REL/lab")
PGS=$STAGE_TOOLS_DIR/pg-stage.sh
PGENV=$ENVDIR/stage-pg.env
"$PGS" status > /dev/null 2>&1 || die "the stage cluster is not running (tools/stage/up.sh --infra-only, or pg-stage.sh start)"
for f in "$ENV_API" "$ENV_MODELS" "$ENV_BATCH" "$ENV_TOKENS"; do [ -f "$f" ] || die "missing $f (tools/demo/gen-env.sh)"; done
mkdir -p "$DEMO/db" "$DEMO_LOGS" "$DEMO_RUN"; chmod 700 "$DEMO/db"
TS=$(date -u +%Y%m%dT%H%M%SZ)
REC=$DEMO_RUN/refresh-$TS.txt
note() { echo "$*" >> "$REC"; log "$*"; }
note "== demo refresh $TS (release $REL)"

spsql() { "$PGS" psql -At -v ON_ERROR_STOP=1 "$@"; }       # stage superuser over the 0700 socket (password parsed by pg-stage.sh)
# the stage target is asserted once: port 5434, a cluster under ~/platform
[ "$(spsql -d postgres -c 'SHOW port')" = 5434 ] || die "the stage superuser connection is not on port 5434"

# py_registry DB ARGS... : the registry CLI against the given demo database as role vin_batch
py_registry() {
  local db=$1; shift
  local dsn; dsn=$(envget "$ENV_BATCH" DATABASE_URL_BATCH) || return 2
  ( cd "$REL/models" || exit 2
    for v in $(compgen -e); do case $v in PATH|HOME|LANG|LC_ALL|USER|TMPDIR) ;; *) unset "$v" 2>/dev/null;; esac; done
    export LANG=C LC_ALL=C PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$LAB:$REL/models" DEMAND_LAB_HOME="$LAB" VIRTUAL_ENV="$VENV_MODELS"
    export VIN_DEMO=1 VIN_PLATFORM_ROLE=batch VINPRICE_WARM=0 VIN_ORACLE_URL=http://127.0.0.1:9 REGISTRY_REQUIRE_PORT=5434
    export VIN_CENTRAL_HOME="$DEMO_RUN/no-vin-central" VINCENTRAL_ENV="$DEMO_RUN/no-vin-central/absent.env" DATA_ROOT="$PLATFORM/data" DATABASE_URL_BATCH="$dsn"
    mkdir -p "$DEMO_RUN/no-vin-central"
    exec nice -n 10 "$VENV_MODELS/bin/python" -m platform_models.registry --root "$PLATFORM/data" --dbname "$db" --require-port 5434 "$@" )
}
py_registry_stage() { # verify on the STAGE database (read-only check), with the stage batch DSN
  local dsn; dsn=$(envget "$ENVDIR/stage-batch.env" DATABASE_URL_BATCH) || return 2
  ( cd "$REL/models" || exit 2
    for v in $(compgen -e); do case $v in PATH|HOME|LANG|LC_ALL|USER|TMPDIR) ;; *) unset "$v" 2>/dev/null;; esac; done
    export LANG=C LC_ALL=C PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$LAB:$REL/models" DEMAND_LAB_HOME="$LAB" VIN_STAGE=1 VIN_PLATFORM_ROLE=batch DATABASE_URL_BATCH="$dsn"
    exec nice -n 10 "$VENV_MODELS/bin/python" -m platform_models.registry --root "$PLATFORM/data" --require-port 5434 "$@" )
}

registry_on() { # DB: adopt ~/platform/data, promote the serving candidate (no CURRENT.json mirror), verify
  local db=$1 set
  py_registry "$db" adopt --lab-backend "$LAB" --json "$DEMO_RUN/adopt-$TS.json" > "$DEMO_LOGS/refresh-$TS-adopt.log" 2>&1 || { tail -8 "$DEMO_LOGS/refresh-$TS-adopt.log"; die "registry adopt failed"; }
  set=$(jq -r '.serving_candidate.snapshot_set_id' "$DEMO_RUN/adopt-$TS.json")
  note "registry: adopted into $db, serving candidate set #$set"
  if py_registry "$db" promote "$set" --lab-backend "$LAB" --platform-src "$REL/models" --no-mirror --actor demo-refresh --note "demo refresh $TS" \
       > "$DEMO_LOGS/refresh-$TS-promote.log" 2>&1; then
    note "registry: set #$set promoted to serving on $db"
  else
    tail -8 "$DEMO_LOGS/refresh-$TS-promote.log"; die "registry promote failed (see $DEMO_LOGS/refresh-$TS-promote.log)"
  fi
  py_registry "$db" verify --no-fits > "$DEMO_LOGS/refresh-$TS-verify-demo.log" 2>&1 && note "registry: verify on $db OK" || { tail -5 "$DEMO_LOGS/refresh-$TS-verify-demo.log"; die "registry verify on $db failed"; }
}

# ------------------------------------------------------------------------------------------------------------- 1 data
if [ "$SKIP_DATA" = 0 ]; then
  [ -d "$LIVE_DATA_ROOT" ] || die "live data root $LIVE_DATA_ROOT not found"
  case "$(realpath -m -- "$PLATFORM/data")" in "$(realpath -m -- "$PLATFORM")"/data) :;; *) die "refusing: the data root is not ~/platform/data";; esac
  path_in_live "$PLATFORM/data" && die "refusing: ~/platform/data resolves into a live tree"
  for d in derived vincentral reference snapshots; do
    [ -d "$LIVE_DATA_ROOT/$d" ] || die "live data root has no $d"
    n=$(nice -n 10 ionice -c3 rsync -a --itemize-changes --exclude='.*.lock' --exclude='*.lock' "$LIVE_DATA_ROOT/$d/" "$PLATFORM/data/$d/" | grep -c '^>f' || true)
    note "data: $d: $n file(s) copied or updated from live (read only on live)"
  done
  for d in checkpoints dealers migrate; do [ -e "$PLATFORM/data/$d" ] && die "$PLATFORM/data/$d must not exist"; done
  if py_registry_stage verify --no-fits > "$DEMO_LOGS/refresh-$TS-verify-stage.log" 2>&1; then note "data: registry verify (stage database): OK"
  else note "data: registry verify (stage database) reports drift or failure (not fatal for the demo; see $DEMO_LOGS/refresh-$TS-verify-stage.log)"; fi
fi

# ------------------------------------------------------------------------------------------------------------- 2 dump + 3 build
if [ "$SKIP_DB" = 0 ]; then
  if [ -z "$DUMP" ]; then
    DUMP=$DEMO/db/live-$TS.dump
    pg_isready -q -h /tmp -p 5432 -U vin -d vin_central || die "the live cluster does not accept connections"
    t=$(date +%s)
    # READ ONLY: the session is read-only by default; pg_dump only reads (its snapshot is a read-only transaction anyway)
    PGOPTIONS='-c default_transaction_read_only=on' nice -n 10 ionice -c3 pg_dump -h /tmp -p 5432 -U vin -d vin_central -Fc -Z 6 -f "$DUMP.partial" \
      || { rm -f "$DUMP.partial"; die "pg_dump of the live database failed"; }
    mv "$DUMP.partial" "$DUMP"; chmod 600 "$DUMP"
    note "dump: live vin_central -> $DUMP ($(stat -c %s "$DUMP") bytes, $(( $(date +%s) - t )) s, read only)"
    ls -1t "$DEMO"/db/live-*.dump 2>/dev/null | tail -n +4 | xargs -r rm -f    # keep the three newest dumps
  fi
  [ -s "$DUMP" ] || die "no dump at $DUMP"
  spsql -d postgres -c "DROP DATABASE IF EXISTS $DEMO_DB_NEXT WITH (FORCE)" > /dev/null || die "could not drop a leftover $DEMO_DB_NEXT"
  spsql -d postgres -c "CREATE DATABASE $DEMO_DB_NEXT OWNER vin" > /dev/null || die "createdb $DEMO_DB_NEXT failed"
  t=$(date +%s)
  pw=$(envget "$PGENV" STAGE_PG_SUPERUSER_PASSWORD) || die "no stage superuser password"
  PGPASSWORD=$pw timeout 3600 nice -n 10 pg_restore --exit-on-error -j 4 -h "$PG_SOCK" -p "$PG_PORT" -U postgres -d "$DEMO_DB_NEXT" "$DUMP" \
    > "$DEMO_LOGS/refresh-$TS-restore.log" 2>&1 || { pw=""; die "pg_restore failed (see $DEMO_LOGS/refresh-$TS-restore.log)"; }
  pw=""
  note "build: restored into $DEMO_DB_NEXT on the stage cluster in $(( $(date +%s) - t )) s ($(spsql -d "$DEMO_DB_NEXT" -c 'select count(*) from users') users, $(spsql -d "$DEMO_DB_NEXT" -c 'select count(*) from vehicles' 2>/dev/null || echo '?') vehicles)"
  # bootstrap (roles exist cluster-wide already; the files are idempotent)
  for f in roles.sql schemas.sql stage/deactivate-dev-users.sql; do
    spsql -d "$DEMO_DB_NEXT" -f "$REL/bootstrap/$f" > "$DEMO_LOGS/refresh-$TS-boot-$(basename "$f").log" 2>&1 || die "bootstrap $f failed (see $DEMO_LOGS)"
  done
  note "build: bootstrap applied (roles, schemas, @local.test users off)"
  # platform migrations as vin_core
  pw=$(envget "$PGENV" STAGE_PG_VIN_CORE_PASSWORD) || die "no vin_core password"
  ( cd "$REL/api" && unset DATABASE_URL && PGHOST=127.0.0.1 PGPORT=5434 PGUSER=vin_core PGDATABASE=$DEMO_DB_NEXT PGPASSWORD=$pw node dist/platform-db/cli.js apply ) \
    > "$DEMO_LOGS/refresh-$TS-migrate.log" 2>&1 || { pw=""; tail -5 "$DEMO_LOGS/refresh-$TS-migrate.log"; die "platform migrations failed"; }
  note "build: migrations: $(grep -c 'applied\|apply ' "$DEMO_LOGS/refresh-$TS-migrate.log") log line(s); $(tail -1 "$DEMO_LOGS/refresh-$TS-migrate.log" | cut -c1-160)"
  # sanitise
  spsql -d "$DEMO_DB_NEXT" -F ' | ' -f "$HERE/sanitise.sql" > "$DEMO_LOGS/refresh-$TS-sanitise.log" 2>&1 || { pw=""; die "sanitise failed (see $DEMO_LOGS/refresh-$TS-sanitise.log)"; }
  sed 's/^/  sanitise: /' "$DEMO_LOGS/refresh-$TS-sanitise.log" | tee -a "$REC"
  # service clients (hashes only go to the database)
  ( cd "$REL/api" && unset DATABASE_URL
    while IFS= read -r line; do case "$line" in SERVICE_TOKEN_*=*) export "${line%%=*}=${line#*=}";; esac; done < "$ENV_TOKENS"
    PGHOST=127.0.0.1 PGPORT=5434 PGUSER=vin_core PGDATABASE=$DEMO_DB_NEXT PGPASSWORD=$pw node dist/auth/service-clients.cli.js seed-from-env ) \
    > "$DEMO_LOGS/refresh-$TS-service-clients.log" 2>&1 && note "build: service clients seeded" || note "build: WARNING service clients not seeded (see $DEMO_LOGS/refresh-$TS-service-clients.log)"
  pw=""
  # checks before the swap
  [ "$(spsql -d "$DEMO_DB_NEXT" -c "SELECT count(*) FROM scrape_jobs WHERE status IN ('pending','claimed','running')")" = 0 ] || die "live scrape jobs remain in $DEMO_DB_NEXT"
  [ "$(spsql -d "$DEMO_DB_NEXT" -c "SELECT count(*) FROM app_settings a, jsonb_each(a.value) e WHERE a.key='workerSchedules' AND jsonb_typeof(e.value)='object' AND coalesce(e.value->>'enabled','false') <> 'false'")" = 0 ] || die "an enabled worker schedule remains"
  [ "$(spsql -d "$DEMO_DB_NEXT" -c "SELECT count(*) FROM users WHERE lower(email) LIKE '%@local.test' AND is_active")" = 0 ] || die "an active @local.test user remains"
  note "build: checks OK (no live scrape job, every schedule disabled, no active @local.test user; active users: $(spsql -d "$DEMO_DB_NEXT" -c 'select count(*) from users where is_active'))"
  # the registry is filled on the NEW copy before the swap, so the demo is down only for the rename and the restart
  [ "$SKIP_REG" = 0 ] && registry_on "$DEMO_DB_NEXT"

  # ----------------------------------------------------------------------------------------------------------- 4 swap
  WAS_RUNNING=""
  if sup_running; then
    WAS_RUNNING=$(supctl status 2>/dev/null | awk '$2=="RUNNING" && $1 ~ /^demo-(nest|models|estimate|batch|tailer)/ {print $1}' | tr '\n' ' ')
    [ -n "$WAS_RUNNING" ] && { supctl stop demo-nest demo-estimate demo-batch demo-tailer demo-models > /dev/null 2>&1; note "swap: stopped $WAS_RUNNING"; }
  fi
  spsql -d postgres -c "DROP DATABASE IF EXISTS ${DEMO_DB}_prev WITH (FORCE)" > /dev/null || die "could not drop ${DEMO_DB}_prev"
  if [ -n "$(spsql -d postgres -c "SELECT 1 FROM pg_database WHERE datname='$DEMO_DB'")" ]; then
    spsql -d postgres -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='$DEMO_DB'" > /dev/null
    spsql -d postgres -c "ALTER DATABASE $DEMO_DB RENAME TO ${DEMO_DB}_prev" > /dev/null || die "rename $DEMO_DB -> ${DEMO_DB}_prev failed"
  fi
  spsql -d postgres -c "ALTER DATABASE $DEMO_DB_NEXT RENAME TO $DEMO_DB" > /dev/null || die "rename $DEMO_DB_NEXT -> $DEMO_DB failed (the previous demo database is ${DEMO_DB}_prev)"
  note "swap: $DEMO_DB is the new copy (the previous one is ${DEMO_DB}_prev until the next refresh; roll back: tools/demo/rollback-db.sh)"
  printf 'refreshed_utc=%s\ndump=%s\n' "$TS" "$DUMP" > "$DEMO_RUN/demo-db.stamp"
fi

# ------------------------------------------------------------------------------------------------------------- 5 registry (data-only refresh)
# after a database build the registry was already filled on the new copy (before the swap); with --skip-db it is refreshed on the running demo database
if [ "$SKIP_REG" = 0 ] && [ "$SKIP_DB" = 1 ]; then registry_on "$DEMO_DB"; fi

# ------------------------------------------------------------------------------------------------------------- 6 restart
if [ "$RESTART" = 1 ] && [ -n "${WAS_RUNNING:-}" ]; then
  supctl start demo-models > /dev/null 2>&1; sleep 2
  supctl start demo-nest demo-estimate demo-batch demo-tailer > /dev/null 2>&1
  note "restart: $(supctl status 2>/dev/null | awk '{print $1"="$2}' | tr '\n' ' ')"
fi
note "== demo refresh done (record $REC)"

#!/usr/bin/env bash
# tools/ci/p28/scratch.sh - a SCRATCH DATABASE on the stage cluster that holds the catalogue (schemas ops and models, without data) and the registry rows of the stage database,
# so the P2.8 verification can enqueue, claim, kill and requeue jobs, fill the estimate cache and promote or roll back a pointer WITHOUT writing one row into vin_central_stage.
# RUNS ON THE GPU HOST ONLY. The data root (fits, derived, central) is the real stage data root, read-only for these tests: the registry rows name its directories.
#
#   scratch.sh create NAME [--alias]    DROP + CREATE database NAME (owner vin_core), load the catalogue, the registry rows and the queue grants;
#                                       --alias adds a second snapshot set that names the SAME directories (a pointer flip changes the set id and moves no data)
#   scratch.sh drop NAME
#   scratch.sh psql NAME [psql args]    a superuser psql on the scratch database
# Never touches vin_central_stage except to read it (pg_dump). No password is printed.
SCRIPT=p28-scratch
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
PGS=$P/tools/stage/pg-stage.sh
W=$P/scratch/p28
mkdir -p "$W"

name_ok() { [[ "$1" =~ ^p28_[a-z0-9_]{1,30}$ ]] || die "scratch database names are p28_<name> (got '$1')"; }

cmd_create() {
  local name=${1:?name} alias=0
  name_ok "$name"
  [ "${2:-}" = --alias ] && alias=1
  local spw; spw=$(envget "$ENVDIR/stage-pg.env" STAGE_PG_SUPERUSER_PASSWORD) || exit 2
  "$PGS" psql -d postgres -c "DROP DATABASE IF EXISTS $name WITH (FORCE)" -c "CREATE DATABASE $name OWNER vin_core" > /dev/null || die "could not create $name"
  ( export PGPASSWORD=$spw; pg_dump -h "$PG_SOCK" -p "$PG_PORT" -U postgres -d "$STAGE_DB" -s -n ops -n models -T ops.v_jobs -T ops.v_jobs_api ) > "$W/schema.sql" 2> "$W/schema-dump.log" || die "schema dump failed (see $W/schema-dump.log)"
  # P2.4's scrape functions in schema ops take the row type of public.scrape_jobs: the scratch database needs that one (empty) table for the catalogue to load
  ( export PGPASSWORD=$spw; pg_dump -h "$PG_SOCK" -p "$PG_PORT" -U postgres -d "$STAGE_DB" -s -t public.scrape_jobs ) > "$W/schema-pre.sql" 2>> "$W/schema-dump.log" || die "scrape_jobs dump failed"
  ( export PGPASSWORD=$spw; pg_dump -h "$PG_SOCK" -p "$PG_PORT" -U postgres -d "$STAGE_DB" -a -t models.snapshot -t models.snapshot_set -t models.pointer -t models.model_version -t ops.queue_grant ) > "$W/data.sql" 2>> "$W/schema-dump.log" || die "data dump failed"
  spw=""
  "$PGS" psql -d "$name" -v ON_ERROR_STOP=1 -f "$W/schema-pre.sql" > "$W/schema-pre-load.log" 2>&1 || { tail -5 "$W/schema-pre-load.log"; die "scrape_jobs load failed"; }
  "$PGS" psql -d "$name" -v ON_ERROR_STOP=1 -f "$W/schema.sql" > "$W/schema-load.log" 2>&1 || { tail -5 "$W/schema-load.log"; die "schema load failed"; }
  "$PGS" psql -d "$name" -v ON_ERROR_STOP=1 -f "$W/data.sql" > "$W/data-load.log" 2>&1 || { tail -5 "$W/data-load.log"; die "data load failed"; }
  "$PGS" psql -d "$name" -v ON_ERROR_STOP=1 > "$W/seq.log" 2>&1 <<'SQL' || die "sequence reset failed"
SELECT setval(pg_get_serial_sequence('models.snapshot', 'id'), (SELECT max(id) FROM models.snapshot));
SELECT setval(pg_get_serial_sequence('models.snapshot_set', 'id'), (SELECT max(id) FROM models.snapshot_set));
SQL
  if [ "$alias" = 1 ]; then
    "$PGS" psql -d "$name" -v ON_ERROR_STOP=1 > "$W/alias.log" 2>&1 <<'SQL' || die "alias set failed"
INSERT INTO models.snapshot (kind, label, rel_path, sha256, n_files, bytes, row_signature, manifest, data_date, status, created_at)
  SELECT s.kind, 'p28-alias-' || s.label, s.rel_path, s.sha256, s.n_files, s.bytes, s.row_signature, s.manifest, s.data_date, s.status, s.created_at
    FROM models.snapshot s WHERE s.id = (SELECT derived_id FROM models.snapshot_set WHERE id = (SELECT snapshot_set_id FROM models.pointer WHERE name = 'serving'));
INSERT INTO models.snapshot_set (warehouse_id, central_id, derived_id, reference_hash, status, note)
  SELECT warehouse_id, central_id, (SELECT id FROM models.snapshot WHERE label LIKE 'p28-alias-%'), reference_hash, 'candidate', 'p28 scratch: same directories, another set id'
    FROM models.snapshot_set WHERE id = (SELECT snapshot_set_id FROM models.pointer WHERE name = 'serving');
SQL
  fi
  echo "scratch database $name ready: $("$PGS" psql -d "$name" -At -c "select count(*) || ' sets, ' || (select count(*) from models.model_version) || ' fits, serving set ' || (select snapshot_set_id from models.pointer where name = 'serving')" 2>&1 | tail -1)"
}

cmd_drop() {
  local name=${1:?name}
  name_ok "$name"
  "$PGS" psql -d postgres -c "DROP DATABASE IF EXISTS $name WITH (FORCE)" > /dev/null && echo "scratch database $name dropped"
}

case "${1:-}" in
  create) shift; cmd_create "$@";;
  drop) shift; cmd_drop "$@";;
  psql) shift; n=${1:?name}; shift; name_ok "$n"; "$PGS" psql -d "$n" "$@";;
  *) sed -n '2,13p' "$0"; exit 2;;
esac

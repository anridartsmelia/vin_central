-- deploy/db/bootstrap/schemas.sql   (P1.1; DBA-run, per database, idempotent)
--
-- Creates the schemas ops and models (owner vin_core), the schema-level grants, and the default privileges that make the
-- role isolation hold for every table, sequence and function the Nest runner creates later. Run by a superuser (or the
-- database owner with CREATEROLE rights) CONNECTED TO THE TARGET DATABASE, after roles.sql:
--
--     psql -X -v ON_ERROR_STOP=1 -d <database> -f schemas.sql
--
-- It does not need the legacy tables to exist (table-level grants on the old tables are in the migration
-- ops/0006_legacy_table_grants.sql, which runs after the TypeORM migrations). It makes no change the old stack can notice:
-- it adds two schemas, grants to the new roles, and revokes nothing from PUBLIC except on the NEW schemas.
-- Table, view and sequence ownership of the existing tables is untouched (P6.1).
--
-- Contract of the privileges (verified by apps/backend/src/platform-db/test/ops.db.test.js on the stage cluster):
--   schema ops     vin_core owns. vin_models / vin_batch: USAGE only, no table privileges at all; they reach ops through the
--                  SECURITY DEFINER functions (enqueue, claim, heartbeat, complete, fail, cancel, job_status, worker_beat).
--   schema models  vin_core owns (DDL only through the Nest runner). vin_models: SELECT everywhere, write only the caches and run
--                  records (granted by the migrations). vin_batch: SELECT/INSERT/UPDATE/DELETE everywhere.
--   schema public  vin_core: USAGE and CREATE (views and indexes of P1.2). vin_models / vin_batch: USAGE only; table and view
--                  privileges are granted one object at a time (never on users, spend_events, ai_assessments, carfax_reports, ...).
--   functions      EXECUTE is revoked from PUBLIC for everything vin_core creates, then granted by name.
\set ON_ERROR_STOP on

DO $schemas$
BEGIN
  -- the database name differs per environment (vin_central, vin_central_stage), so it is taken from the connection
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO vin_core, vin_models, vin_batch, vin_backup', current_database());
  -- Phase 1 review fix: PUBLIC used to hold CONNECT and TEMPORARY (`=Tc/vin`), so vin_models could create temporary tables. TEMPORARY is
  -- now granted by name (the Nest API and the batch jobs; the owner 'vin' keeps its own). CONNECT stays with PUBLIC until P6.1, which
  -- revokes it together with the pg_hba hardening after checking every login role of the cluster (a role this file does not know
  -- about would otherwise lose access to a live database).
  EXECUTE format('REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('GRANT TEMPORARY ON DATABASE %I TO vin_core, vin_batch', current_database());

  -- the owner of the new schemas is vin_core, also when a previous run created them under another owner
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = 'ops') THEN
    CREATE SCHEMA ops AUTHORIZATION vin_core;
  ELSE
    ALTER SCHEMA ops OWNER TO vin_core;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = 'models') THEN
    CREATE SCHEMA models AUTHORIZATION vin_core;
  ELSE
    ALTER SCHEMA models OWNER TO vin_core;
  END IF;
END
$schemas$;

COMMENT ON SCHEMA ops    IS 'Platform operations: job queue, audit log, service clients, migration ledger, contract versions (owner vin_core, P1.1)';
COMMENT ON SCHEMA models IS 'Model registry and precomputed results, tagged with snapshot_set_id (owner vin_core, written by vin_models and vin_batch, P1.1)';

-- schema-level privileges
REVOKE ALL ON SCHEMA ops    FROM PUBLIC;
REVOKE ALL ON SCHEMA models FROM PUBLIC;
GRANT USAGE ON SCHEMA ops    TO vin_models, vin_batch;
GRANT USAGE ON SCHEMA models TO vin_models, vin_batch;
-- public: vin_core builds views and indexes there; the other roles only see the schema (object grants come one by one)
GRANT USAGE, CREATE ON SCHEMA public TO vin_core;
GRANT USAGE ON SCHEMA public TO vin_models, vin_batch;

-- Default privileges for objects CREATED BY vin_core (the runner):
--   functions: nobody by default (a SECURITY DEFINER function must never be callable by PUBLIC by accident)
ALTER DEFAULT PRIVILEGES FOR ROLE vin_core REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
--   models tables: vin_models reads, vin_batch reads and writes; sequences are for vin_batch (identity columns)
ALTER DEFAULT PRIVILEGES FOR ROLE vin_core IN SCHEMA models GRANT SELECT ON TABLES TO vin_models;
ALTER DEFAULT PRIVILEGES FOR ROLE vin_core IN SCHEMA models GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO vin_batch;
ALTER DEFAULT PRIVILEGES FOR ROLE vin_core IN SCHEMA models GRANT USAGE, SELECT ON SEQUENCES TO vin_batch;
--   ops tables: no default grants at all (ops is reached only through functions)

SELECT n.nspname AS schema, pg_catalog.pg_get_userbyid(n.nspowner) AS owner, n.nspacl::text AS acl
  FROM pg_catalog.pg_namespace n WHERE n.nspname IN ('ops', 'models', 'public') ORDER BY 1;

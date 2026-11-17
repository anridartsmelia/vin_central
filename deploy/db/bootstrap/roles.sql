-- deploy/db/bootstrap/roles.sql   (P1.1; DBA-run, cluster-global, idempotent, NO PASSWORDS)
--
-- Creates the four platform roles (plan section 5). Run ONCE PER CLUSTER by a superuser or a role with CREATEROLE, connected to
-- any database of that cluster (psql -X -v ON_ERROR_STOP=1 -f roles.sql). Safe to re-run: existing roles keep their passwords
-- and their login state; only the "no dangerous attribute" flags are re-asserted.
--
--   vin_core    owns the ops and models schemas, runs the Nest migration runner (MigrationsService), is the Nest API's database role
--   vin_models  the Python API and the estimate workers: claims jobs through the SECURITY DEFINER functions of schema ops,
--               reads and writes the model caches, reads public VIEWS only (never users, spend_events, ai_assessments, ...)
--   vin_batch   batch and gpu workers: read/write models and the dealers tables, SELECT on the lot tables and public views
--   vin_backup  read-only dump (pg_read_all_data); cannot write anything
--
-- The roles are created LOGIN with NO password. With scram-sha-256 on every hba line a role without a password cannot
-- authenticate at all, so a freshly created role is unusable until the password is set out of band (the DBA, or on stage
-- tools/stage/pg-stage.sh passwords, which reads the mode-600 env file). A password never appears in this file or in a log.
--
-- 'vin' is the legacy shared owner of the existing tables (and of the dealers exporter's tables). Table ownership is NOT
-- transferred before P6.1 (the old exporter would break on rollback), so vin_core is made a MEMBER of vin: that is what lets the
-- Nest runner run the legacy TypeORM migrations, create indexes (P1.2) and alter scrape_jobs (P2.4) on tables owned by vin.
-- vin_models, vin_batch and vin_backup are NOT members of anything but pg_read_all_data (vin_backup).
-- P6.1 moves ownership to vin_core / vin_batch and drops this membership.

\set ON_ERROR_STOP on

DO $roles$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['vin_core', 'vin_models', 'vin_batch', 'vin_backup'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = r) THEN
      EXECUTE format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT', r);
      RAISE NOTICE 'role % created (no password: set it out of band)', r;
    ELSE
      EXECUTE format('ALTER ROLE %I NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS', r);
    END IF;
  END LOOP;

  -- read-only dump role (PostgreSQL 14+): SELECT on every table and view, USAGE on every schema, no write of any kind
  IF NOT pg_catalog.pg_has_role('vin_backup', 'pg_read_all_data', 'MEMBER') THEN
    GRANT pg_read_all_data TO vin_backup;
  END IF;

  -- the legacy owner: only where it exists (a managed cluster may name it differently; then the DBA adapts this line)
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'vin')
     AND NOT pg_catalog.pg_has_role('vin_core', 'vin', 'MEMBER') THEN
    GRANT vin TO vin_core;
  END IF;
END
$roles$;

-- Phase 1 review fix: no platform role had a connection limit or any timeout, so one runaway query, an idle transaction holding locks,
-- or a connection leak could starve the database for everyone. These are defaults for a new session of the role (existing sessions keep
-- theirs); a DBA tunes the numbers to the real load, a batch job that needs longer says so itself (SET statement_timeout in its session).
--   vin_core    the Nest API and the migration runner. 5 min: an index build on today's tables takes seconds; no lock_timeout here, the
--               runner has its own advisory-lock timeout (MIGRATE_LOCK_TIMEOUT_MS)
--   vin_models  the Python API and the estimate workers: requests are short. 30 s statements, 60 s idle in a transaction, 10 s lock wait
--   vin_batch   freeze, backtest and adoption jobs: statements may run long; 30 min, 15 min idle in a transaction, 60 s lock wait
--   vin_backup  pg_dump: COPY statements run as long as the dump does, and with -j the leader's connection sits idle inside its snapshot
--               transaction for the whole dump, so neither timeout is set; a dump with -j 4 holds 5 connections (limit 8)
ALTER ROLE vin_core   CONNECTION LIMIT 40;
ALTER ROLE vin_models CONNECTION LIMIT 40;
ALTER ROLE vin_batch  CONNECTION LIMIT 40;
ALTER ROLE vin_backup CONNECTION LIMIT 8;
ALTER ROLE vin_core   SET statement_timeout = '5min';
ALTER ROLE vin_core   SET idle_in_transaction_session_timeout = '5min';
ALTER ROLE vin_models SET statement_timeout = '30s';
ALTER ROLE vin_models SET idle_in_transaction_session_timeout = '60s';
ALTER ROLE vin_models SET lock_timeout = '10s';
ALTER ROLE vin_batch  SET statement_timeout = '30min';
ALTER ROLE vin_batch  SET idle_in_transaction_session_timeout = '15min';
ALTER ROLE vin_batch  SET lock_timeout = '60s';

-- what was created (names and flags only)
SELECT rolname, rolcanlogin AS login, rolsuper AS super, rolcreaterole AS createrole, rolcreatedb AS createdb,
       rolreplication AS replication, rolbypassrls AS bypassrls, (rolpassword IS NOT NULL) AS has_password, rolconnlimit AS conn_limit
  FROM pg_catalog.pg_roles
 WHERE rolname IN ('vin', 'vin_core', 'vin_models', 'vin_batch', 'vin_backup')
 ORDER BY rolname;

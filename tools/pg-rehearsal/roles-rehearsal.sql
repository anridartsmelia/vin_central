-- tools/pg-rehearsal/roles-rehearsal.sql - the four application roles as P5.0 creates them, for the AUTHENTICATION rehearsal.
-- This is NOT deploy/db/bootstrap/roles.sql (that is P1.1's file and owns the real grants). The grants here are the smallest set that lets
-- each role connect, do the one thing its service does, and be refused the tables the plan says it must never read. Passwords are set by
-- the orchestrator from mode-600 files (never in a file that is committed). Runs on the SCRATCH cluster only, as the superuser.
\set ON_ERROR_STOP on
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['vin_core', 'vin_models', 'vin_batch', 'vin_backup'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION', r);
    END IF;
  END LOOP;
END $$;
GRANT CONNECT ON DATABASE vin_central TO vin_core, vin_models, vin_batch, vin_backup;
\connect vin_central
GRANT USAGE ON SCHEMA public TO vin_core, vin_models, vin_batch, vin_backup;
-- vin_core: the Nest API (reads and writes the application tables)
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO vin_core;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO vin_core;
-- vin_models, vin_batch: read-only on the vehicle tables; never users, spend_events or ai_assessments
GRANT SELECT ON public.vehicles, public.vehicle_attributes TO vin_models, vin_batch;
-- vin_backup: read everything, change nothing (PostgreSQL 14+)
GRANT pg_read_all_data TO vin_backup;

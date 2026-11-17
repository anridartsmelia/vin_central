-- tools/ci/p12/rollback-public.sql (P1.2) - removes everything the public/ migrations added, and the ledger rows, on ONE database.
-- Run as vin_core (or a superuser after SET ROLE vin_core):  psql -X -v ON_ERROR_STOP=1 -d <database> -f rollback-public.sql
-- Touches no legacy table, row, constraint or existing index: the migrations only added the objects below. The legacy tables keep their
-- data; the old stack never used any of these objects. The contract row is removed so that nothing asserts a contract that is gone.
-- After it, `node dist/platform-db/cli.js apply` re-applies the five public files from the ledger gap (tested by tools/ci/P1.2.sh).
-- DROP INDEX CONCURRENTLY cannot run inside a transaction, so this script is NOT run with psql -1.
DROP VIEW IF EXISTS public.v_open_lots;
DROP VIEW IF EXISTS public.v_lots;
DROP VIEW IF EXISTS public.v_vehicle_profile_v1;
DROP VIEW IF EXISTS public.v_source_trust_diff_v1;
DROP VIEW IF EXISTS public.v_source_trust_v1;
DROP TABLE IF EXISTS public.source_trust;
DROP FUNCTION IF EXISTS public.iaai_auction_at(text, timestamp);
DROP FUNCTION IF EXISTS public.copart_sale_at(text);
DROP INDEX CONCURRENTLY IF EXISTS public.ix_vehicles_upper_vin;
DROP INDEX CONCURRENTLY IF EXISTS public.ix_vehicle_attributes_upper_vin;
DROP INDEX CONCURRENTLY IF EXISTS public.ix_copart_lots_upper_vin;
DROP INDEX CONCURRENTLY IF EXISTS public.ix_iaai_lots_upper_vin;
DELETE FROM ops.contract WHERE name = 'public';
DELETE FROM ops.schema_migrations WHERE "schema" = 'public' AND kind <> 'baseline';

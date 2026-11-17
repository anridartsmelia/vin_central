-- deploy/db/bootstrap/stage/rollback-stage.sql   (P1.1, STAGE ONLY; NOT run by any script)
-- Removes everything P1.1 added to the STAGE cluster, as the stage superuser:
--     ~/platform/tools/stage/pg-stage.sh psql -d vin_central_stage -v ON_ERROR_STOP=1 -f rollback-stage.sql
-- The legacy tables, their data and their owner 'vin' are untouched. The dev-user deactivation is deliberately NOT undone.
-- The simpler alternative is a rebuild: pg-stage.sh restore --rebuild (drops ONLY vin_central_stage on the stage cluster), then
-- pg-stage.sh sanitise. Either way the stage API's DSNs (vin_core, vin_models, vin_batch) stop working until the bootstrap runs again.
-- Dropping a role needs it to own nothing and hold no grant in ANY database of the cluster: drop the scratch databases first
-- (p11_scratch is created and dropped by tools/ci/P1.1.sh).
\set ON_ERROR_STOP on
DROP SCHEMA IF EXISTS models CASCADE;
DROP SCHEMA IF EXISTS ops CASCADE;
DROP OWNED BY vin_models, vin_batch, vin_backup, vin_core CASCADE;   -- grants on public tables, default privileges, CONNECT
DROP ROLE IF EXISTS vin_models, vin_batch, vin_backup, vin_core;
SELECT rolname FROM pg_roles WHERE rolname LIKE 'vin%' ORDER BY 1;

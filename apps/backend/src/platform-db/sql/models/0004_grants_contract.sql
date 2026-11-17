-- models/0004_grants_contract.sql (P1.1)
-- Privileges of the worker roles on schema models, stated explicitly (the default privileges set by deploy/db/bootstrap/schemas.sql
-- make future tables follow the same rule; these statements make this migration correct on a database where the defaults were not
-- set, and are idempotent):
--   vin_models  SELECT on everything; INSERT, UPDATE, DELETE only on the estimate cache; INSERT, UPDATE on run and INSERT on
--               run_event (estimate workers report progress)
--   vin_batch   SELECT, INSERT, UPDATE, DELETE on everything, and the identity sequences
-- Then contract 'models' version 1 (written last in the domain).
GRANT SELECT ON ALL TABLES IN SCHEMA models TO vin_models;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA models TO vin_batch;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA models TO vin_batch;

GRANT INSERT, UPDATE, DELETE ON models.estimate_cache TO vin_models;
GRANT INSERT, UPDATE ON models.run TO vin_models;
GRANT INSERT ON models.run_event TO vin_models;
GRANT USAGE ON SEQUENCE models.run_id_seq, models.run_event_id_seq TO vin_models;

INSERT INTO ops.contract (name, version, description)
VALUES ('models', 1, 'registry (snapshot, snapshot_set, pointer, model_version, run, run_event), precompute (unit_catalog, vehicle_unit, unit_forecast, emerging, outcomes, leaderboard_summary), estimate_cache')
ON CONFLICT (name) DO UPDATE
   SET version = GREATEST(ops.contract.version, EXCLUDED.version), description = EXCLUDED.description,
       updated_at = now(), updated_by = session_user
 WHERE ops.contract.version < EXCLUDED.version OR ops.contract.description IS DISTINCT FROM EXCLUDED.description;

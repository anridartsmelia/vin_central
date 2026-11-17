-- models/0006_contract_v2.sql (P1.1, Phase 1 review fix)
-- Contract 'models' version 2 = version 1 plus the pointer gate of 0005: the serving pointer and the status of a snapshot_set move only
-- through models.promote_set / models.rollback_pointer. The registry tool (apps/models/platform_models/registry) of this release needs
-- version 2: an older database has no such functions and vin_batch cannot write the pointer, so the old tool would fail on its first write.
-- Written LAST in the models domain; never lowered.
INSERT INTO ops.contract (name, version, description)
VALUES ('models', 2, 'registry (snapshot, snapshot_set, pointer moved only by promote_set/rollback_pointer, model_version, run, run_event), precompute (unit_catalog, vehicle_unit, unit_forecast, emerging, outcomes, leaderboard_summary), estimate_cache')
ON CONFLICT (name) DO UPDATE
   SET version = GREATEST(ops.contract.version, EXCLUDED.version), description = EXCLUDED.description,
       updated_at = now(), updated_by = session_user
 WHERE ops.contract.version < EXCLUDED.version OR ops.contract.description IS DISTINCT FROM EXCLUDED.description;

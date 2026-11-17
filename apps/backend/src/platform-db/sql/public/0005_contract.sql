-- public/0005_contract.sql (P1.2)
-- Contract 'public' version 1 = source_trust and its two views, the lot time functions, v_vehicle_profile_v1, v_lots, v_open_lots and the
-- upper(vin) indexes exist and are granted to vin_models and vin_batch. Written LAST in the public domain; never lowered.
-- Services that read the core data through the views assert it at boot (REQUIRED_CONTRACTS: P2.2 adds {public: 1}).
INSERT INTO ops.contract (name, version, description)
VALUES ('public', 1, 'source_trust (+ v_source_trust_v1, v_source_trust_diff_v1), v_vehicle_profile_v1, v_lots, v_open_lots, lot time functions, upper(vin) indexes')
ON CONFLICT (name) DO UPDATE
   SET version = GREATEST(ops.contract.version, EXCLUDED.version), description = EXCLUDED.description,
       updated_at = now(), updated_by = session_user
 WHERE ops.contract.version < EXCLUDED.version OR ops.contract.description IS DISTINCT FROM EXCLUDED.description;

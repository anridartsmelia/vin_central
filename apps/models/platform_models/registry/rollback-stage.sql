-- apps/models/platform_models/registry/rollback-stage.sql (P1.3)
-- Undo what P1.3 wrote on the STAGE database: the registry rows (snapshots, sets, fits) and the pointer. Nothing else: the schema
-- (P1.1), the legacy tables and the data files are untouched; the registered directories on disk are not read or changed.
--
--   as the cluster superuser, stage only:   ~/platform/tools/stage/pg-stage.sh psql -d vin_central_stage -f rollback-stage.sql
--   then remove the file mirror:            rm -f ~/platform/data/CURRENT.json
--
-- Re-running `python -m platform_models.registry adopt` afterwards registers everything again (set #1 again, because the identity
-- sequences are restarted here). models.run and models.run_event, written by later packages, are not touched.
BEGIN;
DELETE FROM models.pointer;
DELETE FROM models.model_version;
DELETE FROM models.snapshot_set;      -- cascades to the precompute tables (empty at P1.3)
DELETE FROM models.snapshot;
ALTER SEQUENCE models.snapshot_id_seq RESTART;
ALTER SEQUENCE models.snapshot_set_id_seq RESTART;
ALTER SEQUENCE models.model_version_id_seq RESTART;
COMMIT;

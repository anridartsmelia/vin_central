-- ops/0201_vin_report_lease.sql (security re-probe, MAJOR: "starting any API replica marks every running report as interrupted")
-- Number range ops 0200-0299 (Phase 3). Additive and re-executable on its own.
--
-- The report runner is in-process: the replica that accepted a report runs it. Until this file, a replica marked EVERY queued or
-- running report failed(interrupted) when it started, including reports another replica was still running. Now each replica that
-- holds a report (queued in its memory or running) renews a lease on the row every REPORT_HEARTBEAT_SECONDS (default 15):
--   runner_id     a random id of the API process that holds the report (no host name, no address)
--   heartbeat_at  the last renewal
-- Recovery (at boot and every minute on every replica) ends only rows whose lease has expired: COALESCE(heartbeat_at, started_at,
-- created_at) older than REPORT_LEASE_SECONDS (default 90). It never re-runs a module, so a paid step is never repeated automatically.
ALTER TABLE ops.vin_report ADD COLUMN IF NOT EXISTS runner_id    text;
ALTER TABLE ops.vin_report ADD COLUMN IF NOT EXISTS heartbeat_at timestamptz;
COMMENT ON COLUMN ops.vin_report.runner_id IS 'Random id of the API process holding the report (queued or running); NULL once finished or before the lease migration.';
COMMENT ON COLUMN ops.vin_report.heartbeat_at IS 'Last lease renewal by runner_id. Recovery ends a queued/running report only when this (or started_at/created_at) is older than the lease.';
CREATE INDEX IF NOT EXISTS vin_report_active_idx ON ops.vin_report (status) WHERE status IN ('queued', 'running');

-- Written LAST.
INSERT INTO ops.contract (name, version, description)
VALUES ('reports', 2, 'ops.vin_report (VIN report runs, 90-day retention; runner lease: runner_id, heartbeat_at)')
ON CONFLICT (name) DO UPDATE
   SET version = GREATEST(ops.contract.version, EXCLUDED.version), description = EXCLUDED.description,
       updated_at = now(), updated_by = session_user
 WHERE ops.contract.version < EXCLUDED.version OR ops.contract.description IS DISTINCT FROM EXCLUDED.description;

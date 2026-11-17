-- ops/0200_vin_report.sql (Phase 3, the VIN report: docs/contracts/vin-report.md section 2.5)
-- Number range ops 0200-0299 (Phase 3). Additive and re-executable on its own.
--
-- ops.vin_report: one row per report run (one VIN, the ticked modules, one server-side run, one document). Written and read by the
--   Nest API (vin_core) only; the Python role and the batch role have no access (nothing is granted, ops/0006 pattern).
--   results are stored masked at the creator's role (D7) and capped at 2 MB by the API (photos and the CarFax PDF by link).
--   Retention: 90 days (expires_at); the API's daily job reports.purge deletes expired rows. Nothing else deletes a report.
CREATE TABLE IF NOT EXISTS ops.vin_report (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  vin                 text        NOT NULL CHECK (vin ~ '^[A-Z0-9]{6,17}$'),
  created_by_id       integer     NOT NULL,
  created_by          text        NOT NULL,
  created_role        text        NOT NULL CHECK (created_role IN ('expert', 'admin', 'superadmin')),
  modules             text[]      NOT NULL,
  params              jsonb       NOT NULL,
  idem_key            text        NOT NULL,
  status              text        NOT NULL DEFAULT 'queued'
                      CHECK (status IN ('queued', 'running', 'done', 'partial', 'failed', 'cancelled')),
  module_state        jsonb       NOT NULL DEFAULT '{}'::jsonb,
  results             jsonb       NOT NULL DEFAULT '{}'::jsonb,
  summary             jsonb,
  as_of               date        NOT NULL,
  snapshot_set_id     text,
  spend_cents         integer     NOT NULL DEFAULT 0,
  created_at          timestamptz NOT NULL DEFAULT now(),
  started_at          timestamptz,
  finished_at         timestamptz,
  cancel_requested_at timestamptz,
  expires_at          timestamptz NOT NULL DEFAULT now() + interval '90 days'
);
COMMENT ON TABLE ops.vin_report IS 'VIN reports (vin-report.md): ticked modules, per-module state, results masked at the creator''s role, summary. 90-day retention (reports.purge).';
CREATE INDEX IF NOT EXISTS vin_report_owner_idx  ON ops.vin_report (created_by_id, created_at DESC);
CREATE INDEX IF NOT EXISTS vin_report_idem_idx   ON ops.vin_report (idem_key, created_at DESC);
CREATE INDEX IF NOT EXISTS vin_report_vin_idx    ON ops.vin_report (vin, created_at DESC);
CREATE INDEX IF NOT EXISTS vin_report_expiry_idx ON ops.vin_report (expires_at);
REVOKE ALL ON ops.vin_report FROM PUBLIC;

-- Written LAST.
INSERT INTO ops.contract (name, version, description)
VALUES ('reports', 1, 'ops.vin_report (VIN report runs, 90-day retention)')
ON CONFLICT (name) DO UPDATE
   SET version = GREATEST(ops.contract.version, EXCLUDED.version), description = EXCLUDED.description,
       updated_at = now(), updated_by = session_user
 WHERE ops.contract.version < EXCLUDED.version OR ops.contract.description IS DISTINCT FROM EXCLUDED.description;

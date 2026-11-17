-- ops/0010_v_jobs_public_id_contract.sql (P1.1, Phase 1 review fix)
-- ops.v_jobs UNIONs ops.job.id with scrape_jobs.id::bigint. The two id sequences are independent (on a fresh database both start at 1),
-- so `id` alone is ambiguous, yet the API contract has ONE opaque job id and GET /api/jobs/{id} (docs/contracts/jobs-202.md).
-- ops.v_jobs_api is the view the API reads: the same rows with public_id in front, 'j<id>' for a row of ops.job and 's<id>' for a legacy
-- scrape job. Nest resolves the prefix to the origin and the numeric id; an id without a valid prefix is a 404.
-- ops.v_jobs itself is NOT changed: ops/0005_v_jobs.sql must stay re-executable on its own (CREATE OR REPLACE VIEW cannot drop the
-- column this file would otherwise append), and P2.4 replaces ops.v_jobs in its own file (append columns at the end; v_jobs_api follows
-- by re-running its CREATE OR REPLACE in the same file, because `v.*` is expanded when the view is created).
CREATE OR REPLACE VIEW ops.v_jobs_api AS
  SELECT (CASE v.origin WHEN 'platform' THEN 'j' ELSE 's' END || v.id::text) AS public_id, v.*
    FROM ops.v_jobs v;
COMMENT ON VIEW ops.v_jobs_api IS 'ops.v_jobs with public_id, the opaque job id of the API (j<id> for ops.job, s<id> for scrape_jobs); id alone is NOT unique across origins. Read by the Nest API (vin_core); never exposes a lease token.';

-- The scope spelling of docs/contracts/identity-assertion.md section 3 (the comment of 0003 said worker.claim, jobs.enqueue).
COMMENT ON COLUMN ops.service_client.scopes IS 'Service scopes the token may use: worker:claim, internal:spend, internal:profile (colon spelling, docs/contracts/identity-assertion.md section 3).';

-- Contract 'ops' version 2 = everything of version 1 plus the Phase 1 review fixes of 0008 to 0010 (granted capabilities, size limits,
-- worker name ownership, creator-scoped cancel and status, audit_log guard and prune, v_jobs_api with public_id). Written LAST in the ops domain.
INSERT INTO ops.contract (name, version, description)
VALUES ('ops', 2, 'job queue with granted capabilities, size limits and creator-scoped cancel/status; audit_log guard and prune; service_client; v_jobs and v_jobs_api (public_id)')
ON CONFLICT (name) DO UPDATE
   SET version = GREATEST(ops.contract.version, EXCLUDED.version), description = EXCLUDED.description,
       updated_at = now(), updated_by = session_user
 WHERE ops.contract.version < EXCLUDED.version OR ops.contract.description IS DISTINCT FROM EXCLUDED.description;

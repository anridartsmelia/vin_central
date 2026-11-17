-- ops/0005_v_jobs.sql (P1.1)
-- ops.v_jobs = the legacy scrape_jobs UNION the new ops.job, one status vocabulary, for GET /api/jobs and the Ops screen (P2.3,
-- P2.4). No lease token, no secrets. scrape_jobs keeps its own claim path until P6.5; its statuses are mapped:
--   pending -> queued, claimed and running -> running, success -> succeeded, error -> failed, cancelled -> cancelled.
-- Assumes the legacy schema exists (the TypeORM migrations run before this runner; the runner refuses otherwise).
-- scrape_jobs.created_at is a timestamp WITHOUT time zone written by now() in the session zone; it is read back in the same zone.
-- P2.4 adds queue and capabilities columns to scrape_jobs and replaces this view in ops/0100_*.
CREATE OR REPLACE VIEW ops.v_jobs AS
  SELECT 'platform'::text       AS origin,
         j.id                   AS id,
         j.kind                 AS kind,
         j.queue                AS queue,
         j.status               AS status,
         j.attempts             AS attempts,
         j.max_attempts         AS max_attempts,
         j.priority             AS priority,
         j.dedupe_key           AS dedupe_key,
         j.capabilities         AS capabilities,
         j.requested_by::text   AS requested_by,
         j.lease_owner::text    AS worker,
         j.error                AS message,
         j.payload              AS args,
         j.result               AS result,
         j.progress             AS progress,
         j.run_after            AS run_after,
         j.created_at           AS created_at,
         j.started_at           AS started_at,
         j.finished_at          AS finished_at
    FROM ops.job j
  UNION ALL
  SELECT 'scrape'::text,
         s.id::bigint,
         ('scrape.' || s.source)::text,
         'scrape'::text,
         (CASE s.status WHEN 'pending' THEN 'queued' WHEN 'claimed' THEN 'running' WHEN 'running' THEN 'running'
                        WHEN 'success' THEN 'succeeded' WHEN 'error' THEN 'failed' WHEN 'cancelled' THEN 'cancelled'
                        ELSE s.status::text END)::text,
         0,
         1,
         0,
         NULL::text,
         '{}'::text[],
         s.requested_by::text,
         s.worker_id::text,
         s.message,
         s.args,
         s.result,
         NULL::jsonb,
         s.created_at::timestamptz,
         s.created_at::timestamptz,
         s.claimed_at,
         s.finished_at
    FROM public.scrape_jobs s;
COMMENT ON VIEW ops.v_jobs IS 'scrape_jobs UNION ops.job with one status vocabulary. Read by the Nest API (vin_core); never exposes a lease token.';

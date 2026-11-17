-- tools/ci/p24/rollback-0100.sql - undo ops/0100_jobs_scheduler.sql (P2.4). Run as vin_core (or a superuser) against the database that
-- has it. Everything the migration added is removed; nothing it did not add is touched. The legacy rows of scrape_jobs keep every value
-- they had (the dropped columns held only the new bookkeeping: lease, attempts, capabilities, dedupe key).
--
--   psql -v ON_ERROR_STOP=1 -f rollback-0100.sql        (the stage rollback note says how to connect)
--
-- Afterwards the runner sees 0100 as not applied: `node dist/platform-db/cli.js apply` applies it again. The worker API of this release
-- needs these objects: roll the release back first (or WORKER_TOKEN_LEGACY and the old claim path are all that is left), then this file.
-- Tested on a scratch database by tools/ci/P2.4.sh (step 7), including a second apply afterwards.
BEGIN;
DROP VIEW IF EXISTS ops.v_jobs_detail;
DROP FUNCTION IF EXISTS ops.scrape_reap(integer);
DROP FUNCTION IF EXISTS ops.scrape_cancel(integer, text);
DROP FUNCTION IF EXISTS ops.scrape_complete(integer, text, uuid, boolean, text, jsonb);
DROP FUNCTION IF EXISTS ops.scrape_release(integer, text, uuid, text);
DROP FUNCTION IF EXISTS ops.scrape_holds(integer, text, uuid);
DROP FUNCTION IF EXISTS ops.scrape_running(integer, text, uuid);
DROP FUNCTION IF EXISTS ops.scrape_heartbeat(integer, text, uuid, integer);
DROP FUNCTION IF EXISTS ops.scrape_claim(text, text[], integer, text);
DROP FUNCTION IF EXISTS ops.scrape_enqueue(text, jsonb, text, text, text, integer);
DROP FUNCTION IF EXISTS ops.scrape_capabilities(text);
DROP TABLE IF EXISTS ops.pipeline_step;
DROP TABLE IF EXISTS ops.pipeline_run;
DROP TABLE IF EXISTS ops.scheduler_state;
DROP INDEX IF EXISTS public.scrape_jobs_dedupe_live;
DROP INDEX IF EXISTS public.scrape_jobs_claim;
DROP INDEX IF EXISTS public.scrape_jobs_lease;
ALTER TABLE public.scrape_jobs
  DROP COLUMN IF EXISTS queue,
  DROP COLUMN IF EXISTS capabilities,
  DROP COLUMN IF EXISTS dedupe_key,
  DROP COLUMN IF EXISTS attempts,
  DROP COLUMN IF EXISTS max_attempts,
  DROP COLUMN IF EXISTS run_after,
  DROP COLUMN IF EXISTS lease_token,
  DROP COLUMN IF EXISTS lease_expires_at,
  DROP COLUMN IF EXISTS last_heartbeat_at,
  DROP COLUMN IF EXISTS cancel_requested;
DELETE FROM ops.contract WHERE name = 'jobs';
DELETE FROM ops.schema_migrations WHERE schema = 'ops' AND id = '0100_jobs_scheduler';
COMMIT;

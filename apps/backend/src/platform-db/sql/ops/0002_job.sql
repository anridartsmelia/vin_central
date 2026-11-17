-- ops/0002_job.sql (P1.1)
-- The durable job queue: ops.job (one row per unit of work), ops.job_event (what happened to it), ops.worker_heartbeat
-- (which worker is alive and what it holds) and ops.queue_grant (which database role may enqueue to / claim from which queue).
-- The queue is driven ONLY through the SECURITY DEFINER functions of 0004_job_functions.sql; vin_models and vin_batch have no
-- table privilege on ops at all.
--
-- status:  queued -> running -> succeeded | failed | cancelled;  running -> queued again on a retry or an expired lease.
-- A job is LIVE while it is queued or running. dedupe_key is UNIQUE among live jobs only (partial unique index), so eight viewers
-- asking for the same price share one job and the key is free again once the job has finished. Keys are global: prefix them
-- with the kind (for example 'price.estimate:<sha>').
CREATE TABLE IF NOT EXISTS ops.job (
  id                bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind              text        NOT NULL CHECK (kind  ~ '^[a-z0-9][a-z0-9._-]{0,79}$'),
  queue             text        NOT NULL CHECK (queue ~ '^[a-z0-9][a-z0-9._-]{0,39}$'),
  status            text        NOT NULL DEFAULT 'queued'
                                CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  priority          integer     NOT NULL DEFAULT 0,
  payload           jsonb       NOT NULL DEFAULT '{}'::jsonb,
  result            jsonb,
  progress          jsonb,
  error             text,
  dedupe_key        text        CHECK (dedupe_key IS NULL OR length(dedupe_key) BETWEEN 1 AND 200),
  capabilities      text[]      NOT NULL DEFAULT '{}'::text[],
  attempts          integer     NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts      integer     NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 20),
  run_after         timestamptz NOT NULL DEFAULT now(),
  lease_owner       text,
  lease_token       uuid,
  lease_expires_at  timestamptz,
  last_heartbeat_at timestamptz,
  cancel_requested  boolean     NOT NULL DEFAULT false,
  requested_by      text,
  request_id        text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  claimed_at        timestamptz,
  started_at        timestamptz,
  finished_at       timestamptz,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT job_running_has_lease
    CHECK (status <> 'running' OR (lease_owner IS NOT NULL AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)),
  CONSTRAINT job_terminal_has_finish
    CHECK (status NOT IN ('succeeded', 'failed', 'cancelled') OR finished_at IS NOT NULL)
);
COMMENT ON TABLE  ops.job IS 'Durable job queue. Driven only through ops.enqueue/claim/heartbeat/complete/fail/cancel (SECURITY DEFINER).';
COMMENT ON COLUMN ops.job.capabilities IS 'A worker claims the job only when it advertises ALL of these (job.capabilities <@ worker capabilities).';
COMMENT ON COLUMN ops.job.lease_token IS 'Secret of the current lease: returned to the claiming worker only, never exposed by ops.v_jobs or ops.job_status.';

CREATE UNIQUE INDEX IF NOT EXISTS job_dedupe_live
  ON ops.job (dedupe_key) WHERE dedupe_key IS NOT NULL AND status IN ('queued', 'running');
CREATE INDEX IF NOT EXISTS job_claim_queued
  ON ops.job (queue, priority DESC, run_after, id) WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS job_lease_running
  ON ops.job (queue, lease_expires_at) WHERE status = 'running';
CREATE INDEX IF NOT EXISTS job_created ON ops.job (created_at DESC);
CREATE INDEX IF NOT EXISTS job_kind_created ON ops.job (kind, created_at DESC);

CREATE OR REPLACE FUNCTION ops.touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
CREATE OR REPLACE TRIGGER job_touch BEFORE UPDATE ON ops.job FOR EACH ROW EXECUTE FUNCTION ops.touch_updated_at();

CREATE TABLE IF NOT EXISTS ops.job_event (
  id      bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_id  bigint      NOT NULL REFERENCES ops.job (id) ON DELETE CASCADE,
  at      timestamptz NOT NULL DEFAULT now(),
  event   text        NOT NULL,
  worker  text,
  attempt integer,
  detail  jsonb
);
COMMENT ON TABLE ops.job_event IS 'What happened to a job (enqueued, claimed, lease_expired_*, retry_scheduled, succeeded, failed, cancelled). Retention 30 days (P2.4).';
CREATE INDEX IF NOT EXISTS job_event_job ON ops.job_event (job_id, id);
CREATE INDEX IF NOT EXISTS job_event_at  ON ops.job_event (at);

CREATE TABLE IF NOT EXISTS ops.worker_heartbeat (
  worker         text        PRIMARY KEY CHECK (length(worker) BETWEEN 1 AND 190),
  role           text,
  host           text,
  pid            integer,
  queues         text[]      NOT NULL DEFAULT '{}'::text[],
  capabilities   text[]      NOT NULL DEFAULT '{}'::text[],
  version        text,
  current_job_id bigint,
  info           jsonb       NOT NULL DEFAULT '{}'::jsonb,
  started_at     timestamptz NOT NULL DEFAULT now(),
  last_seen_at   timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE ops.worker_heartbeat IS 'One row per worker process: updated by ops.claim, ops.heartbeat and ops.worker_beat. Read by /api/ops/overview (P2.3).';
CREATE INDEX IF NOT EXISTS worker_heartbeat_seen ON ops.worker_heartbeat (last_seen_at);

-- Which database role may enqueue to / claim from which queue. vin_core (the Nest API) and superusers are unrestricted and
-- are not listed. Seeded below; an administrator edits the rows, a later seed never overwrites an edit (ON CONFLICT DO NOTHING).
CREATE TABLE IF NOT EXISTS ops.queue_grant (
  role_name   name    NOT NULL,
  queue       text    NOT NULL CHECK (queue ~ '^[a-z0-9][a-z0-9._-]{0,39}$'),
  can_enqueue boolean NOT NULL DEFAULT false,
  can_claim   boolean NOT NULL DEFAULT false,
  PRIMARY KEY (role_name, queue)
);
COMMENT ON TABLE ops.queue_grant IS 'Per database role: may it enqueue to a queue, may it claim from it. Enforced inside the SECURITY DEFINER functions with session_user.';
INSERT INTO ops.queue_grant (role_name, queue, can_enqueue, can_claim) VALUES
  ('vin_models', 'estimate', true,  true),    -- the Python API enqueues price.estimate, the estimate workers claim it
  ('vin_models', 'batch',    true,  false),   -- an API miss on a precomputed table enqueues a batch job, never computes inline
  ('vin_batch',  'batch',    true,  true),
  ('vin_batch',  'gpu',      true,  true),
  ('vin_batch',  'estimate', true,  false)    -- the stage warm job and the nightly chain may enqueue estimate work
ON CONFLICT (role_name, queue) DO NOTHING;

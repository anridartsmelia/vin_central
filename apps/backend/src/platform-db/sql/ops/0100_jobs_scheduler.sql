-- ops/0100_jobs_scheduler.sql (P2.4, "Job system, Nest side")
-- Number range ops 0100-0199 is reserved for P2.4 (plan section 9). Additive and re-executable on its own.
--
--   1  scrape_jobs becomes a leased, capability-filtered queue (columns, indexes, one PARTIAL UNIQUE index for live dedupe keys)
--   2  ops.scrape_* functions: enqueue (dedupe: one live job per source, one per VIN for AutoHelperBot), claim (capability filter + lease),
--      heartbeat, running, release, complete, cancel, and the reaper that REQUEUES a job whose lease expired while attempts remain
--      (and finishes it as an error only after the last attempt) instead of erroring every job at 45 minutes
--   3  ops.v_jobs_detail: ops.job UNION scrape_jobs with real attempts, max_attempts, lease and cancel fields, plus public_id
--      (ops.v_jobs and ops.v_jobs_api are NOT touched: 0005 and 0010 must stay re-executable, and a view cannot lose a column it
--      gained, so the wider view is a new one; GET /api/jobs reads it)
--   4  ops.pipeline_run, ops.pipeline_step (the DAG runner of the Nest scheduler) and ops.scheduler_state (leader, tick, retention)
--   5  ops.contract 'jobs' = 1 (the ops contract stays 2: the Phase 1 tests assert that number exactly)
--
-- Lint note (reviewed exception, same style as the other -- lint-allow lines): the additive lint refuses CREATE UNIQUE INDEX on a legacy
-- table. The index below is on a column this file adds (dedupe_key, NULL for every existing row and for every insert of the old code),
-- so it can neither fail on existing data nor reject a write of the old stack; it is created inside a DO block with the allowance
-- named on the next line so that it shows up in the diff and in lintAllowances().
-- lint-allow: do-block

-- ---- 1. scrape_jobs: lease, attempts, capabilities, dedupe ------------------------------------------------------------------
-- Every column has a default, so the old application (which does not know them) keeps working and a rollback needs nothing.
ALTER TABLE public.scrape_jobs
  ADD COLUMN IF NOT EXISTS queue              text        NOT NULL DEFAULT 'scrape',
  ADD COLUMN IF NOT EXISTS capabilities       text[]      NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS dedupe_key         text,
  ADD COLUMN IF NOT EXISTS attempts           integer     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_attempts       integer     NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS run_after          timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS lease_token        uuid,
  ADD COLUMN IF NOT EXISTS lease_expires_at   timestamptz,
  ADD COLUMN IF NOT EXISTS last_heartbeat_at  timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_requested   boolean     NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS scrape_jobs_claim ON public.scrape_jobs (queue, run_after, id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS scrape_jobs_lease ON public.scrape_jobs (lease_expires_at) WHERE status IN ('claimed', 'running');

DO $do$
BEGIN
  CREATE UNIQUE INDEX IF NOT EXISTS scrape_jobs_dedupe_live ON public.scrape_jobs (dedupe_key)
    WHERE dedupe_key IS NOT NULL AND status IN ('pending', 'claimed', 'running');
END
$do$;

COMMENT ON COLUMN public.scrape_jobs.capabilities IS 'Extra capabilities a worker must advertise (P2.4). The capabilities of the source (ops.scrape_capabilities) are always required as well; a job is claimed only when the worker advertises ALL of them.';
COMMENT ON COLUMN public.scrape_jobs.dedupe_key IS 'scrape:<source> (one live job per source) or scrape:autohelperbot:<VIN> (one live job per VIN). Unique among live jobs only (partial unique index).';
COMMENT ON COLUMN public.scrape_jobs.lease_token IS 'Secret of the current lease (returned to the claiming worker only; never read by an API list).';

-- ---- 2. functions ------------------------------------------------------------------------------------------------------------
-- The Nest API calls them as vin_core (the owner). No other role has EXECUTE.

-- What a source needs from a worker. AutoHelperBot is reachable from the office VPN only.
CREATE OR REPLACE FUNCTION ops.scrape_capabilities(p_source text) RETURNS text[]
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_source = 'autohelperbot' THEN ARRAY['scrape.autohelperbot', 'office-vpn']
              ELSE ARRAY['scrape.' || p_source] END
$$;

-- enqueue: coalesces onto a live job instead of adding a second one. The partial unique index makes it race-free; rows written by the
-- old code (dedupe_key NULL) are matched by source (and by VIN for AutoHelperBot) so the switch-over moment cannot double a job.
CREATE OR REPLACE FUNCTION ops.scrape_enqueue(
  p_source text, p_args jsonb DEFAULT '{}'::jsonb, p_trigger text DEFAULT 'manual', p_requested_by text DEFAULT NULL,
  p_dedupe_key text DEFAULT NULL, p_max_attempts integer DEFAULT 3)
RETURNS TABLE (job_id integer, created boolean, status text)
LANGUAGE plpgsql AS $$
#variable_conflict use_column
DECLARE
  v_key    text;
  v_vin    text;
  v_id     integer;
  v_status text;
  v_try    integer := 0;
BEGIN
  IF p_source IS NULL OR p_source NOT IN ('myauto', 'autohelperbot', 'copart', 'iaai') THEN
    RAISE EXCEPTION 'ops.scrape_enqueue: unknown source %', p_source USING ERRCODE = '22023';
  END IF;
  IF p_trigger IS NULL OR p_trigger NOT IN ('manual', 'schedule') THEN
    RAISE EXCEPTION 'ops.scrape_enqueue: trigger must be manual or schedule' USING ERRCODE = '22023';
  END IF;
  v_vin := upper(btrim(coalesce(p_args ->> 'vin', '')));
  v_key := coalesce(p_dedupe_key,
                    CASE WHEN p_source = 'autohelperbot' AND v_vin <> '' THEN 'scrape:autohelperbot:' || v_vin
                         ELSE 'scrape:' || p_source END);
  LOOP
    v_try := v_try + 1;
    SELECT s.id, s.status INTO v_id, v_status
      FROM public.scrape_jobs s
     WHERE s.status IN ('pending', 'claimed', 'running')
       AND (s.dedupe_key = v_key
            OR (s.dedupe_key IS NULL AND s.source = p_source
                AND (p_source <> 'autohelperbot' OR upper(btrim(coalesce(s.args ->> 'vin', ''))) = v_vin)))
     ORDER BY s.id LIMIT 1;
    IF v_id IS NOT NULL THEN
      RETURN QUERY SELECT v_id, false, v_status;
      RETURN;
    END IF;
    INSERT INTO public.scrape_jobs AS s (source, args, trigger_type, requested_by, queue, capabilities, dedupe_key, max_attempts)
    VALUES (p_source, coalesce(p_args, '{}'::jsonb), p_trigger, p_requested_by, 'scrape', ops.scrape_capabilities(p_source), v_key,
            LEAST(GREATEST(coalesce(p_max_attempts, 3), 1), 20))
    ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL AND status IN ('pending', 'claimed', 'running') DO NOTHING
    RETURNING s.id INTO v_id;
    IF v_id IS NOT NULL THEN
      RETURN QUERY SELECT v_id, true, 'pending'::text;
      RETURN;
    END IF;
    IF v_try >= 5 THEN
      RAISE EXCEPTION 'ops.scrape_enqueue: could not enqueue after % tries (dedupe race)', v_try USING ERRCODE = '40001';
    END IF;
  END LOOP;
END
$$;

-- claim: the oldest pending job the worker may do. "May do" = the worker advertises every capability the job needs
-- (job.capabilities plus the capabilities of its source, so a row written without capabilities is filtered all the same).
-- The claim grants a lease; an empty claim is the worker's idle heartbeat (ops.worker_heartbeat).
CREATE OR REPLACE FUNCTION ops.scrape_claim(
  p_worker text, p_capabilities text[] DEFAULT '{}'::text[], p_lease_seconds integer DEFAULT 2700, p_queue text DEFAULT 'scrape')
RETURNS SETOF public.scrape_jobs
LANGUAGE plpgsql AS $$
#variable_conflict use_column
DECLARE
  v_lease integer;
  v_id    integer;
  v_job   public.scrape_jobs;
BEGIN
  IF p_worker IS NULL OR length(p_worker) NOT BETWEEN 1 AND 190 THEN
    RAISE EXCEPTION 'ops.scrape_claim: a worker name of 1 to 190 characters is required' USING ERRCODE = '22023';
  END IF;
  v_lease := LEAST(GREATEST(coalesce(p_lease_seconds, 2700), 1), 86400);
  SELECT j.id INTO v_id
    FROM public.scrape_jobs j
   WHERE j.status = 'pending' AND j.queue = p_queue
     AND j.run_after <= now() AND j.attempts < j.max_attempts AND NOT j.cancel_requested
     AND (ops.scrape_capabilities(j.source) || j.capabilities) <@ coalesce(p_capabilities, '{}'::text[])
   ORDER BY j.run_after, j.id
   LIMIT 1
   FOR UPDATE OF j SKIP LOCKED;
  IF NOT FOUND THEN
    PERFORM ops.worker_beat(p_worker, 'scrape', ARRAY[p_queue], p_capabilities, '{}'::jsonb);
    RETURN;
  END IF;
  UPDATE public.scrape_jobs j
     SET status = 'claimed', worker_id = p_worker, claimed_at = now(), attempts = j.attempts + 1,
         lease_token = gen_random_uuid(), lease_expires_at = now() + make_interval(secs => v_lease), last_heartbeat_at = now()
   WHERE j.id = v_id
  RETURNING j.* INTO v_job;
  PERFORM ops.worker_beat(p_worker, 'scrape', ARRAY[p_queue], p_capabilities, jsonb_build_object('scrape_job', 's' || v_id));
  RETURN NEXT v_job;
  RETURN;
END
$$;

-- heartbeat: extends the lease of the holder. held = false means the lease is lost (another token, or the job is no longer
-- claimed or running); a cancel request is NOT a lost lease: held stays true and cancel_requested says so.
CREATE OR REPLACE FUNCTION ops.scrape_heartbeat(p_id integer, p_worker text, p_token uuid, p_extend_seconds integer DEFAULT 900)
RETURNS TABLE (held boolean, cancel_requested boolean, lease_expires_at timestamptz)
LANGUAGE plpgsql AS $$
#variable_conflict use_column
DECLARE
  v_cancel  boolean;
  v_expires timestamptz;
BEGIN
  UPDATE public.scrape_jobs j
     SET lease_expires_at = now() + make_interval(secs => LEAST(GREATEST(coalesce(p_extend_seconds, 900), 1), 86400)),
         last_heartbeat_at = now()
   WHERE j.id = p_id AND j.status IN ('claimed', 'running') AND j.lease_token IS NOT NULL AND j.lease_token = p_token
         AND (p_worker IS NULL OR j.worker_id = p_worker)
  RETURNING j.cancel_requested, j.lease_expires_at INTO v_cancel, v_expires;
  IF NOT FOUND THEN
    RETURN QUERY SELECT false, false, NULL::timestamptz;
    RETURN;
  END IF;
  RETURN QUERY SELECT true, v_cancel, v_expires;
END
$$;

-- running: claimed -> running. No row = the lease is lost (or the job is unknown); the token is optional for workers that predate leases.
CREATE OR REPLACE FUNCTION ops.scrape_running(p_id integer, p_worker text, p_token uuid DEFAULT NULL)
RETURNS SETOF public.scrape_jobs
LANGUAGE plpgsql AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  UPDATE public.scrape_jobs j SET status = 'running'
   WHERE j.id = p_id AND j.worker_id = p_worker AND j.status IN ('claimed', 'running')
         AND (p_token IS NULL OR j.lease_token = p_token)
  RETURNING j.*;
END
$$;

-- lease check, read only: used before the (expensive, side-effecting) ingest of a payload so that a worker that lost its job
-- cannot write data a second worker is about to write.
CREATE OR REPLACE FUNCTION ops.scrape_holds(p_id integer, p_worker text, p_token uuid DEFAULT NULL) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM public.scrape_jobs j
                  WHERE j.id = p_id AND j.worker_id = p_worker AND j.status IN ('claimed', 'running')
                        AND (p_token IS NULL OR j.lease_token = p_token))
$$;

-- release: give the job back without losing an attempt (the worker could not do it, for example it lacks a capability).
CREATE OR REPLACE FUNCTION ops.scrape_release(p_id integer, p_worker text, p_token uuid, p_reason text DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql AS $$
#variable_conflict use_column
DECLARE
  v_n integer;
BEGIN
  UPDATE public.scrape_jobs j
     SET status = CASE WHEN j.cancel_requested THEN 'cancelled' ELSE 'pending' END,
         finished_at = CASE WHEN j.cancel_requested THEN now() ELSE j.finished_at END,
         attempts = GREATEST(j.attempts - 1, 0), worker_id = NULL, claimed_at = NULL,
         lease_token = NULL, lease_expires_at = NULL, last_heartbeat_at = NULL,
         run_after = now() + interval '5 seconds',
         message = left('released by ' || coalesce(p_worker, '?') || ': ' || coalesce(p_reason, 'no reason given'), 500)
   WHERE j.id = p_id AND j.status IN ('claimed', 'running')
         AND ((p_token IS NOT NULL AND j.lease_token = p_token) OR (p_token IS NULL AND j.worker_id = p_worker));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n > 0;
END
$$;

-- complete: the holder reports the result. No row = the lease is lost. A cancel that was requested while the job ran is honoured when
-- the worker reports a failure (status cancelled); a success is kept as a success (its data was ingested).
CREATE OR REPLACE FUNCTION ops.scrape_complete(
  p_id integer, p_worker text, p_token uuid, p_ok boolean, p_message text DEFAULT NULL, p_result jsonb DEFAULT NULL)
RETURNS SETOF public.scrape_jobs
LANGUAGE plpgsql AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  UPDATE public.scrape_jobs j
     SET status = CASE WHEN p_ok THEN 'success' WHEN j.cancel_requested THEN 'cancelled' ELSE 'error' END,
         message = p_message, result = p_result, finished_at = now(), lease_token = NULL, lease_expires_at = NULL
   WHERE j.id = p_id AND j.worker_id = p_worker AND j.status IN ('claimed', 'running')
         AND (p_token IS NULL OR j.lease_token = p_token)
  RETURNING j.*;
END
$$;

-- cancel: a pending job is cancelled at once; a claimed or running one learns about it at its next heartbeat.
CREATE OR REPLACE FUNCTION ops.scrape_cancel(p_id integer, p_reason text DEFAULT NULL) RETURNS text
LANGUAGE plpgsql AS $$
#variable_conflict use_column
DECLARE
  v public.scrape_jobs;
BEGIN
  SELECT * INTO v FROM public.scrape_jobs j WHERE j.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF v.status = 'pending' THEN
    UPDATE public.scrape_jobs j
       SET status = 'cancelled', cancel_requested = true, finished_at = now(), message = left(coalesce(p_reason, 'cancelled'), 500)
     WHERE j.id = p_id;
    RETURN 'cancelled';
  ELSIF v.status IN ('claimed', 'running') THEN
    UPDATE public.scrape_jobs j SET cancel_requested = true WHERE j.id = p_id;
    RETURN 'cancel_requested';
  END IF;
  RETURN v.status;
END
$$;

-- the reaper: every job whose lease ran out (or, for a row written by a worker that predates leases, whose claim is older than
-- p_legacy_minutes) is REQUEUED while attempts remain, finished as an error after the last attempt, or cancelled when a cancel was
-- requested. A job that is already cancelled, finished or pending is never touched, so jobs the stage clone cancelled stay cancelled.
CREATE OR REPLACE FUNCTION ops.scrape_reap(p_legacy_minutes integer DEFAULT 45)
RETURNS TABLE (job_id integer, source text, outcome text, attempts integer, max_attempts integer, worker text)
LANGUAGE plpgsql AS $$
#variable_conflict use_column
DECLARE
  r record;
  v_new text;
BEGIN
  FOR r IN
    SELECT j.id, j.source, j.attempts, j.max_attempts, j.cancel_requested, j.worker_id
      FROM public.scrape_jobs j
     WHERE j.status IN ('claimed', 'running')
       AND ((j.lease_expires_at IS NOT NULL AND j.lease_expires_at < now())
            OR (j.lease_expires_at IS NULL AND j.claimed_at IS NOT NULL
                AND j.claimed_at < now() - make_interval(mins => GREATEST(coalesce(p_legacy_minutes, 45), 1))))
     ORDER BY j.id
       FOR UPDATE OF j SKIP LOCKED
  LOOP
    v_new := CASE WHEN r.cancel_requested THEN 'cancelled' WHEN r.attempts < r.max_attempts THEN 'pending' ELSE 'error' END;
    IF v_new = 'pending' THEN
      UPDATE public.scrape_jobs j
         SET status = 'pending', worker_id = NULL, claimed_at = NULL, lease_token = NULL, lease_expires_at = NULL,
             last_heartbeat_at = NULL, run_after = now(),
             message = left('lease expired, requeued (attempt ' || r.attempts || ' of ' || r.max_attempts || ' used by ' || coalesce(r.worker_id, '?') || ')', 500)
       WHERE j.id = r.id;
    ELSE
      UPDATE public.scrape_jobs j
         SET status = v_new, finished_at = now(), lease_token = NULL, lease_expires_at = NULL,
             message = CASE WHEN v_new = 'cancelled' THEN 'cancelled while its lease had expired'
                            ELSE left('lease expired after the last attempt (' || r.attempts || ' of ' || r.max_attempts || ', last worker ' || coalesce(r.worker_id, '?') || ')', 500) END
       WHERE j.id = r.id;
    END IF;
    RETURN QUERY SELECT r.id, r.source::text, CASE v_new WHEN 'pending' THEN 'requeued' WHEN 'error' THEN 'failed' ELSE 'cancelled' END,
                        r.attempts, r.max_attempts, r.worker_id::text;
  END LOOP;
END
$$;

-- ---- 3. one list of jobs, both origins, real counters ------------------------------------------------------------------------
-- status words are the database ones (queued, running, succeeded, failed, cancelled); the API renames queued to pending.
-- public_id is 'j<id>' for ops.job and 's<id>' for scrape_jobs (the two sequences both start at 1).
CREATE OR REPLACE VIEW ops.v_jobs_detail AS
  SELECT ('j' || j.id::text)       AS public_id,
         'platform'::text          AS origin,
         j.id::bigint              AS id,
         j.kind::text              AS kind,
         j.queue::text             AS queue,
         j.status::text            AS status,
         j.attempts                AS attempts,
         j.max_attempts            AS max_attempts,
         j.priority                AS priority,
         j.dedupe_key::text        AS dedupe_key,
         j.capabilities            AS capabilities,
         j.requested_by::text      AS requested_by,
         j.lease_owner::text       AS worker,
         j.error                   AS message,
         j.payload                 AS args,
         j.result                  AS result,
         j.progress                AS progress,
         j.run_after               AS run_after,
         j.created_at              AS created_at,
         j.started_at              AS started_at,
         j.finished_at             AS finished_at,
         j.cancel_requested        AS cancel_requested,
         j.lease_expires_at        AS lease_expires_at,
         j.last_heartbeat_at       AS last_heartbeat_at,
         j.request_id::text        AS request_id
    FROM ops.job j
  UNION ALL
  SELECT ('s' || s.id::text),
         'scrape'::text,
         s.id::bigint,
         ('scrape.' || s.source)::text,
         s.queue::text,
         (CASE s.status WHEN 'pending' THEN 'queued' WHEN 'claimed' THEN 'running' WHEN 'running' THEN 'running'
                        WHEN 'success' THEN 'succeeded' WHEN 'error' THEN 'failed' WHEN 'cancelled' THEN 'cancelled'
                        ELSE s.status::text END)::text,
         s.attempts,
         s.max_attempts,
         0,
         s.dedupe_key::text,
         ARRAY(SELECT DISTINCT c FROM unnest(ops.scrape_capabilities(s.source) || s.capabilities) AS c ORDER BY c),
         s.requested_by::text,
         s.worker_id::text,
         s.message,
         s.args,
         s.result,
         NULL::jsonb,
         s.run_after,
         s.created_at::timestamptz,
         s.claimed_at,
         s.finished_at,
         s.cancel_requested,
         s.lease_expires_at,
         s.last_heartbeat_at,
         NULL::text
    FROM public.scrape_jobs s;
COMMENT ON VIEW ops.v_jobs_detail IS 'ops.job UNION scrape_jobs, one status vocabulary, real attempts and lease fields, public_id (j<n> or s<n>). Read by GET /api/jobs (vin_core). Never exposes a lease token.';

-- ---- 4. the DAG runner and the scheduler's own state --------------------------------------------------------------------------
-- A pipeline is defined in app_settings key 'pipelines' (JSON, read by the Nest scheduler). One RUN of it is a row here, one STEP of
-- the run a row in ops.pipeline_step, and each enqueued step an ops.job (dedupe key pipeline:<run id>:<step>). run_key makes a
-- scheduled slot unique: the same slot can never start two runs, even if two schedulers ever overlapped.
CREATE TABLE IF NOT EXISTS ops.pipeline_run (
  id            bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pipeline      text        NOT NULL CHECK (pipeline ~ '^[a-z][a-z0-9_.-]{0,39}$'),
  run_key       text        NOT NULL CHECK (length(run_key) BETWEEN 1 AND 120),
  trigger       text        NOT NULL DEFAULT 'schedule' CHECK (trigger IN ('schedule', 'manual')),
  status        text        NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'succeeded', 'failed', 'cancelled', 'skipped')),
  scheduled_for timestamptz,
  requested_by  text,
  definition    jsonb       NOT NULL DEFAULT '{}'::jsonb,
  note          text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  started_at    timestamptz,
  finished_at   timestamptz,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pipeline_run_slot UNIQUE (pipeline, run_key)
);
COMMENT ON TABLE ops.pipeline_run IS 'One run of a pipeline (the nightly DAG, a manual run). status skipped = due but not started (demo hold, missed window). Retention 180 days.';
CREATE INDEX IF NOT EXISTS pipeline_run_status  ON ops.pipeline_run (status, created_at DESC);
CREATE INDEX IF NOT EXISTS pipeline_run_created ON ops.pipeline_run (pipeline, created_at DESC);
CREATE OR REPLACE TRIGGER pipeline_run_touch BEFORE UPDATE ON ops.pipeline_run FOR EACH ROW EXECUTE FUNCTION ops.touch_updated_at();

CREATE TABLE IF NOT EXISTS ops.pipeline_step (
  run_id         bigint      NOT NULL REFERENCES ops.pipeline_run (id) ON DELETE CASCADE,
  step           text        NOT NULL CHECK (step ~ '^[a-z][a-z0-9_]{0,39}$'),
  kind           text        NOT NULL,
  queue          text        NOT NULL,
  status         text        NOT NULL DEFAULT 'pending'
                             CHECK (status IN ('pending', 'queued', 'running', 'succeeded', 'failed', 'skipped', 'cancelled')),
  job_id         bigint,
  attempts       integer     NOT NULL DEFAULT 0,
  skipped_reason text,
  error          text,
  result         jsonb,
  queued_at      timestamptz,
  started_at     timestamptz,
  finished_at    timestamptz,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, step)
);
COMMENT ON TABLE ops.pipeline_step IS 'One step of a pipeline run. job_id is the ops.job it enqueued (no foreign key: jobs are pruned on their own schedule). result keeps the first 8 kB of the job result.';
CREATE INDEX IF NOT EXISTS pipeline_step_job ON ops.pipeline_step (job_id) WHERE job_id IS NOT NULL;
CREATE OR REPLACE TRIGGER pipeline_step_touch BEFORE UPDATE ON ops.pipeline_step FOR EACH ROW EXECUTE FUNCTION ops.touch_updated_at();

-- what the scheduler is doing: 'leader' (which instance holds the lock, last tick), 'retention' and 'ai_sweep' (last run and what it did)
CREATE TABLE IF NOT EXISTS ops.scheduler_state (
  name        text        PRIMARY KEY CHECK (name ~ '^[a-z][a-z0-9_.-]{0,39}$'),
  instance    text,
  host        text,
  pid         integer,
  started_at  timestamptz,
  last_run_at timestamptz NOT NULL DEFAULT now(),
  detail      jsonb       NOT NULL DEFAULT '{}'::jsonb
);
COMMENT ON TABLE ops.scheduler_state IS 'Scheduler bookkeeping: leader (instance, last tick), retention and ai_sweep (last run, counts). Written by the leader only.';

REVOKE ALL ON FUNCTION ops.scrape_capabilities(text)                                              FROM PUBLIC;
REVOKE ALL ON FUNCTION ops.scrape_enqueue(text, jsonb, text, text, text, integer)                 FROM PUBLIC;
REVOKE ALL ON FUNCTION ops.scrape_claim(text, text[], integer, text)                              FROM PUBLIC;
REVOKE ALL ON FUNCTION ops.scrape_heartbeat(integer, text, uuid, integer)                         FROM PUBLIC;
REVOKE ALL ON FUNCTION ops.scrape_running(integer, text, uuid)                                    FROM PUBLIC;
REVOKE ALL ON FUNCTION ops.scrape_holds(integer, text, uuid)                                      FROM PUBLIC;
REVOKE ALL ON FUNCTION ops.scrape_release(integer, text, uuid, text)                              FROM PUBLIC;
REVOKE ALL ON FUNCTION ops.scrape_complete(integer, text, uuid, boolean, text, jsonb)             FROM PUBLIC;
REVOKE ALL ON FUNCTION ops.scrape_cancel(integer, text)                                           FROM PUBLIC;
REVOKE ALL ON FUNCTION ops.scrape_reap(integer)                                                   FROM PUBLIC;

-- Contract 'jobs' = 1: the scrape queue columns and functions, v_jobs_detail, the pipeline tables and scheduler_state all exist.
-- Written LAST. (The 'ops' contract is not raised: it stays 2, the value the Phase 1 tests and REQUIRED_CONTRACTS assert.)
INSERT INTO ops.contract (name, version, description)
VALUES ('jobs', 1, 'scrape_jobs lease/capabilities/dedupe + ops.scrape_* functions, v_jobs_detail, pipeline_run, pipeline_step, scheduler_state')
ON CONFLICT (name) DO UPDATE
   SET version = GREATEST(ops.contract.version, EXCLUDED.version), description = EXCLUDED.description,
       updated_at = now(), updated_by = session_user
 WHERE ops.contract.version < EXCLUDED.version OR ops.contract.description IS DISTINCT FROM EXCLUDED.description;

-- ops/0004_job_functions.sql (P1.1)
-- The only door to ops.job: SQL functions that lock rows with FOR UPDATE SKIP LOCKED, hand out time-limited LEASES and count
-- ATTEMPTS. vin_models and vin_batch hold no table privilege on schema ops; they call these functions, which are SECURITY
-- DEFINER (owner vin_core), pin their search_path, and check queue access against ops.queue_grant with session_user.
--
--   ops.enqueue(kind, queue, payload, dedupe_key, capabilities, priority, max_attempts, run_after, requested_by, request_id)
--        -> (job_id, created, status). With a dedupe_key that belongs to a LIVE job (queued or running) it returns that job
--        with created = false, so identical requests share one job.
--   ops.claim(worker, queues[], capabilities[], lease_seconds) -> 0 or 1 ops.job row (incl. lease_token). Picks the highest
--        priority eligible job: status queued, or running with an EXPIRED lease (the dead worker's job is taken over, attempts
--        incremented). A job whose lease expired with all attempts used is finished as failed (cancelled when a cancel was
--        requested) instead of being handed out.
--   ops.heartbeat(id, token, extend_seconds, progress) -> true while the lease is held and no cancel was requested.
--   ops.complete(id, token, result) -> true when this lease still held the job.
--   ops.fail(id, token, error, retry, retry_delay_seconds) -> the new status ('queued' for a retry, 'failed', 'cancelled'), or
--        NULL when the lease was lost.
--   ops.cancel(id, reason) -> 'cancelled' (was queued), 'cancel_requested' (running: the worker sees it at its next heartbeat),
--        or the unchanged terminal status; NULL for an unknown job.
--   ops.job_status(id) -> the public face of a job (no lease token, no payload) plus its queue position.
--   ops.worker_beat(...) -> liveness of an idle worker.     ops.reap_expired(queues) -> vin_core only: requeue or finish
--        every job whose lease expired (the Nest scheduler's reaper, P2.4).
-- NOTIFY channels: 'ops_job_queued' (payload: queue) and 'ops_job_done' (payload: {"id":..,"status":..}).

-- ---- internal helpers (no EXECUTE for anyone but the owner, who calls them from inside the functions below) ---------------
CREATE OR REPLACE FUNCTION ops._authorize(p_queue text, p_action text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_ok boolean;
BEGIN
  IF session_user = 'vin_core' THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = session_user AND r.rolsuper) THEN RETURN; END IF;
  SELECT CASE p_action
           WHEN 'enqueue' THEN g.can_enqueue
           WHEN 'claim'   THEN g.can_claim
           WHEN 'any'     THEN g.can_enqueue OR g.can_claim
           ELSE false END
    INTO v_ok
    FROM ops.queue_grant g
   WHERE g.role_name = session_user AND g.queue = p_queue;
  IF NOT coalesce(v_ok, false) THEN
    RAISE EXCEPTION 'role % is not allowed to % queue %', session_user, p_action, p_queue USING ERRCODE = '42501';
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION ops._event(p_job bigint, p_event text, p_worker text, p_attempt integer, p_detail jsonb) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO ops.job_event (job_id, event, worker, attempt, detail) VALUES (p_job, p_event, p_worker, p_attempt, p_detail)
$$;

CREATE OR REPLACE FUNCTION ops._seen(p_worker text, p_queues text[], p_capabilities text[], p_job bigint) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO ops.worker_heartbeat AS w (worker, queues, capabilities, current_job_id, last_seen_at)
  VALUES (p_worker, coalesce(p_queues, '{}'::text[]), coalesce(p_capabilities, '{}'::text[]), p_job, now())
  ON CONFLICT (worker) DO UPDATE
     SET queues = EXCLUDED.queues, capabilities = EXCLUDED.capabilities, current_job_id = EXCLUDED.current_job_id, last_seen_at = now()
$$;

-- ---- enqueue ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION ops.enqueue(
  p_kind text, p_queue text, p_payload jsonb DEFAULT '{}'::jsonb, p_dedupe_key text DEFAULT NULL,
  p_capabilities text[] DEFAULT '{}'::text[], p_priority integer DEFAULT 0, p_max_attempts integer DEFAULT 3,
  p_run_after timestamptz DEFAULT NULL, p_requested_by text DEFAULT NULL, p_request_id text DEFAULT NULL)
RETURNS TABLE (job_id bigint, created boolean, status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_id bigint;
  v_status text;
  v_try integer := 0;
BEGIN
  PERFORM ops._authorize(p_queue, 'enqueue');
  LOOP
    v_try := v_try + 1;
    INSERT INTO ops.job AS j (kind, queue, payload, dedupe_key, capabilities, priority, max_attempts, run_after, requested_by, request_id)
    VALUES (p_kind, p_queue, coalesce(p_payload, '{}'::jsonb), p_dedupe_key, coalesce(p_capabilities, '{}'::text[]),
            coalesce(p_priority, 0), coalesce(p_max_attempts, 3), coalesce(p_run_after, now()), p_requested_by, p_request_id)
    ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL AND status IN ('queued', 'running') DO NOTHING
    RETURNING j.id INTO v_id;
    IF v_id IS NOT NULL THEN
      PERFORM ops._event(v_id, 'enqueued', NULL, NULL, jsonb_build_object('kind', p_kind, 'queue', p_queue, 'by', p_requested_by));
      PERFORM pg_notify('ops_job_queued', p_queue);
      RETURN QUERY SELECT v_id, true, 'queued'::text;
      RETURN;
    END IF;
    -- the key belongs to a live job: return it (it may have finished a moment ago, then the loop inserts a fresh one)
    SELECT j.id, j.status INTO v_id, v_status
      FROM ops.job j
     WHERE j.dedupe_key = p_dedupe_key AND j.status IN ('queued', 'running')
     ORDER BY j.id LIMIT 1;
    IF v_id IS NOT NULL THEN
      RETURN QUERY SELECT v_id, false, v_status;
      RETURN;
    END IF;
    IF v_try >= 5 THEN
      RAISE EXCEPTION 'ops.enqueue: could not enqueue after % tries (dedupe race)', v_try USING ERRCODE = '40001';
    END IF;
  END LOOP;
END
$$;

-- ---- claim -----------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION ops.claim(
  p_worker text, p_queues text[], p_capabilities text[] DEFAULT '{}'::text[], p_lease_seconds integer DEFAULT 900)
RETURNS SETOF ops.job
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_q     text;
  v_lease integer;
  v_cand  record;
  v_job   ops.job;
  r       record;
BEGIN
  IF p_worker IS NULL OR length(p_worker) NOT BETWEEN 1 AND 190 THEN
    RAISE EXCEPTION 'ops.claim: a worker name of 1 to 190 characters is required' USING ERRCODE = '22023';
  END IF;
  IF p_queues IS NULL OR cardinality(p_queues) = 0 THEN
    RAISE EXCEPTION 'ops.claim: at least one queue is required' USING ERRCODE = '22023';
  END IF;
  FOREACH v_q IN ARRAY p_queues LOOP
    PERFORM ops._authorize(v_q, 'claim');
  END LOOP;
  v_lease := LEAST(GREATEST(coalesce(p_lease_seconds, 900), 1), 86400);

  -- A job whose lease expired with every attempt used (or with a cancel requested) is finished here, never handed out again.
  FOR r IN
    UPDATE ops.job j
       SET status = CASE WHEN j.cancel_requested THEN 'cancelled' ELSE 'failed' END,
           finished_at = now(),
           error = left(coalesce(j.error || ' | ', '') || CASE WHEN j.cancel_requested THEN 'cancelled while its lease had expired'
                                                               ELSE 'lease expired after the last attempt' END, 2000),
           lease_token = NULL, lease_expires_at = NULL
     WHERE j.status = 'running' AND j.lease_expires_at < now() AND j.queue = ANY (p_queues)
           AND (j.attempts >= j.max_attempts OR j.cancel_requested)
    RETURNING j.id, j.attempts, j.status, j.lease_owner
  LOOP
    PERFORM ops._event(r.id, 'lease_expired_' || r.status, r.lease_owner, r.attempts, NULL);
    PERFORM pg_notify('ops_job_done', jsonb_build_object('id', r.id, 'status', r.status)::text);
  END LOOP;

  SELECT j.id, j.status AS prev_status, j.lease_owner AS prev_owner
    INTO v_cand
    FROM ops.job j
   WHERE j.queue = ANY (p_queues)
     AND j.capabilities <@ coalesce(p_capabilities, '{}'::text[])
     AND j.run_after <= now()
     AND j.attempts < j.max_attempts
     AND NOT j.cancel_requested
     AND (j.status = 'queued' OR (j.status = 'running' AND j.lease_expires_at < now()))
   ORDER BY j.priority DESC, j.run_after, j.id
   LIMIT 1
   FOR UPDATE OF j SKIP LOCKED;

  IF NOT FOUND THEN
    PERFORM ops._seen(p_worker, p_queues, p_capabilities, NULL);
    RETURN;
  END IF;

  UPDATE ops.job j
     SET status = 'running',
         attempts = j.attempts + 1,
         lease_owner = p_worker,
         lease_token = gen_random_uuid(),
         lease_expires_at = now() + make_interval(secs => v_lease),
         claimed_at = now(),
         started_at = coalesce(j.started_at, now()),
         last_heartbeat_at = now()
   WHERE j.id = v_cand.id
  RETURNING j.* INTO v_job;

  IF v_cand.prev_status = 'running' THEN
    PERFORM ops._event(v_job.id, 'lease_expired', v_cand.prev_owner, v_job.attempts - 1,
                       jsonb_build_object('taken_over_by', p_worker));
  END IF;
  PERFORM ops._event(v_job.id, 'claimed', p_worker, v_job.attempts,
                     jsonb_build_object('lease_seconds', v_lease, 'reclaimed', v_cand.prev_status = 'running'));
  PERFORM ops._seen(p_worker, p_queues, p_capabilities, v_job.id);
  RETURN NEXT v_job;
  RETURN;
END
$$;

-- ---- heartbeat / complete / fail / cancel ---------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION ops.heartbeat(p_id bigint, p_token uuid, p_extend_seconds integer DEFAULT 900, p_progress jsonb DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_cancel boolean;
  v_owner  text;
BEGIN
  UPDATE ops.job j
     SET lease_expires_at = now() + make_interval(secs => LEAST(GREATEST(coalesce(p_extend_seconds, 900), 1), 86400)),
         last_heartbeat_at = now(),
         progress = coalesce(p_progress, j.progress)
   WHERE j.id = p_id AND j.status = 'running' AND j.lease_token = p_token
  RETURNING j.cancel_requested, j.lease_owner INTO v_cancel, v_owner;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE ops.worker_heartbeat w SET last_seen_at = now(), current_job_id = p_id WHERE w.worker = v_owner;
  RETURN NOT v_cancel;
END
$$;

CREATE OR REPLACE FUNCTION ops.complete(p_id bigint, p_token uuid, p_result jsonb DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_owner   text;
  v_attempt integer;
BEGIN
  UPDATE ops.job j
     SET status = 'succeeded', result = p_result, finished_at = now(), lease_token = NULL, lease_expires_at = NULL
   WHERE j.id = p_id AND j.status = 'running' AND j.lease_token = p_token
  RETURNING j.lease_owner, j.attempts INTO v_owner, v_attempt;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM ops._event(p_id, 'succeeded', v_owner, v_attempt, NULL);
  UPDATE ops.worker_heartbeat w SET current_job_id = NULL, last_seen_at = now() WHERE w.worker = v_owner AND w.current_job_id = p_id;
  PERFORM pg_notify('ops_job_done', jsonb_build_object('id', p_id, 'status', 'succeeded')::text);
  RETURN true;
END
$$;

CREATE OR REPLACE FUNCTION ops.fail(
  p_id bigint, p_token uuid, p_error text, p_retry boolean DEFAULT true, p_retry_delay_seconds integer DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v     ops.job;
  v_new text;
  v_delay integer;
BEGIN
  SELECT * INTO v FROM ops.job j WHERE j.id = p_id AND j.status = 'running' AND j.lease_token = p_token FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF v.cancel_requested THEN
    v_new := 'cancelled';
  ELSIF coalesce(p_retry, true) AND v.attempts < v.max_attempts THEN
    v_new := 'queued';
  ELSE
    v_new := 'failed';
  END IF;

  IF v_new = 'queued' THEN
    -- back-off 15 s, 30 s, 60 s ... capped at one hour, unless the caller names a delay
    v_delay := coalesce(p_retry_delay_seconds, LEAST(3600, (15 * power(2, GREATEST(v.attempts - 1, 0)))::integer));
    UPDATE ops.job j
       SET status = 'queued', error = left(p_error, 2000), run_after = now() + make_interval(secs => GREATEST(v_delay, 0)),
           lease_owner = NULL, lease_token = NULL, lease_expires_at = NULL, last_heartbeat_at = NULL
     WHERE j.id = p_id;
    PERFORM ops._event(p_id, 'retry_scheduled', v.lease_owner, v.attempts, jsonb_build_object('delay_s', v_delay, 'error', left(p_error, 500)));
    PERFORM pg_notify('ops_job_queued', v.queue);
  ELSE
    UPDATE ops.job j
       SET status = v_new, error = left(coalesce(p_error, j.error), 2000), finished_at = now(), lease_token = NULL, lease_expires_at = NULL
     WHERE j.id = p_id;
    PERFORM ops._event(p_id, v_new, v.lease_owner, v.attempts, jsonb_build_object('error', left(p_error, 500)));
    PERFORM pg_notify('ops_job_done', jsonb_build_object('id', p_id, 'status', v_new)::text);
  END IF;
  UPDATE ops.worker_heartbeat w SET current_job_id = NULL, last_seen_at = now() WHERE w.worker = v.lease_owner AND w.current_job_id = p_id;
  RETURN v_new;
END
$$;

CREATE OR REPLACE FUNCTION ops.cancel(p_id bigint, p_reason text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v ops.job;
BEGIN
  SELECT * INTO v FROM ops.job j WHERE j.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM ops._authorize(v.queue, 'enqueue');
  IF v.status = 'queued' THEN
    UPDATE ops.job j
       SET status = 'cancelled', cancel_requested = true, finished_at = now(), error = left(coalesce(p_reason, 'cancelled'), 2000)
     WHERE j.id = p_id;
    PERFORM ops._event(p_id, 'cancelled', NULL, v.attempts, jsonb_build_object('reason', left(p_reason, 500)));
    PERFORM pg_notify('ops_job_done', jsonb_build_object('id', p_id, 'status', 'cancelled')::text);
    RETURN 'cancelled';
  ELSIF v.status = 'running' THEN
    UPDATE ops.job j SET cancel_requested = true WHERE j.id = p_id;
    PERFORM ops._event(p_id, 'cancel_requested', v.lease_owner, v.attempts, jsonb_build_object('reason', left(p_reason, 500)));
    RETURN 'cancel_requested';
  END IF;
  RETURN v.status;
END
$$;

-- ---- read side -------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION ops.job_status(p_id bigint)
RETURNS TABLE (id bigint, kind text, queue text, status text, attempts integer, max_attempts integer, progress jsonb, result jsonb,
               error text, queue_position bigint, run_after timestamptz, created_at timestamptz, started_at timestamptz,
               finished_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_queue text;
BEGIN
  SELECT j.queue INTO v_queue FROM ops.job j WHERE j.id = p_id;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM ops._authorize(v_queue, 'any');
  RETURN QUERY
  SELECT j.id, j.kind, j.queue, j.status, j.attempts, j.max_attempts, j.progress, j.result, j.error,
         CASE WHEN j.status = 'queued'
              THEN (SELECT count(*) + 1 FROM ops.job o
                     WHERE o.status = 'queued' AND o.queue = j.queue
                       AND (o.priority > j.priority OR (o.priority = j.priority AND (o.run_after, o.id) < (j.run_after, j.id))))
         END,
         j.run_after, j.created_at, j.started_at, j.finished_at
    FROM ops.job j WHERE j.id = p_id;
END
$$;

CREATE OR REPLACE FUNCTION ops.worker_beat(
  p_worker text, p_role text DEFAULT NULL, p_queues text[] DEFAULT '{}'::text[], p_capabilities text[] DEFAULT '{}'::text[],
  p_info jsonb DEFAULT '{}'::jsonb, p_pid integer DEFAULT NULL, p_host text DEFAULT NULL, p_version text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_worker IS NULL OR length(p_worker) NOT BETWEEN 1 AND 190 THEN
    RAISE EXCEPTION 'ops.worker_beat: a worker name of 1 to 190 characters is required' USING ERRCODE = '22023';
  END IF;
  INSERT INTO ops.worker_heartbeat AS w (worker, role, host, pid, queues, capabilities, version, info, last_seen_at)
  VALUES (p_worker, p_role, p_host, p_pid, coalesce(p_queues, '{}'::text[]), coalesce(p_capabilities, '{}'::text[]), p_version,
          coalesce(p_info, '{}'::jsonb), now())
  ON CONFLICT (worker) DO UPDATE
     SET role = coalesce(EXCLUDED.role, w.role), host = coalesce(EXCLUDED.host, w.host), pid = coalesce(EXCLUDED.pid, w.pid),
         queues = EXCLUDED.queues, capabilities = EXCLUDED.capabilities, version = coalesce(EXCLUDED.version, w.version),
         info = EXCLUDED.info, last_seen_at = now();
END
$$;

-- Requeue (attempts left) or finish (none left, or a cancel was requested) every job whose lease has expired. Returns how many.
CREATE OR REPLACE FUNCTION ops.reap_expired(p_queues text[] DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  r record;
  v_new text;
  n integer := 0;
BEGIN
  PERFORM ops._authorize('*reaper*', 'claim');   -- only vin_core and superusers pass: no queue_grant row can name this queue
  FOR r IN
    SELECT j.id, j.attempts, j.max_attempts, j.cancel_requested, j.lease_owner, j.queue
      FROM ops.job j
     WHERE j.status = 'running' AND j.lease_expires_at < now() AND (p_queues IS NULL OR j.queue = ANY (p_queues))
     ORDER BY j.id
       FOR UPDATE OF j SKIP LOCKED
  LOOP
    v_new := CASE WHEN r.cancel_requested THEN 'cancelled' WHEN r.attempts < r.max_attempts THEN 'queued' ELSE 'failed' END;
    IF v_new = 'queued' THEN
      UPDATE ops.job j
         SET status = 'queued', run_after = now(), lease_owner = NULL, lease_token = NULL, lease_expires_at = NULL,
             last_heartbeat_at = NULL, error = left(coalesce(j.error || ' | ', '') || 'lease expired, requeued', 2000)
       WHERE j.id = r.id;
      PERFORM ops._event(r.id, 'lease_expired_requeued', r.lease_owner, r.attempts, NULL);
      PERFORM pg_notify('ops_job_queued', r.queue);
    ELSE
      UPDATE ops.job j
         SET status = v_new, finished_at = now(), lease_token = NULL, lease_expires_at = NULL,
             error = left(coalesce(j.error || ' | ', '') || CASE WHEN v_new = 'cancelled' THEN 'cancelled while its lease had expired'
                                                                 ELSE 'lease expired after the last attempt' END, 2000)
       WHERE j.id = r.id;
      PERFORM ops._event(r.id, 'lease_expired_' || v_new, r.lease_owner, r.attempts, NULL);
      PERFORM pg_notify('ops_job_done', jsonb_build_object('id', r.id, 'status', v_new)::text);
    END IF;
    n := n + 1;
  END LOOP;
  RETURN n;
END
$$;

-- ---- privileges ------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION ops._authorize(text, text)                              FROM PUBLIC;
REVOKE ALL ON FUNCTION ops._event(bigint, text, text, integer, jsonb)          FROM PUBLIC;
REVOKE ALL ON FUNCTION ops._seen(text, text[], text[], bigint)                 FROM PUBLIC;
REVOKE ALL ON FUNCTION ops.enqueue(text, text, jsonb, text, text[], integer, integer, timestamptz, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ops.claim(text, text[], text[], integer)                FROM PUBLIC;
REVOKE ALL ON FUNCTION ops.heartbeat(bigint, uuid, integer, jsonb)             FROM PUBLIC;
REVOKE ALL ON FUNCTION ops.complete(bigint, uuid, jsonb)                       FROM PUBLIC;
REVOKE ALL ON FUNCTION ops.fail(bigint, uuid, text, boolean, integer)          FROM PUBLIC;
REVOKE ALL ON FUNCTION ops.cancel(bigint, text)                                FROM PUBLIC;
REVOKE ALL ON FUNCTION ops.job_status(bigint)                                  FROM PUBLIC;
REVOKE ALL ON FUNCTION ops.worker_beat(text, text, text[], text[], jsonb, integer, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ops.reap_expired(text[])                                FROM PUBLIC;

GRANT EXECUTE ON FUNCTION ops.enqueue(text, text, jsonb, text, text[], integer, integer, timestamptz, text, text) TO vin_models, vin_batch;
GRANT EXECUTE ON FUNCTION ops.claim(text, text[], text[], integer)             TO vin_models, vin_batch;
GRANT EXECUTE ON FUNCTION ops.heartbeat(bigint, uuid, integer, jsonb)          TO vin_models, vin_batch;
GRANT EXECUTE ON FUNCTION ops.complete(bigint, uuid, jsonb)                    TO vin_models, vin_batch;
GRANT EXECUTE ON FUNCTION ops.fail(bigint, uuid, text, boolean, integer)       TO vin_models, vin_batch;
GRANT EXECUTE ON FUNCTION ops.cancel(bigint, text)                             TO vin_models, vin_batch;
GRANT EXECUTE ON FUNCTION ops.job_status(bigint)                               TO vin_models, vin_batch;
GRANT EXECUTE ON FUNCTION ops.worker_beat(text, text, text[], text[], jsonb, integer, text, text) TO vin_models, vin_batch;
-- ops.reap_expired and the helpers: owner (vin_core) only

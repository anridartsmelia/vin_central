-- ops/0008_queue_hardening.sql (P1.1, Phase 1 review fixes). Replaces functions of 0004 (same signatures, so privileges stay) and adds three columns.
--
--   1  capabilities are GRANTED, not self-declared: ops.queue_grant.capabilities lists what a role may advertise when it claims from a
--      queue. A claimer that passes {gpu} without holding it is refused (42501). vin_core and superusers are unrestricted.
--   2  size limits: a payload over 256 kB, a result over 1 MB, a progress or info document over 64 kB are refused (54000).
--   3  worker names belong to the role that first used them: another role cannot overwrite the heartbeat row of a worker (42501).
--      ops.worker_beat checks the queues it names against the caller's grants.
--   4  ops.job.created_by_role = session_user of ops.enqueue. ops.cancel works for the enqueuing role (or vin_core); ops.job_status
--      hides a job from a role that neither enqueued it nor may claim from its queue (an empty answer, the same as an unknown id,
--      so ids cannot be walked to read results). Jobs created before this file have no creator and keep the old rule.
-- Identity of the caller is session_user everywhere (the functions are SECURITY DEFINER, so current_user is the owner).
ALTER TABLE ops.queue_grant      ADD COLUMN IF NOT EXISTS capabilities text[] NOT NULL DEFAULT '{}'::text[];
ALTER TABLE ops.job              ADD COLUMN IF NOT EXISTS created_by_role name;
ALTER TABLE ops.worker_heartbeat ADD COLUMN IF NOT EXISTS owner_role name;
COMMENT ON COLUMN ops.queue_grant.capabilities IS 'Capabilities the role may ADVERTISE when it claims from this queue (ops.claim, ops.worker_beat). A job with capabilities {gpu} is claimed only by a worker that advertises gpu and whose role is granted it.';
COMMENT ON COLUMN ops.job.created_by_role IS 'session_user of ops.enqueue. ops.cancel and ops.job_status are limited to this role (and to roles that may claim from the queue, for status).';
COMMENT ON COLUMN ops.worker_heartbeat.owner_role IS 'Database role that first used this worker name; no other role may write the row.';

-- seeds: the batch and gpu workers (role vin_batch) may advertise gpu; nothing else is granted. An administrator edits the rows later.
UPDATE ops.queue_grant SET capabilities = '{gpu}'::text[]
 WHERE role_name = 'vin_batch' AND queue IN ('batch', 'gpu') AND capabilities = '{}'::text[];

-- ---- helpers (owner only) ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION ops._is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT session_user = 'vin_core' OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = session_user AND r.rolsuper)
$$;

CREATE OR REPLACE FUNCTION ops._worker_check(p_worker text) RETURNS void
LANGUAGE plpgsql STABLE AS $$
DECLARE
  v_owner name;
BEGIN
  SELECT w.owner_role INTO v_owner FROM ops.worker_heartbeat w WHERE w.worker = p_worker;
  IF v_owner IS NOT NULL AND v_owner <> session_user AND NOT ops._is_admin() THEN
    RAISE EXCEPTION 'worker name % belongs to role %', p_worker, v_owner USING ERRCODE = '42501';
  END IF;
END
$$;

-- the capabilities a role may advertise for the given queues (union of its grants); only called for non-administrators
CREATE OR REPLACE FUNCTION ops._may_advertise(p_queues text[], p_capabilities text[]) RETURNS void
LANGUAGE plpgsql STABLE AS $$
DECLARE
  v_allowed text[];
BEGIN
  IF ops._is_admin() OR coalesce(cardinality(p_capabilities), 0) = 0 THEN RETURN; END IF;
  SELECT coalesce(array_agg(DISTINCT c), '{}'::text[]) INTO v_allowed
    FROM ops.queue_grant g, LATERAL unnest(g.capabilities) AS c
   WHERE g.role_name = session_user AND g.queue = ANY (p_queues) AND (g.can_claim OR g.can_enqueue);
  IF NOT (p_capabilities <@ v_allowed) THEN
    RAISE EXCEPTION 'role % may not advertise capabilities % on queue(s) % (granted: %)', session_user,
      (SELECT array_agg(x) FROM unnest(p_capabilities) x WHERE NOT (x = ANY (v_allowed))), p_queues, v_allowed
      USING ERRCODE = '42501';
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION ops._seen(p_worker text, p_queues text[], p_capabilities text[], p_job bigint) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO ops.worker_heartbeat AS w (worker, queues, capabilities, current_job_id, last_seen_at, owner_role)
  VALUES (p_worker, coalesce(p_queues, '{}'::text[]), coalesce(p_capabilities, '{}'::text[]), p_job, now(), session_user)
  ON CONFLICT (worker) DO UPDATE
     SET queues = EXCLUDED.queues, capabilities = EXCLUDED.capabilities, current_job_id = EXCLUDED.current_job_id, last_seen_at = now(),
         owner_role = coalesce(w.owner_role, EXCLUDED.owner_role)
$$;

REVOKE ALL ON FUNCTION ops._is_admin()                          FROM PUBLIC;
REVOKE ALL ON FUNCTION ops._worker_check(text)                  FROM PUBLIC;
REVOKE ALL ON FUNCTION ops._may_advertise(text[], text[])       FROM PUBLIC;

-- ---- enqueue: payload limit, creator ----------------------------------------------------------------------------------------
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
  IF octet_length(coalesce(p_payload, '{}'::jsonb)::text) > 262144 THEN
    RAISE EXCEPTION 'ops.enqueue: the payload is larger than 256 kB (put the data in the data root and pass its path)' USING ERRCODE = '54000';
  END IF;
  LOOP
    v_try := v_try + 1;
    INSERT INTO ops.job AS j (kind, queue, payload, dedupe_key, capabilities, priority, max_attempts, run_after, requested_by, request_id, created_by_role)
    VALUES (p_kind, p_queue, coalesce(p_payload, '{}'::jsonb), p_dedupe_key, coalesce(p_capabilities, '{}'::text[]),
            coalesce(p_priority, 0), coalesce(p_max_attempts, 3), coalesce(p_run_after, now()), p_requested_by, p_request_id, session_user)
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

-- ---- claim: granted capabilities, worker name ownership ---------------------------------------------------------------------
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
  PERFORM ops._may_advertise(p_queues, p_capabilities);
  PERFORM ops._worker_check(p_worker);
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

-- ---- heartbeat / complete: size limits --------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION ops.heartbeat(p_id bigint, p_token uuid, p_extend_seconds integer DEFAULT 900, p_progress jsonb DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_cancel boolean;
  v_owner  text;
BEGIN
  IF p_progress IS NOT NULL AND octet_length(p_progress::text) > 65536 THEN
    RAISE EXCEPTION 'ops.heartbeat: the progress document is larger than 64 kB' USING ERRCODE = '54000';
  END IF;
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
  IF p_result IS NOT NULL AND octet_length(p_result::text) > 1048576 THEN
    RAISE EXCEPTION 'ops.complete: the result is larger than 1 MB (write it to the data root and return its path)' USING ERRCODE = '54000';
  END IF;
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

-- ---- cancel: the enqueuing role (or vin_core) -------------------------------------------------------------------------------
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
  IF v.created_by_role IS NOT NULL AND v.created_by_role <> session_user AND NOT ops._is_admin() THEN
    RETURN NULL;   -- not yours: the same answer as an unknown id
  END IF;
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

-- ---- job_status: not visible to a role that neither enqueued the job nor may claim from its queue -----------------------------
CREATE OR REPLACE FUNCTION ops.job_status(p_id bigint)
RETURNS TABLE (id bigint, kind text, queue text, status text, attempts integer, max_attempts integer, progress jsonb, result jsonb,
               error text, queue_position bigint, run_after timestamptz, created_at timestamptz, started_at timestamptz,
               finished_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_queue text;
  v_by    name;
BEGIN
  SELECT j.queue, j.created_by_role INTO v_queue, v_by FROM ops.job j WHERE j.id = p_id;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM ops._authorize(v_queue, 'any');
  IF v_by IS NOT NULL AND v_by <> session_user AND NOT ops._is_admin()
     AND NOT EXISTS (SELECT 1 FROM ops.queue_grant g WHERE g.role_name = session_user AND g.queue = v_queue AND g.can_claim) THEN
    RETURN;
  END IF;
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

-- ---- worker_beat: the queues are checked, the worker name has an owner ------------------------------------------------------
CREATE OR REPLACE FUNCTION ops.worker_beat(
  p_worker text, p_role text DEFAULT NULL, p_queues text[] DEFAULT '{}'::text[], p_capabilities text[] DEFAULT '{}'::text[],
  p_info jsonb DEFAULT '{}'::jsonb, p_pid integer DEFAULT NULL, p_host text DEFAULT NULL, p_version text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_q text;
BEGIN
  IF p_worker IS NULL OR length(p_worker) NOT BETWEEN 1 AND 190 THEN
    RAISE EXCEPTION 'ops.worker_beat: a worker name of 1 to 190 characters is required' USING ERRCODE = '22023';
  END IF;
  IF p_info IS NOT NULL AND octet_length(p_info::text) > 65536 THEN
    RAISE EXCEPTION 'ops.worker_beat: the info document is larger than 64 kB' USING ERRCODE = '54000';
  END IF;
  FOREACH v_q IN ARRAY coalesce(p_queues, '{}'::text[]) LOOP
    PERFORM ops._authorize(v_q, 'any');
  END LOOP;
  PERFORM ops._may_advertise(coalesce(p_queues, '{}'::text[]), p_capabilities);
  PERFORM ops._worker_check(p_worker);
  INSERT INTO ops.worker_heartbeat AS w (worker, role, host, pid, queues, capabilities, version, info, last_seen_at, owner_role)
  VALUES (p_worker, p_role, p_host, p_pid, coalesce(p_queues, '{}'::text[]), coalesce(p_capabilities, '{}'::text[]), p_version,
          coalesce(p_info, '{}'::jsonb), now(), session_user)
  ON CONFLICT (worker) DO UPDATE
     SET role = coalesce(EXCLUDED.role, w.role), host = coalesce(EXCLUDED.host, w.host), pid = coalesce(EXCLUDED.pid, w.pid),
         queues = EXCLUDED.queues, capabilities = EXCLUDED.capabilities, version = coalesce(EXCLUDED.version, w.version),
         info = EXCLUDED.info, last_seen_at = now(), owner_role = coalesce(w.owner_role, EXCLUDED.owner_role);
END
$$;

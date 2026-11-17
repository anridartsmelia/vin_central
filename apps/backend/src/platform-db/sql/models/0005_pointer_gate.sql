-- models/0005_pointer_gate.sql (P1.1, Phase 1 review fix)
-- Review finding: "promotion gates are advisory". vin_batch held INSERT/UPDATE/DELETE on models.pointer and on the status of a
-- snapshot_set, so one UPDATE moved the serving pointer to ANY set, rejected or never gated, and fired NOTIFY serving_changed.
-- Now:
--   models.pointer          vin_batch can only READ it. Two SECURITY DEFINER functions move it:
--       models.promote_set(set, expected_serving, report, note, actor)    records the report, flips serving/previous, statuses
--       models.rollback_pointer(expected_serving, expected_previous, note, actor)
--   models.snapshot_set     vin_batch may INSERT a CANDIDATE and delete a set; it cannot set status, promoted_at or assertions
--                           (trigger models.snapshot_set_guard; the functions run as the owner vin_core and pass).
-- What the database can and cannot check: promote_set refuses a report that is about another set, that lacks any of the six gates
-- (integrity, freshness, rowcount, golden, fits_registered, unchanged_by_measurement) or records one as failed, a set that does not exist
-- or was rejected, and a pointer that moved since the caller read it. It cannot re-run the gates: the report is EVIDENCE the caller
-- supplies, stored with the set. So the gates protect against mistakes and against casual direct writes, not against a holder of the
-- vin_batch password who forges a report. A report that used non-default gate inputs (an older-data override, a different golden spec)
-- lists them under "overrides" and then needs a note of at least 20 characters.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON models.pointer FROM vin_batch;

CREATE OR REPLACE FUNCTION models.snapshot_set_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- current_user, not session_user: inside models.promote_set it is the owner (vin_core), for a direct statement it is the caller
  IF current_user = 'vin_core' OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = current_user AND r.rolsuper) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'candidate' OR NEW.promoted_at IS NOT NULL THEN
      RAISE EXCEPTION 'a snapshot_set is registered as a candidate; models.promote_set moves it' USING ERRCODE = '42501';
    END IF;
  ELSIF NEW.status IS DISTINCT FROM OLD.status OR NEW.promoted_at IS DISTINCT FROM OLD.promoted_at OR NEW.assertions IS DISTINCT FROM OLD.assertions THEN
    RAISE EXCEPTION 'status, promoted_at and assertions of a snapshot_set change only through models.promote_set or models.rollback_pointer' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
CREATE OR REPLACE TRIGGER snapshot_set_guard BEFORE INSERT OR UPDATE ON models.snapshot_set
  FOR EACH ROW EXECUTE FUNCTION models.snapshot_set_guard();

CREATE OR REPLACE FUNCTION models.promote_set(p_set bigint, p_expected_serving bigint, p_report jsonb, p_note text DEFAULT NULL, p_actor text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_serving bigint;
  v_status  text;
  v_actor   text := left(coalesce(nullif(p_actor, ''), session_user::text), 190);
  v_why     text;
  g         text;
BEGIN
  IF session_user NOT IN ('vin_batch', 'vin_core') AND NOT ops._is_admin() THEN
    RAISE EXCEPTION 'role % may not move the serving pointer', session_user USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(4119730013);
  PERFORM 1 FROM models.pointer FOR UPDATE;
  SELECT p.snapshot_set_id INTO v_serving FROM models.pointer p WHERE p.name = 'serving';
  IF v_serving IS DISTINCT FROM p_expected_serving THEN
    RAISE EXCEPTION 'the pointer moved while the gates ran (serving was %, is %); run promote again', p_expected_serving, v_serving USING ERRCODE = '40001';
  END IF;
  SELECT s.status INTO v_status FROM models.snapshot_set s WHERE s.id = p_set FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'snapshot_set % does not exist', p_set USING ERRCODE = 'P0002';
  END IF;
  IF v_status = 'rejected' THEN
    RAISE EXCEPTION 'snapshot_set % was rejected; it cannot be promoted', p_set USING ERRCODE = 'P0001';
  END IF;
  IF p_report IS NULL OR coalesce(p_report ->> 'set_id', '') <> p_set::text THEN
    RAISE EXCEPTION 'the gate report is missing or is about another set' USING ERRCODE = '22023';
  END IF;
  FOREACH g IN ARRAY ARRAY['integrity', 'freshness', 'rowcount', 'golden', 'fits_registered', 'unchanged_by_measurement'] LOOP
    IF coalesce(p_report #>> ARRAY['gates', g, 'ok'], 'false') <> 'true' THEN
      RAISE EXCEPTION 'gate % is not recorded as passed', g USING ERRCODE = 'P0001';
    END IF;
  END LOOP;
  IF jsonb_typeof(p_report -> 'overrides') = 'array' AND jsonb_array_length(p_report -> 'overrides') > 0 AND length(coalesce(p_note, '')) < 20 THEN
    RAISE EXCEPTION 'a promotion with overridden gate inputs (%) needs a note of at least 20 characters saying why', p_report -> 'overrides' USING ERRCODE = 'P0001';
  END IF;
  v_why := coalesce(nullif(p_note, ''), 'promoted by ' || v_actor);

  IF v_serving = p_set THEN
    UPDATE models.snapshot_set SET assertions = jsonb_build_object('promote', p_report) WHERE id = p_set;
    RETURN 'unchanged';
  END IF;
  IF v_serving IS NOT NULL THEN
    INSERT INTO models.pointer (name, snapshot_set_id, note, updated_at, updated_by)
    VALUES ('previous', v_serving, format('replaced by set %s: %s', p_set, v_why), now(), v_actor)
    ON CONFLICT (name) DO UPDATE SET snapshot_set_id = EXCLUDED.snapshot_set_id, note = EXCLUDED.note, updated_at = now(), updated_by = EXCLUDED.updated_by;
    UPDATE models.snapshot_set SET status = 'retired' WHERE id = v_serving;
  END IF;
  INSERT INTO models.pointer (name, snapshot_set_id, note, updated_at, updated_by)
  VALUES ('serving', p_set, v_why, now(), v_actor)
  ON CONFLICT (name) DO UPDATE SET snapshot_set_id = EXCLUDED.snapshot_set_id, note = EXCLUDED.note, updated_at = now(), updated_by = EXCLUDED.updated_by;
  UPDATE models.snapshot_set SET status = 'serving', promoted_at = now(), assertions = jsonb_build_object('promote', p_report) WHERE id = p_set;
  RETURN 'promoted';
END
$$;

CREATE OR REPLACE FUNCTION models.rollback_pointer(p_expected_serving bigint, p_expected_previous bigint, p_note text DEFAULT NULL, p_actor text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_serving  bigint;
  v_previous bigint;
  v_actor    text := left(coalesce(nullif(p_actor, ''), session_user::text), 190);
  v_why      text;
BEGIN
  IF session_user NOT IN ('vin_batch', 'vin_core') AND NOT ops._is_admin() THEN
    RAISE EXCEPTION 'role % may not move the serving pointer', session_user USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(4119730013);
  PERFORM 1 FROM models.pointer FOR UPDATE;
  SELECT p.snapshot_set_id INTO v_serving  FROM models.pointer p WHERE p.name = 'serving';
  SELECT p.snapshot_set_id INTO v_previous FROM models.pointer p WHERE p.name = 'previous';
  IF v_serving IS NULL OR v_previous IS NULL THEN
    RAISE EXCEPTION 'nothing to roll back to: the pointer has no previous set' USING ERRCODE = 'P0001';
  END IF;
  IF v_serving IS DISTINCT FROM p_expected_serving OR v_previous IS DISTINCT FROM p_expected_previous THEN
    RAISE EXCEPTION 'the pointer moved while the rollback was prepared; run it again' USING ERRCODE = '40001';
  END IF;
  v_why := coalesce(nullif(p_note, ''), 'rolled back by ' || v_actor);
  UPDATE models.pointer SET snapshot_set_id = v_serving, note = format('rolled back from set %s: %s', v_serving, v_why), updated_at = now(), updated_by = v_actor
   WHERE name = 'previous';
  UPDATE models.pointer SET snapshot_set_id = v_previous, note = v_why, updated_at = now(), updated_by = v_actor
   WHERE name = 'serving';
  UPDATE models.snapshot_set SET status = 'retired' WHERE id = v_serving;
  UPDATE models.snapshot_set SET status = 'serving' WHERE id = v_previous;
END
$$;

REVOKE ALL ON FUNCTION models.snapshot_set_guard()                                  FROM PUBLIC;
REVOKE ALL ON FUNCTION models.promote_set(bigint, bigint, jsonb, text, text)        FROM PUBLIC;
REVOKE ALL ON FUNCTION models.rollback_pointer(bigint, bigint, text, text)          FROM PUBLIC;
GRANT EXECUTE ON FUNCTION models.promote_set(bigint, bigint, jsonb, text, text)     TO vin_batch;
GRANT EXECUTE ON FUNCTION models.rollback_pointer(bigint, bigint, text, text)       TO vin_batch;

-- the earlier comment on model_version promised a load check that nothing implements yet
COMMENT ON TABLE models.model_version IS 'One fit pickle (models/<target>/<approach>/<fit_key>.pkl) with the sha256 it had when adopted. The demand-lab library does NOT yet verify this hash before it unpickles a fit (P3.1 must: a pickle is code); today the registry only detects a changed file (promote integrity gate, verify).';
COMMENT ON TABLE models.pointer IS 'The serving and previous snapshot_set. Written only by models.promote_set and models.rollback_pointer (SECURITY DEFINER); NOTIFY serving_changed is sent by trigger at commit.';

-- ops/0009_audit_log_guard.sql (P1.1, Phase 1 review fix)
-- 0003 made ops.audit_log append-only against UPDATE only; vin_core (the Nest API role, and the table owner) could still DELETE or
-- TRUNCATE its own audit trail, which plan decision D7 (dealer-data reads are audited) relies on. Now:
--   DELETE    refused by a row trigger, except inside ops.audit_log_prune(), and then only for rows older than the 2-year retention
--   TRUNCATE  refused by a statement trigger, and the TRUNCATE and UPDATE privileges are revoked from vin_core
-- Limit, stated plainly: vin_core OWNS the table, so a holder of its password (or code running as it) can still drop the triggers.
-- What this stops is a mistake or a casual statement, not a determined owner. The robust fix is a different owner for ops.audit_log,
-- which needs the ownership move of P6.1 (plan section 5); until then the audit log should also be shipped off the database (P4.4).
CREATE OR REPLACE FUNCTION ops.audit_log_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'ops.audit_log is append-only (TRUNCATE refused)' USING ERRCODE = '55000';
  END IF;
  IF coalesce(current_setting('ops.audit_prune', true), '') = 'on' AND OLD.at < now() - interval '2 years' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'ops.audit_log is append-only (DELETE refused; retention is ops.audit_log_prune(), rows older than 2 years)' USING ERRCODE = '55000';
END
$$;

CREATE OR REPLACE TRIGGER audit_log_no_delete BEFORE DELETE ON ops.audit_log
  FOR EACH ROW EXECUTE FUNCTION ops.audit_log_guard();
CREATE OR REPLACE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON ops.audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION ops.audit_log_guard();

-- The retention job (P2.4) calls this; it can never keep less than 2 years.
CREATE OR REPLACE FUNCTION ops.audit_log_prune(p_keep interval DEFAULT interval '2 years') RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  n bigint;
BEGIN
  IF NOT ops._is_admin() THEN
    RAISE EXCEPTION 'ops.audit_log_prune is for vin_core' USING ERRCODE = '42501';
  END IF;
  IF p_keep IS NULL OR p_keep < interval '2 years' THEN
    RAISE EXCEPTION 'the audit log is kept for at least 2 years' USING ERRCODE = '22023';
  END IF;
  PERFORM set_config('ops.audit_prune', 'on', true);
  DELETE FROM ops.audit_log WHERE at < LEAST(now() - p_keep, now() - interval '2 years');
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('ops.audit_prune', 'off', true);
  RETURN n;
END
$$;
REVOKE ALL ON FUNCTION ops.audit_log_guard()          FROM PUBLIC;
REVOKE ALL ON FUNCTION ops.audit_log_prune(interval)  FROM PUBLIC;
REVOKE UPDATE, TRUNCATE ON ops.audit_log FROM vin_core;

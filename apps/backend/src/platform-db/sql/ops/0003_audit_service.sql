-- ops/0003_audit_service.sql (P1.1)
-- ops.audit_log: who read or changed what (VIN and dealer reads, login failures, admin writes), one row per event, carrying the
--   request id minted at the gateway. Append-only: an UPDATE is refused by a trigger. Retention 2 years (a Nest job, P2.4).
--   Written by the Nest API (vin_core) only; no other role has a privilege on it.
-- ops.service_client: scoped, HASHED service tokens (P2.2) replacing the shared worker token. Only the sha256 of a token is
--   stored; the token itself is shown once when it is created and never again.
CREATE TABLE IF NOT EXISTS ops.audit_log (
  id            bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at            timestamptz NOT NULL DEFAULT now(),
  request_id    text,
  actor         text,
  actor_role    text,
  action        text        NOT NULL CHECK (length(action) BETWEEN 1 AND 100),
  resource_type text,
  resource_id   text,
  outcome       text        NOT NULL DEFAULT 'ok' CHECK (outcome IN ('ok', 'denied', 'error')),
  ip            text,
  detail        jsonb       NOT NULL DEFAULT '{}'::jsonb
);
COMMENT ON TABLE  ops.audit_log IS 'Append-only audit trail (UPDATE refused by trigger). Retention 2 years. Never store a password, token or key in detail.';
COMMENT ON COLUMN ops.audit_log.actor IS 'User email or service client name.';
CREATE INDEX IF NOT EXISTS audit_log_at       ON ops.audit_log (at);
CREATE INDEX IF NOT EXISTS audit_log_actor    ON ops.audit_log (actor, at);
CREATE INDEX IF NOT EXISTS audit_log_resource ON ops.audit_log (resource_type, resource_id, at);
CREATE INDEX IF NOT EXISTS audit_log_action   ON ops.audit_log (action, at);
CREATE INDEX IF NOT EXISTS audit_log_request  ON ops.audit_log (request_id) WHERE request_id IS NOT NULL;

CREATE OR REPLACE FUNCTION ops.audit_log_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ops.audit_log is append-only (% refused)', TG_OP USING ERRCODE = '55000';
END
$$;
CREATE OR REPLACE TRIGGER audit_log_no_update BEFORE UPDATE ON ops.audit_log
  FOR EACH ROW EXECUTE FUNCTION ops.audit_log_append_only();

CREATE TABLE IF NOT EXISTS ops.service_client (
  id            bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name          text        NOT NULL UNIQUE CHECK (name ~ '^[a-z0-9][a-z0-9._-]{0,63}$'),
  token_sha256  text        NOT NULL UNIQUE CHECK (token_sha256 ~ '^[0-9a-f]{64}$'),
  scopes        text[]      NOT NULL DEFAULT '{}'::text[],
  capabilities  text[]      NOT NULL DEFAULT '{}'::text[],
  queues        text[]      NOT NULL DEFAULT '{}'::text[],
  is_active     boolean     NOT NULL DEFAULT true,
  expires_at    timestamptz,
  last_used_at  timestamptz,
  created_by    text,
  notes         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  rotated_at    timestamptz,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE  ops.service_client IS 'Scoped service tokens for workers and the Python API (P2.2). Only the sha256 of a token is stored.';
COMMENT ON COLUMN ops.service_client.scopes IS 'Route scopes the token may use, for example worker.claim, worker.complete, jobs.enqueue.';
CREATE OR REPLACE TRIGGER service_client_touch BEFORE UPDATE ON ops.service_client FOR EACH ROW EXECUTE FUNCTION ops.touch_updated_at();

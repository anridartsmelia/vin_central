-- ops/0300_assistant.sql (sp-chat1, the chat assistant: apps/backend/src/assistant)
-- Number range ops 0300-0309 (the assistant). Additive and re-executable on its own.
--
-- ops.assistant_conversation  one row per conversation; owned by one user (user_id), readable only through the API by that user.
-- ops.assistant_message       the questions and answers as plain text (engine-neutral: no engine transcript is stored).
-- ops.assistant_audit         APPEND-ONLY: every question, every model call (tokens, cost), every tool call with its arguments, every
--                             answer, refusal and error. The daily spend caps are sums of cost_usd over this table.
-- Written and read by the Nest API (vin_core) only; the Python role and the batch role have no access (nothing is granted).
-- Rows leave only through ops.assistant_forget_user(user_id): the removal of a user's assistant data (a deleted account, a
-- throw-away test user). Retention is not decided yet (release notes, open decision).
CREATE TABLE IF NOT EXISTS ops.assistant_conversation (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     integer     NOT NULL,
  user_role   text        NOT NULL CHECK (user_role IN ('expert', 'admin', 'superadmin')),
  title       text        NOT NULL DEFAULT '' CHECK (length(title) <= 200),
  lang        text        NOT NULL DEFAULT 'en' CHECK (lang IN ('en', 'ka')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE ops.assistant_conversation IS 'Assistant conversations (sp-chat1), one owner each.';
CREATE INDEX IF NOT EXISTS assistant_conversation_user_idx ON ops.assistant_conversation (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS ops.assistant_message (
  id               bigserial   PRIMARY KEY,
  conversation_id  uuid        NOT NULL REFERENCES ops.assistant_conversation (id) ON DELETE CASCADE,
  user_id          integer     NOT NULL,
  role             text        NOT NULL CHECK (role IN ('user', 'assistant')),
  content          text        NOT NULL CHECK (length(content) <= 40000),
  tools            jsonb       NOT NULL DEFAULT '[]'::jsonb,
  status           text        NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'refused', 'error', 'stopped')),
  cost_usd         numeric(12,6) NOT NULL DEFAULT 0 CHECK (cost_usd >= 0),
  meta             jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at       timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE ops.assistant_message IS 'Assistant questions and answers, plain text (sp-chat1).';
CREATE INDEX IF NOT EXISTS assistant_message_conversation_idx ON ops.assistant_message (conversation_id, id);

CREATE TABLE IF NOT EXISTS ops.assistant_audit (
  id                  bigserial   PRIMARY KEY,
  at                  timestamptz NOT NULL DEFAULT now(),
  rid                 text,
  user_id             integer     NOT NULL,
  user_email          text        NOT NULL,
  user_role           text        NOT NULL CHECK (user_role IN ('expert', 'admin', 'superadmin')),
  conversation_id     uuid,
  message_id          bigint,
  kind                text        NOT NULL CHECK (kind IN ('question', 'model_call', 'tool_call', 'answer', 'refused', 'error')),
  tool_name           text,
  tool_args           jsonb,
  tool_status         integer,
  tool_ms             integer,
  text                text        CHECK (length(text) <= 40000),
  engine              text,
  model               text,
  input_tokens        integer     NOT NULL DEFAULT 0,
  output_tokens       integer     NOT NULL DEFAULT 0,
  cache_read_tokens   integer     NOT NULL DEFAULT 0,
  cache_write_tokens  integer     NOT NULL DEFAULT 0,
  cost_usd            numeric(12,6) NOT NULL DEFAULT 0 CHECK (cost_usd >= 0),
  detail              jsonb       NOT NULL DEFAULT '{}'::jsonb
);
COMMENT ON TABLE ops.assistant_audit IS 'Assistant audit (sp-chat1): every question, model call, tool call (with arguments) and answer, with tokens and cost. Append-only.';
CREATE INDEX IF NOT EXISTS assistant_audit_at_idx   ON ops.assistant_audit (at);
CREATE INDEX IF NOT EXISTS assistant_audit_user_idx ON ops.assistant_audit (user_id, at);
CREATE INDEX IF NOT EXISTS assistant_audit_conversation_idx ON ops.assistant_audit (conversation_id, id);

-- Append-only: UPDATE, DELETE and TRUNCATE are refused, except inside ops.assistant_forget_user (it sets a transaction-local flag).
CREATE OR REPLACE FUNCTION ops.assistant_audit_guard() RETURNS trigger
LANGUAGE plpgsql AS $fn$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('ops.assistant_forget', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'ops.assistant_audit is append-only (% refused)', TG_OP USING ERRCODE = '42501';
END
$fn$;
DROP TRIGGER IF EXISTS assistant_audit_no_change ON ops.assistant_audit;
CREATE TRIGGER assistant_audit_no_change BEFORE UPDATE OR DELETE ON ops.assistant_audit FOR EACH ROW EXECUTE FUNCTION ops.assistant_audit_guard();
DROP TRIGGER IF EXISTS assistant_audit_no_truncate ON ops.assistant_audit;
CREATE TRIGGER assistant_audit_no_truncate BEFORE TRUNCATE ON ops.assistant_audit FOR EACH STATEMENT EXECUTE FUNCTION ops.assistant_audit_guard();

-- The one way assistant rows leave: all of one user's conversations, messages and audit rows. Returns the audit rows removed.
CREATE OR REPLACE FUNCTION ops.assistant_forget_user(p_user_id integer) RETURNS bigint
LANGUAGE plpgsql SET search_path = ops, pg_temp AS $fn$
DECLARE n bigint;
BEGIN
  PERFORM set_config('ops.assistant_forget', 'on', true);
  DELETE FROM ops.assistant_audit WHERE user_id = p_user_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM ops.assistant_conversation WHERE user_id = p_user_id;
  PERFORM set_config('ops.assistant_forget', 'off', true);
  RETURN n;
END
$fn$;
REVOKE ALL ON FUNCTION ops.assistant_forget_user(integer) FROM PUBLIC;
REVOKE ALL ON ops.assistant_conversation, ops.assistant_message, ops.assistant_audit FROM PUBLIC;

-- Written LAST.
INSERT INTO ops.contract (name, version, description)
VALUES ('assistant', 1, 'ops.assistant_conversation, ops.assistant_message, ops.assistant_audit (append-only), ops.assistant_forget_user')
ON CONFLICT (name) DO UPDATE
   SET version = GREATEST(ops.contract.version, EXCLUDED.version), description = EXCLUDED.description,
       updated_at = now(), updated_by = session_user
 WHERE ops.contract.version < EXCLUDED.version OR ops.contract.description IS DISTINCT FROM EXCLUDED.description;

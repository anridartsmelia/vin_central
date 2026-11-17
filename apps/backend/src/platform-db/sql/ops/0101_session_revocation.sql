-- ops/0101_session_revocation.sql (security sprint, Phase 2 review: "Sign-out and password changes do not revoke sessions")
-- Number range ops 0100-0199 (P2.4 and its follow-ups). Additive and re-executable on its own.
--
-- ops.session_revocation: one row per signed-out session. Every session token carries a random id (`jti`); POST /api/auth/logout writes
--   that id here and the API refuses a token whose id is listed (checked on every request, cached 5 s per token like the user check, and
--   immediately on the replica that signed it out). A row is useless after the token's own expiry (expires_at) and is swept then.
--   A password change ends every session of the account through the password fingerprint in the token (pv), not through this table.
--   Written and read by the Nest API (vin_core) only. Holds no token, only its random id.
CREATE TABLE IF NOT EXISTS ops.session_revocation (
  jti         text        PRIMARY KEY CHECK (jti ~ '^[0-9a-f]{32}$'),
  user_id     integer     NOT NULL,
  reason      text        NOT NULL DEFAULT 'logout' CHECK (reason IN ('logout', 'admin')),
  revoked_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL
);
COMMENT ON TABLE ops.session_revocation IS 'Signed-out session ids (JWT jti). A listed token is refused until its own expiry; rows are swept after expires_at.';
CREATE INDEX IF NOT EXISTS session_revocation_expires ON ops.session_revocation (expires_at);
CREATE INDEX IF NOT EXISTS session_revocation_user    ON ops.session_revocation (user_id, revoked_at);

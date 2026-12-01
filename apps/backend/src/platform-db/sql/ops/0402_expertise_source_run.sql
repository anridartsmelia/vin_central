-- ops/0402_expertise_source_run.sql (the expertise app, range ops 0400-0409). Additive and re-executable on its own.
--
-- Every source gives two answers per check: did the check itself work (ok / failed, and why it failed), and, when it
-- worked, was the car there (found / not_found). They are kept per check so a car's run history stays readable after the
-- platform's own per-VIN state moves on (gathering_jobs keeps only the newest collection of a VIN).
--
-- ops.expertise_source_run  one row per source per check.
--   asked      the source was asked during this check (false: an answer it already held was reused).
--   check_ok   the check of the source worked; false = it could not be checked (reason says why).
--   car        'found' | 'not_found' when check_ok; null when it could not be checked.
--   reason     why a check failed: worker_offline, auth, connection, limit, not_configured, busy, scrapers_off, other.
--   detail     the source's own message (English, for operators; the app shows the reason in Georgian).
-- ops.expertise_check.answer_from  a check again that brought no new data reuses the answer of this earlier check instead of
--                                  buying a new one.
CREATE TABLE IF NOT EXISTS ops.expertise_source_run (
  check_id  bigint      NOT NULL REFERENCES ops.expertise_check (id) ON DELETE CASCADE,
  source    text        NOT NULL CHECK (source IN ('apiauctions', 'nhtsa', 'carfax', 'autohelperbot')),
  asked     boolean     NOT NULL,
  check_ok  boolean     NOT NULL,
  car       text        CHECK (car IN ('found', 'not_found')),
  reason    text,
  detail    text,
  at        timestamptz,
  saved_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (check_id, source),
  CHECK ((check_ok AND car IS NOT NULL AND reason IS NULL) OR (NOT check_ok AND car IS NULL AND reason IS NOT NULL))
);
COMMENT ON TABLE ops.expertise_source_run IS 'Expertise app: per check, each source''s two answers (checked ok or failed with a reason; car found or not).';
REVOKE ALL ON ops.expertise_source_run FROM PUBLIC;

ALTER TABLE ops.expertise_check ADD COLUMN IF NOT EXISTS answer_from bigint;

-- Written LAST.
INSERT INTO ops.contract (name, version, description)
VALUES ('expertise', 3, 'ops.expertise_check (one running check per VIN, error_code, previous_id, answer_from), ops.expertise_view, ops.expertise_feedback, ops.expertise_source_run')
ON CONFLICT (name) DO UPDATE
   SET version = GREATEST(ops.contract.version, EXCLUDED.version), description = EXCLUDED.description,
       updated_at = now(), updated_by = session_user
 WHERE ops.contract.version < EXCLUDED.version OR ops.contract.description IS DISTINCT FROM EXCLUDED.description;

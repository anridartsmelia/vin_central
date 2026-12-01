-- ops/0401_expertise_recheck.sql (the expertise app, range ops 0400-0409). Additive and re-executable on its own.
--
-- "Check again" (the redesigned app, apps/expert-web): any user may check a VIN again, which buys a new check. So the rule
-- becomes one RUNNING check per VIN (two clicks arriving together still buy one), not one check per VIN for ever; every
-- earlier check stays as it was, and the app shows the newest.
-- error_code  why a check stopped, for the app to choose its screen (not_found, collect_failed, ...); error stays the sentence.
-- previous_id the check this one re-did, when it was started by "check again".
ALTER TABLE ops.expertise_check ADD COLUMN IF NOT EXISTS error_code text;
ALTER TABLE ops.expertise_check ADD COLUMN IF NOT EXISTS previous_id bigint;
DROP INDEX IF EXISTS ops.expertise_check_one_per_vin;
CREATE UNIQUE INDEX IF NOT EXISTS expertise_check_one_open_per_vin ON ops.expertise_check (vin)
  WHERE status IN ('collecting', 'assessing', 'photos');

-- Written LAST.
INSERT INTO ops.contract (name, version, description)
VALUES ('expertise', 2, 'ops.expertise_check (one running check per VIN, error_code, previous_id), ops.expertise_view, ops.expertise_feedback')
ON CONFLICT (name) DO UPDATE
   SET version = GREATEST(ops.contract.version, EXCLUDED.version), description = EXCLUDED.description,
       updated_at = now(), updated_by = session_user
 WHERE ops.contract.version < EXCLUDED.version OR ops.contract.description IS DISTINCT FROM EXCLUDED.description;

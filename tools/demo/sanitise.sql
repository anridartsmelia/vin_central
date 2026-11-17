-- tools/demo/sanitise.sql - run by tools/demo/refresh-from-live.sh against vin_central_demo_next ONLY (the STAGE cluster, :5434), as its superuser.
-- The frozen demo copy of the live database can neither spend money nor act on the outside world (same rules as the stage copy, P0.4).
-- Users and their password hashes are KEPT (the real logins work on the demo); only the three published-password @local.test users are deactivated.
--   1. cancel every live scrape job (pending, and any stale claimed/running one: with no worker they could only be requeued)
--   2. disable every worker schedule (all sources), keeping the rest of each entry
--   3. in-flight gathering jobs are dead-lettered (they would call paid APIs; the keys are blank on stage anyway)
--   4. spend caps are left exactly as they are
--   5. any settings row that looks like a key/token/secret/password is blanked (there is none today; the check keeps it so)
--   6. the three @local.test development users (published shared password) are deactivated before the demo API starts
-- The API and scraper keys themselves live in env files, not in the database: demo-api.env holds them BLANK (tools/demo/gen-env.sh).
-- Prints counts only. Idempotent.
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
\pset fieldsep ' | '
BEGIN;
DO $g$ BEGIN
  IF current_database() NOT IN ('vin_central_demo_next', 'vin_central_demo') OR current_setting('port') <> '5434' THEN
    RAISE EXCEPTION 'demo sanitise: refusing, connected to % on port %', current_database(), current_setting('port');
  END IF;
END $g$;

SELECT 'scrape_jobs before: ' || coalesce(string_agg(status || '=' || n, ', ' ORDER BY status), '(none)')
  FROM (SELECT status, count(*) AS n FROM scrape_jobs GROUP BY status) s;

WITH c AS (
  UPDATE scrape_jobs
     SET status = 'cancelled',
         finished_at = coalesce(finished_at, now()),
         message = left(coalesce(message || ' | ', '') || 'cancelled by the demo sanitise', 2000)
   WHERE status IN ('pending', 'claimed', 'running')
  RETURNING 1)
SELECT 'scrape_jobs cancelled now: ' || count(*) FROM c;

SELECT 'scrape_jobs after: ' || coalesce(string_agg(status || '=' || n, ', ' ORDER BY status), '(none)')
  FROM (SELECT status, count(*) AS n FROM scrape_jobs GROUP BY status) s;

SELECT 'workerSchedules before: ' || coalesce((SELECT string_agg(e.key || '.enabled=' || coalesce(e.value->>'enabled', 'unset'), ', ' ORDER BY e.key)
                                                 FROM app_settings a, jsonb_each(a.value) e
                                                WHERE a.key = 'workerSchedules'), '(row absent)');

UPDATE app_settings
   SET value = (SELECT coalesce(jsonb_object_agg(e.key,
                          CASE WHEN jsonb_typeof(e.value) = 'object' THEN e.value || '{"enabled": false}'::jsonb ELSE e.value END), '{}'::jsonb)
                  FROM jsonb_each(app_settings.value) e),
       updated_at = now()
 WHERE key = 'workerSchedules';

SELECT 'workerSchedules after: ' || coalesce((SELECT string_agg(e.key || '.enabled=' || coalesce(e.value->>'enabled', 'unset'), ', ' ORDER BY e.key)
                                                FROM app_settings a, jsonb_each(a.value) e
                                               WHERE a.key = 'workerSchedules'), '(row absent)');

WITH g AS (
  UPDATE gathering_jobs
     SET status = 'dead_letter', finished_at = coalesce(finished_at, now()), updated_at = now(),
         last_error = left(coalesce(last_error || ' | ', '') || 'dead-lettered by the demo sanitise', 2000)
   WHERE status IN ('pending', 'running')
  RETURNING 1)
SELECT 'gathering_jobs dead-lettered now: ' || count(*) FROM g;

WITH k AS (
  UPDATE app_settings SET value = '""'::jsonb, updated_at = now()
   WHERE key ~* '(key|token|secret|passw|credential)' AND key <> 'workerSchedules'
  RETURNING 1)
SELECT 'secret-looking settings rows blanked: ' || count(*) FROM k;

SELECT 'spendCap (unchanged): ' || value::text FROM app_settings WHERE key = 'spendCap';

-- 6. (Phase 0a review fix) the three development logins that share a password published in the repository are deactivated on stage
--    BEFORE any stage API starts. Stage restores users with their live hashes; a stage Nest would otherwise accept the published
--    superadmin password. Same three emails as tools/hygiene/deactivate-dev-users.sql. Deactivated, never deleted. If no other active
--    superadmin would remain it still deactivates and says so (stage needs its own superadmin from P2.2; the build must not abort).
WITH d AS (
  UPDATE users SET is_active = false, updated_at = now()
   WHERE lower(email) IN ('dev.superadmin@local.test', 'dev.admin@local.test', 'dev.expert@local.test') AND is_active
  RETURNING 1)
SELECT 'dev @local.test users deactivated now: ' || count(*) FROM d;
SELECT 'active @local.test users left: ' || count(*) FROM users WHERE lower(email) LIKE '%@local.test' AND is_active;
SELECT 'active superadmins left: ' || count(*) || CASE WHEN count(*) = 0 THEN '  WARNING: the demo has no superadmin login' ELSE '' END
  FROM users WHERE role = 'superadmin' AND is_active;

COMMIT;

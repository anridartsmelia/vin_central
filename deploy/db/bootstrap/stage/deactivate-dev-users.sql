-- deploy/db/bootstrap/stage/deactivate-dev-users.sql   (P1.1, STAGE ONLY; idempotent)
-- The stage copy of the users table still carries the three @local.test development logins with the OLD committed password hash
-- (the live ones were deactivated in P0.3). tools/stage/sanitise.sql already deactivates them when the stage database is built;
-- this file repeats it as part of the stage bootstrap so the fact is re-established (and printed) every time the bootstrap runs,
-- also after a `pg-stage.sh restore --rebuild` that skipped the sanitise. Deactivated, never deleted: is_active = false.
-- It never touches any other user and prints counts only (no email, no hash).
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
BEGIN;
WITH d AS (
  UPDATE users SET is_active = false, updated_at = now()
   WHERE lower(email) IN ('dev.superadmin@local.test', 'dev.admin@local.test', 'dev.expert@local.test') AND is_active
  RETURNING 1)
SELECT 'dev @local.test users deactivated now: ' || count(*) FROM d;
SELECT 'dev @local.test users total: ' || count(*) || ', active: ' || count(*) FILTER (WHERE is_active)
  FROM users WHERE lower(email) LIKE '%@local.test';
SELECT 'active superadmins left: ' || count(*) || CASE WHEN count(*) = 0 THEN '  WARNING: stage has no superadmin login' ELSE '' END
  FROM users WHERE role = 'superadmin' AND is_active;
COMMIT;

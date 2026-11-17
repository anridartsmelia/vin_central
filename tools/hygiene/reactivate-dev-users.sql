-- tools/hygiene/reactivate-dev-users.sql   (P0.3 rollback of deactivate-dev-users.sql)
--
--   psql -h /tmp -p 5432 -U vin -d vin_central -X -v ON_ERROR_STOP=1 -f reactivate-dev-users.sql
--
-- Sets is_active back to true for the three @local.test development logins. Their password hashes were
-- never touched by the deactivation, so the old logins work again immediately (within the API's 10 s cache).
-- Use it only if somebody turns out to depend on one of them; the better fix is a presenter login.

\set ON_ERROR_STOP on
\pset footer off
\pset null '(null)'

BEGIN;
\echo '--- users BEFORE (no hashes) ---'
SELECT id, email, role, is_active, last_login_at FROM users ORDER BY id;

WITH changed AS (
  UPDATE users
     SET is_active = true, updated_at = now()
   WHERE lower(email) IN ('dev.superadmin@local.test','dev.admin@local.test','dev.expert@local.test')
     AND NOT is_active
  RETURNING id
)
SELECT count(*) AS rows_reactivated FROM changed;

\echo '--- users AFTER (no hashes) ---'
SELECT id, email, role, is_active, last_login_at FROM users ORDER BY id;
COMMIT;

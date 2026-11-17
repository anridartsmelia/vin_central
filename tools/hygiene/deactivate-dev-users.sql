-- tools/hygiene/deactivate-dev-users.sql   (P0.3, decision D2)
--
-- Deactivates (never deletes) the three development logins that share a password published in the
-- repository: dev.superadmin@local.test, dev.admin@local.test, dev.expert@local.test.
--
--   psql -h /tmp -p 5432 -U vin -d vin_central -X -v ON_ERROR_STOP=1 -f deactivate-dev-users.sql
--
-- What it does, in one transaction:
--   1. prints the users table BEFORE (no password hashes),
--   2. refuses (aborts, nothing changes) unless at least one OTHER active superadmin remains, so the
--      change can never leave the system with nobody who can log in as superadmin,
--   3. sets is_active = false for exactly those three emails,
--   4. prints the table AFTER and the number of rows changed.
-- The running API checks is_active on every request (cached for 10 s, jwt.strategy.ts), so open sessions of
-- these users stop working within about ten seconds without any restart. Login for them returns 401
-- ("This account is disabled").
--
-- Reversible: tools/hygiene/reactivate-dev-users.sql sets is_active back to true for the same three rows.
-- Re-running this file is harmless (it changes nothing the second time).
-- Not applied automatically anywhere. It is step D2 of WINDOW-RUNBOOK.md and needs the user's decision.

\set ON_ERROR_STOP on
\pset footer off
\pset null '(null)'

BEGIN;

\echo '--- users BEFORE (no hashes) ---'
SELECT id, email, role, is_active, last_login_at FROM users ORDER BY id;

DO $$
DECLARE other_superadmins int;
BEGIN
  SELECT count(*) INTO other_superadmins
    FROM users
   WHERE role = 'superadmin' AND is_active
     AND lower(email) NOT IN ('dev.superadmin@local.test','dev.admin@local.test','dev.expert@local.test');
  IF other_superadmins < 1 THEN
    RAISE EXCEPTION 'refusing: no other active superadmin would remain (found %). Nothing was changed.', other_superadmins;
  END IF;
END $$;

WITH changed AS (
  UPDATE users
     SET is_active = false, updated_at = now()
   WHERE lower(email) IN ('dev.superadmin@local.test','dev.admin@local.test','dev.expert@local.test')
     AND is_active
  RETURNING id
)
SELECT count(*) AS rows_deactivated FROM changed;

\echo '--- users AFTER (no hashes) ---'
SELECT id, email, role, is_active, last_login_at FROM users ORDER BY id;

COMMIT;

# Keys that must be rotated (names only)

P0.3. This file lists key **names** and where they live. It never holds a value, and nobody should paste one into it.
It is a list for the user to act on: a worker cannot rotate a paid-API or provider credential (those are issued in the
provider's console), and rotating a live secret changes what the running demo accepts, so each live rotation waits for the
user's go-ahead (see "Live effect" below).

## 0. The key fragment from the audit transcript

The plan says a key fragment was printed in an audit transcript. **This worker does not know which key it was**: the
transcript is not on this machine and no document in the repository identifies it. Until you say which one it was,
treat the fragment as belonging to the most dangerous key it could be, and rotate in this order:

1. `ANTHROPIC_API_KEY` (pays per call, exists in two files, see section 1)
2. `APIAUCTIONS_API_TOKEN` (pays per call)
3. `CARFAX_USER` / `CARFAX_PASSWORD` (pays per report)
4. `GDRIVE_PRIVATE_KEY` (a Google service-account key; revoke it in Google Cloud)
5. `JWT_SECRET`, `WORKER_TOKEN` (anyone holding them can act as any user or as a worker)
6. `MARKET_DB_PASSWORD` (the read-only ClickHouse credential)
7. the Postgres role password in `DATABASE_URL` (blocked until P6.1, see section 3)

Tell the next session which provider the fragment belongs to and rotate that one first; also search the provider's usage
log for calls you did not make since the date of the audit.

## 1. Live host files and the names in them

Names below were read with a names-only listing (`grep -o '^[A-Za-z_][A-Za-z0-9_]*='`). No value was read.

| File on the host | Names to rotate | Who can rotate it | Notes |
| --- | --- | --- | --- |
| `~/VIN-Intelligence-Platform-Docs/apps/backend/.env` | `JWT_SECRET` | host (random) | all open sessions end; see below |
| | `WORKER_TOKEN` | host (random) | must equal the value in `apps/scrapers/.env`; change both, then restart the scrapers |
| | `SUPERADMIN_PASSWORD` | user | only used when the users table is empty; remove it from the file after the first superadmin exists, and make sure the superadmin's own password is not this one |
| | `APIAUCTIONS_API_TOKEN` | user (provider console) | paid |
| | `CARFAX_USER`, `CARFAX_PASSWORD` | user (provider) | paid |
| | `ANTHROPIC_API_KEY` | user (provider console) | paid; the same name is in `sandbox/vin_lab/.env` |
| | `GDRIVE_PRIVATE_KEY`, `GDRIVE_CLIENT_EMAIL` | user (Google Cloud) | Drive is not carried into the unified platform: revoke the key rather than rotate it |
| | `DATABASE_URL` | user, at P6.1 | holds the password of Postgres role `vin`; see section 3 |
| `~/VIN-Intelligence-Platform-Docs/apps/scrapers/.env` | `COPART_PASSWORD`, `IAAI_PASSWORD`, `AUTOASTAT_PASSWORD`, `AUTOHELPERBOT_PASSWORD` | user (each site) | change the account password on the site, then the file |
| | `WORKER_TOKEN` | host (random) | same value as the backend's |
| `~/VIN-Intelligence-Platform-Docs/sandbox/vin_lab/.env` | `ANTHROPIC_API_KEY` | user | duplicate of the backend's name; rotating in the console covers both, then replace in both files |
| | `DATABASE_URL` | user, at P6.1 | same role as above |
| `~/vin-demand-lab/backend/.env` | `MARKET_DB_PASSWORD` (and review `MARKET_DB_USER`) | user (ClickHouse owner) | the read-only market database; D17 governs any copy of this credential |
| Postgres cluster `:5432` | passwords of roles `vin` and `postgres` | user, at P6.1 | not before: see section 3 |

Other secrets that are not in an `.env` on the host:

* the dev logins `dev.superadmin@local.test`, `dev.admin@local.test`, `dev.expert@local.test` share a password that was committed
  to the repository. They are handled by `deactivate-dev-users.sql` (D2), not by rotation. The old password must also never be
  reused anywhere else.
* the browser profiles (`apps/scrapers/.pw-profile*`, `~/scraper-profiles/*`) hold login cookies for Copart, IAAI and the other
  sites. They are not a key, but whoever can read the directory can act as those accounts. They are excluded from every sync now;
  see `WINDOW-RUNBOOK.md` section 2.4 for the optional `chmod 700`.

## 2. Live effect of each rotation (why they wait for a go-ahead)

* `JWT_SECRET`: every logged-in user is logged out at the next API restart. The new API refuses to start without a real value
  (P0.3), so a missing or default value must be fixed before the window. `tools/hygiene/set-env-secret.sh` writes a random value
  without showing it, after saving a backup of the file.
* `WORKER_TOKEN`: the API and every scraper must hold the same value. Changing only one side makes the scrapers answer 401 and
  the scheduled collection stop. The script above sets one file; the other side needs the same value, which a worker cannot copy
  without reading it, so the user pastes it once or accepts a short collection pause while both sides are changed together.
* Paid keys: the stack degrades (narrator, CarFax, APIAUCTIONS calls fail) until the new key is in the file and the API is
  restarted. Stage keeps these four BLANK on purpose (P0.0, plan rule 5).
* `MARKET_DB_PASSWORD`: freeze and backtest jobs that read ClickHouse fail until the new value is in the file.

## 3. What cannot be rotated yet, and why

The shared Postgres role `vin` and its committed default DSN stay as they are until **P6.1**. Rotating `vin`'s password now would
break the live Oracle, which connects with a committed default DSN (plan section 10, rule 6). Until then the control is: the
database listens on 127.0.0.1 only, and `pg_hba` is not changed (it is rehearsed in P1.7 and applied in P6.1).

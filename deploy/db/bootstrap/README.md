# Database bootstrap

DBA-run SQL that creates what the platform needs BEFORE the Nest migration runner can work: the four roles and the two new
schemas. On managed PostgreSQL the DBA (DevOps) runs these two files; on the host stage cluster `stage/apply-stage.sh` does.

| File | Scope | What it does |
| --- | --- | --- |
| `roles.sql` | cluster | creates `vin_core`, `vin_models`, `vin_batch`, `vin_backup` (LOGIN, no password, no dangerous attribute); `vin_backup` gets `pg_read_all_data`; `vin_core` becomes a member of the legacy owner `vin` |
| `schemas.sql` | database | creates schemas `ops` and `models` (owner `vin_core`), schema grants, default privileges (no EXECUTE for PUBLIC, models tables readable by `vin_models`, writable by `vin_batch`) |
| `stage/apply-stage.sh` | STAGE only | backup, `roles.sql`, `schemas.sql`, stage passwords (from the mode-600 env file, never printed), deactivation of the three `@local.test` users, report |
| `stage/deactivate-dev-users.sql` | STAGE only | the `@local.test` development logins (published password) set `is_active = false`; counts only |
| `stage/run-cli.sh` | STAGE only | runs the platform-db CLI against the stage database as `vin_core` |
| `stage/rollback-stage.sql` | STAGE only | removes everything the platform schemas added (not run by any script) |

Order on any database: **roles.sql** (once per cluster) then **schemas.sql** (once per database) then the legacy TypeORM
migrations, then the platform runner (`DB_MIGRATE=true` on ONE API instance, or `node dist/platform-db/cli.js apply`).
Both files are idempotent. Passwords are never in these files; with scram on every `pg_hba` line a role without a password
cannot log in, so a fresh role is inert until the DBA sets its password.

Local development: a developer database that is only owned by one superuser needs the same two files once (run them as that
superuser), because the runner refuses to start without the roles and schemas (it says so, naming the file to run).

What the roles may do (the isolation test in `apps/backend/src/platform-db/test/ops.db.test.js` proves each line on the stage
cluster, over scram, as the real roles):

| Role | Used by | ops | models | public (legacy) |
| --- | --- | --- | --- | --- |
| `vin_core` | Nest API and migration runner | owner | owner | member of `vin`: everything the owner can do, until cutover moves ownership |
| `vin_models` | Python API, estimate workers | functions only (enqueue, claim, heartbeat, complete, fail, cancel, job_status, worker_beat) and `SELECT` on `ops.contract` | `SELECT` everywhere; `INSERT, UPDATE, DELETE` on `estimate_cache`; `INSERT, UPDATE` on `run`; `INSERT` on `run_event` | nothing (views are granted one by one in P1.2; never `users`, `spend_events`, `ai_assessments`) |
| `vin_batch` | batch and gpu workers | same functions and `SELECT` on `ops.contract` | `SELECT, INSERT, UPDATE, DELETE` everywhere | `SELECT` on `copart_lots`, `iaai_lots`, `myauto_listings`; `SELECT, INSERT, UPDATE, DELETE` on the seven dealers tables |
| `vin_backup` | pg_dump | read | read | read (`pg_read_all_data`), no write anywhere |

Per-role limits (`roles.sql`): connection limit 40 each (8 for `vin_backup`), `statement_timeout` and
`idle_in_transaction_session_timeout` per role (`vin_core` 5 min and 5 min; `vin_models` 30 s, 60 s and a 10 s `lock_timeout`;
`vin_batch` 30 min, 15 min and 60 s), none for `vin_backup` (pg_dump holds a snapshot transaction and runs long COPY statements).
They are defaults a DBA tunes; a batch job that needs longer says so in its own session. `schemas.sql` also revokes TEMPORARY on
the database from PUBLIC and grants it to `vin_core` and `vin_batch` by name, so `vin_models` cannot create temporary tables. CONNECT
stays with PUBLIC until cutover (it revokes it after listing every login role of the cluster). `vin_core` is a member of the legacy owner
`vin` so the runner can alter legacy tables: the SECURITY DEFINER functions it owns therefore run with `vin`'s inherited rights too
(pinned `search_path`, no dynamic SQL), and cutover drops the membership together with the ownership move.

Queue access is a second gate inside the job functions (`ops.queue_grant`, checked against `session_user`): `vin_models` may
enqueue `estimate` and `batch` and claim `estimate`; `vin_batch` may enqueue and claim `batch` and `gpu`, and enqueue `estimate`.

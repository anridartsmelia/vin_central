# platform-db

The one SQL migration runner of the platform, the job queue, and the model registry tables. Everything is additive and idempotent
until cutover.

## Layout

    platform-db/
      sql/ops/NNNN_name.sql       ledger-adjacent objects: contract, job queue, audit_log, service_client, v_jobs, legacy grants
      sql/models/NNNN_name.sql    registry, precomputed tables, estimate_cache, grants, contract
      sql/public/                 source_trust, lot time functions, the contract views, upper(vin) indexes, contract 'public'
      sql/dealers/                (later, at cutover) extra files in the same convention
      db/expected.json            the reviewed picture of the catalog (information_schema + grants); the acceptance check compares it
      migrator.ts                 discover, lock, ledger, baseline, apply (shared by the CLI and the Nest service)
      lint.ts sql-split.ts        the additive-migration lint and the statement splitter
      introspect.ts               catalog reader and comparison with db/expected.json
      migrations.service.ts       Nest: applies pending files when DB_MIGRATE=true, before dependants are created
      contract.service.ts         Nest: asserts ops.contract at bootstrap (REQUIRED_CONTRACTS)
      platform-db.module.ts       self-registering module (exports MigrationsService, ContractService, PLATFORM_DB_READY)
      cli.ts                      node dist/platform-db/cli.js apply|status|baseline|lint|expected|gen-expected
      test/                       unit, runner, module and acceptance tests (HOST ONLY, see below)

`nest-cli.json` copies `platform-db/sql/**/*.sql` and `platform-db/db/*.json` to `dist/` (the backend image and the split backend
repository contain only apps/backend, deploy and docs, so the SQL has to travel inside apps/backend).

## Migration files

* `sql/<schema>/NNNN_name.sql`, schema directory in `ops, models, public, dealers`; applied in that schema order, by name inside
  a schema. Numbers are reserved per area: ops and models 0001-0099 the base schema, public 0001-0099 the shared tables,
  ops 0100-0199 the scheduler and sessions, 0200-0299 the VIN reports, ops 0300-0309 the chat assistant.
* One file = one transaction together with its ledger row. A failing file leaves nothing behind.
* First line `-- no-transaction`: runs outside a transaction, one statement at a time (needed for `CREATE INDEX CONCURRENTLY`),
  still under the advisory lock. Such a file MUST be idempotent (`IF NOT EXISTS`), a crash half-way is retried from its start;
  the runner warns about invalid indexes an interrupted build leaves behind.
* Applied files are immutable: the ledger stores the sha256, a changed file is refused (`DriftError`) before anything runs.
  A change is a new file.
* The additive lint (`lint.ts`) refuses pending files that: DROP anything except a function, view, trigger, index or policy of `ops` or
  `models` (from an `ops`/`models` file); TRUNCATE; RENAME; change a column type (with or without the COLUMN keyword); drop inside
  ALTER TABLE; `OWNER TO`; touch roles, system or database settings or `SET ROLE`; contain BEGIN/COMMIT/SAVEPOINT; and, for a LEGACY
  table (anything not qualified `ops.`/`models.` and not created in the same file, in ANY directory): DELETE, UPDATE, INSERT, MERGE or
  COPY on it, `SET NOT NULL`, `ADD COLUMN ... NOT NULL` without a default, inline UNIQUE/PRIMARY KEY/REFERENCES/CHECK, `ADD CONSTRAINT`,
  enable/disable of triggers, rules or row level security, a unique index, a trigger, rule or policy on it, and REVOKE on it. In `public` and
  `dealers` files it also refuses every foreign key and unique constraint or index, and every DO block; in `ops` and `models` files a DO
  block whose body drops, deletes, renames, revokes or changes ownership. A reviewed exception is a comment line
  `-- lint-allow: dml` (or `do-block`, `drop`), logged by the runner as a NOTICE. `ALLOW_DESTRUCTIVE_MIGRATIONS=true` skips the lint (cutover only).
  The lint reads statements, not what a function body does later and not what a function a file merely CALLS does: it is a guard
  against accidents and the obvious, not proof of additivity. Review of every migration file is the real control.
* Write new SQL as `IF NOT EXISTS` / `CREATE OR REPLACE`, and end every new domain with an `ops.contract` upsert.
* Every file must stay re-executable on its own (the runner tests re-run each one). A view that a later file widens cannot be
  re-created by its original file (`CREATE OR REPLACE VIEW` cannot drop a column), so widen a view by adding a NEW view (as
  `ops.v_jobs_api` does) unless you also accept that the old file stops being re-executable.
* Views depend on legacy columns: `public.v_lots`, `v_open_lots`, `v_vehicle_profile_v1` and `ops.v_jobs` read columns of `vehicles`,
  `vehicle_attributes`, `copart_lots`, `iaai_lots` and `scrape_jobs`. PostgreSQL refuses `ALTER COLUMN ... TYPE`, `DROP COLUMN` and
  some renames on a column a view reads, so a later TypeORM migration or a cutover step on those columns fails on a database that has the
  views. Such a change drops, changes and recreates the views (and their grants) in ONE transaction (docs/data-dictionary.md, Conventions).

## Ledger and baseline

`ops.schema_migrations (schema, id, sha256, kind, applied_at, applied_by, duration_ms, no_transaction, note)`.
The legacy TypeORM migrations (`public.migrations`: ids 1-4 and 9-12; ids 5-8 are absent, a known fact) are ADOPTED as rows of
schema `typeorm`, kind `baseline`, plus a `_baseline` marker row that records the gap. The runner never runs them: the app does
(`migrationsRun` with `DB_MIGRATE=true`), before the platform runner (the module injects the DataSource to guarantee that order).
Later TypeORM migrations are adopted the same way on the next run.

## Running it

* In the app: `DB_MIGRATE=true` on the ONE instance that migrates. Other replicas only assert the contract.
* By hand (DBA or CI): `node dist/platform-db/cli.js apply` with `DATABASE_URL` or `PGHOST PGPORT PGUSER PGDATABASE PGPASSWORD`.
  The role must be `vin_core`, or a superuser (the runner then does `SET ROLE vin_core`, so every object is owned by `vin_core`).
* Settings (names only): `DB_MIGRATE`, `MIGRATE_DATABASE_URL` (optional, default `DATABASE_URL`), `MIGRATE_LOCK_TIMEOUT_MS`
  (default 120000), `ALLOW_DESTRUCTIVE_MIGRATIONS`, `CONTRACT_ENFORCE` (default true; `false` only logs a failed contract check).
* The roles and schemas must exist first: `deploy/db/bootstrap/roles.sql` and `schemas.sql` (the runner says so when they do not).

## The job queue (schema ops)

Rows live in `ops.job`; nobody but `vin_core` touches the table. Workers and the Python API use the functions
(`SECURITY DEFINER`, owner `vin_core`, `search_path` pinned, queue access checked against `ops.queue_grant` with `session_user`):

| Function | Returns | Notes |
| --- | --- | --- |
| `ops.enqueue(kind, queue, payload, dedupe_key, capabilities[], priority, max_attempts, run_after, requested_by, request_id)` | `(job_id, created, status)` | a `dedupe_key` that belongs to a LIVE (queued or running) job returns that job with `created = false`; keys are global, prefix them with the kind |
| `ops.claim(worker, queues[], capabilities[], lease_seconds)` | 0 or 1 `ops.job` row incl. `lease_token` | `FOR UPDATE SKIP LOCKED`; priority desc, `run_after`, id; takes over a running job whose lease EXPIRED (attempts + 1); finishes as failed a job whose lease expired with no attempt left |
| `ops.heartbeat(id, token, extend_seconds, progress)` | boolean | true while the lease is held and no cancel was requested |
| `ops.complete(id, token, result)` | boolean | false when the lease was lost |
| `ops.fail(id, token, error, retry, retry_delay_seconds)` | new status or NULL | `queued` (back-off 15 s, 30 s, 60 s ... max 1 h), `failed`, or `cancelled`; NULL when the lease was lost |
| `ops.cancel(id, reason)` | `cancelled`, `cancel_requested`, the terminal status, or NULL | a running job learns about it at its next heartbeat |
| `ops.job_status(id)` | status row with `queue_position` | no lease token, no payload; returned only to the role that enqueued the job, to roles that may claim from its queue, and to `vin_core` (anyone else gets no row, as for an unknown id) |
| `ops.worker_beat(worker, role, queues[], capabilities[], info, pid, host, version)` | void | liveness of an idle worker; `claim` and `heartbeat` also update `ops.worker_heartbeat`. The queues are checked against the caller's grants and the worker name belongs to the role that first used it |
| `ops.reap_expired(queues[])` | integer | vin_core only: requeue or finish every expired lease (the Nest reaper) |
| `ops.audit_log_prune(keep)` | bigint | vin_core only: deletes audit rows older than two years (`keep` can only be 2 years or more); the only way a row leaves `ops.audit_log` |

Rules added by a review (ops/0008 to 0010): capabilities are GRANTED, not declared: `ops.queue_grant.capabilities` lists what
a role may advertise on a queue (`ops.claim` and `ops.worker_beat` refuse anything else with 42501; seeds: `vin_batch` may advertise
`gpu` on `batch` and `gpu`); a payload over 256 kB, a result over 1 MB and a progress or info document over 64 kB are refused (54000);
`ops.cancel` works for the enqueuing role (`ops.job.created_by_role`) and `vin_core`, and returns NULL for anyone else. Contract `ops` = 2.

`ops.v_jobs_api.public_id` (`j<id>` for `ops.job`, `s<id>` for `scrape_jobs`; the same rows as `ops.v_jobs` with the id in front) is the
job id of the API: `ops.job.id` and `scrape_jobs.id` are separate sequences, so `id` alone is ambiguous. `ops.v_jobs` itself is
unchanged, so `ops/0005_v_jobs.sql` stays re-executable (a view cannot lose a column it gained).

Identifiers are `bigint`: node-pg returns them as strings, psycopg as int. A worker holds a job only through its `lease_token`; after the lease is taken over, the old token can neither heartbeat, complete nor
fail. NOTIFY channels: `ops_job_queued` (payload: the queue) and `ops_job_done` (payload `{"id":..,"status":..}`), `serving_changed`
(payload `{"name":..,"snapshot_set_id":..}`, from a trigger on `models.pointer`, delivered at commit).

`ops.v_jobs` = `scrape_jobs` UNION `ops.job` with one status vocabulary. `ops.audit_log` is append-only: UPDATE, DELETE and TRUNCATE are
refused (triggers; the UPDATE and TRUNCATE privileges are revoked from `vin_core`); its owner `vin_core` can still drop the triggers, so
the robust fix is another owner (at cutover). `ops.service_client` stores only the sha256 of a token.

## Tables of schema models

`snapshot`, `snapshot_set`, `pointer`, `model_version`, `run`, `run_event` (the registry writes them) and `unit_catalog`,
`vehicle_unit`, `unit_forecast`, `emerging`, `outcomes`, `leaderboard_summary` (precomputed, keyed by `snapshot_set_id`, `ON DELETE
CASCADE` from `snapshot_set`) and `estimate_cache` (key K, written by the estimate workers). Foreign keys exist only between these new
tables. `models.snapshot_set` has `UNIQUE NULLS NOT DISTINCT (warehouse_id, central_id, derived_id, reference_hash)`: adopting the same
directories twice finds the same set.

The serving pointer (models/0005, contract `models` = 2): `vin_batch` can only READ `models.pointer` and can
register a set only as a `candidate` (trigger `snapshot_set_guard`); it cannot set `status`, `promoted_at` or `assertions`. The pointer
moves through two SECURITY DEFINER functions that take one advisory lock: `models.promote_set(set, expected_serving, report, note,
actor)` records the gate report and flips serving/previous and the statuses (it refuses a report about another set, a report that lacks
any of the six gates or records one as failed, a rejected or missing set, a pointer that moved, and an overridden run without a note of
20 characters), and `models.rollback_pointer(expected_serving, expected_previous, note, actor)`. The report is evidence the caller
supplies, not something the database re-runs: the gates protect against mistakes and casual direct writes, not against a holder of
the `vin_batch` password who forges a report. Likewise the library still unpickles fit files without checking the registered sha256
(a later library change must add that check; `models.model_version` says so).

## Tests (the host only; nothing here runs on the laptop)

    tools/sync-stage.sh --label p11            # laptop: ships the repository to ~/platform/releases/p11/
    tools/sync-stage.sh --tools ci/P1.1.sh     # laptop: ships the verification script
    tools/ci-host.sh P1.1                      # laptop: runs it on the host, log and exit file in ~/platform/logs/ci

`tools/ci/P1.1.sh` builds the backend image context (apps/backend only) under `~/platform/scratch/p11-ctx`, runs `unit.test.js`
(no database), bootstraps the stage cluster twice, applies the migrations twice as `vin_core`, compares the catalog with
`db/expected.json`, runs `ops.db.test.js` (isolation as the real roles, the job functions, 20 parallel claimers, registry, audit),
then `runner.db.test.js` and `module.test.js` on a scratch database restored from the baseline dump, and proves that no legacy row changed.

After an intended SQL change, regenerate the expected picture on a database that has the new migrations:
`deploy/db/bootstrap/stage/run-cli.sh gen-expected --out <file>` (host), copy it to `db/expected.json`, review the diff.

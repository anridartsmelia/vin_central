# ops: the overview behind the Ops screen

`GET /api/ops/overview` (admin and above). One JSON document read straight from Postgres (`ops.v_jobs`, `ops.worker_heartbeat`,
`models.pointer`, `models.snapshot_set`, `models.snapshot`, `models.run`, `ops.audit_log`) and from the backup directory, so it keeps
answering while the Python app is down or restarting (plan section 4g). The only thing it asks Python is whether it is ready
(`GET {MODELS_URL}/readyz`, status only, no credential), and the answer is a field, never a failure.

Registration: `import { OpsModule } from './ops/ops.module';` (see `src/health/README.md`). Exports `OpsService` and `ModelsProbeService`.

## Shape

```
generated_at, database {ok, latency_ms}
queues   [{queue, queued, scheduled, running, failed_24h, succeeded_24h, oldest_pending_s, longest_running_s, workers_alive}]
workers  [{worker, role, host, queues, capabilities, version, current_job_id, started_at, last_seen_at, age_s, state: alive|stale|gone}]
models   {configured, reachable, ready, state, reason, store_generation, assertion_skew_s, latency_ms}
serving  {serving, previous}: {snapshot_set_id, status, promoted_at, promoted_age_s, warehouse_date, central_date, derived_date, data_date, data_age_days}
backup   {configured, last_at, age_s, file, bytes} | {configured:false, reason}
nightly  {max_age_h, steps:[{kind, state, run_id, started_at, finished_at, age_s, duration_s, stale}], recent_runs}
audit    {rows_24h, last_at, written_by_this_process, failed_by_this_process}
attention [{severity: warn|critical, code, message}]
```

Each of queues, workers, serving, nightly and audit is a section `{ok, value}`; one that fails for a reason other than the database being
down is `{ok:false, error:"query_failed", value:null}` (the message stays in the log) and the rest still answer. A database that cannot be
reached makes the whole call 503 `db_unavailable` through the exception filter.

## What "oldest pending" means

`now - min(max(created_at, run_after))` over jobs that are `queued` and already due (`run_after <= now()`). A job delayed into the
future (a retry back-off) is counted as `scheduled`, not as waiting. The view `ops.v_jobs` is read (the legacy `scrape_jobs` plus
`ops.job`, one status vocabulary), so the scrape queue appears beside batch, estimate and gpu.

## Heartbeats

`alive` = seen within `OPS_HEARTBEAT_ALIVE_S` (180 s), `stale` within a day, `gone` beyond (rows older than 7 days are not listed).
The free-form `info` column of a worker is never selected. A queue with a due job older than `OPS_PENDING_WARN_S` (900 s) and no
alive worker advertising it is a **critical** item (`queue_without_worker`); with one it is a warning (`queue_backlog`).

## Nightly steps

State of the last run per step kind in `models.run` (`succeeded|failed|running|queued|cancelled|never_run`), `stale` when the run is
older than `OPS_NIGHTLY_MAX_AGE_H` (36 h). The kinds default to the chain of plan section 6 (`freeze.warehouse`, `freeze.central`,
`derive.chain`, `vinprice.warm`, `dealers.nightly`, `freshness.gate`, `registry.promote`); they are **provisional names**: the nightly pipeline writes
the run records and sets the final kinds, then `OPS_NIGHTLY_KINDS` (comma separated) or `DEFAULT_NIGHTLY_KINDS` in `ops.service.ts`
follows. A failed, non-stale step is an attention item. `ops.pipeline_run` (planned for the nightly pipeline) is not read: it does not exist yet.

## Backup age

The newest `*.dump` under `BACKUP_DIR` or `BACKUP_DIR/daily` by modification time (file name and size only, never a path). On the host
`BACKUP_DIR=$HOME/backups/pg`. Unset (Kubernetes with managed backups) the section says `configured:false` and raises nothing.
Older than `OPS_BACKUP_MAX_AGE_H` (36 h), or configured with no dump, is **critical**.

## Environment keys (names only)

`OPS_CACHE_MS` (5000, the snapshot is shared by the overview, platform health and /metrics), `OPS_PENDING_WARN_S` (900),
`OPS_HEARTBEAT_ALIVE_S` (180), `OPS_BACKUP_MAX_AGE_H` (36), `OPS_SNAPSHOT_MAX_AGE_DAYS` (3), `OPS_NIGHTLY_MAX_AGE_H` (36),
`OPS_NIGHTLY_KINDS`, `BACKUP_DIR`, `MODELS_URL`, `MODELS_PROBE_TIMEOUT_MS`, `MODELS_PROBE_TTL_MS`.

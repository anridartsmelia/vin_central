# scheduler

The part of the API that runs by itself: who is THE scheduler among several replicas, the nightly DAG, the lease reaper for
`ops.job`, retention, and the recovery sweep for AI assessments. Everything here is on stage only until the cutover, and OFF
there by default.

## One scheduler among N replicas

`LeaderLockService` holds a session-level advisory lock, `pg_try_advisory_lock(hashtextextended('vin-platform:scheduler-leader', 0))`,
on a connection of its own. The replica that holds it is the leader; the database releases it when that connection ends, so a killed
leader is replaced within `LEADER_POLL_MS` (2 s on stage tests, 5 s default). This is what makes the cai chart's
`SCHEDULER_ENABLED` default of `true` safe with 2 replicas: every replica may have it on and exactly one schedules.

| Setting (names only) | Default | Meaning |
| --- | --- | --- |
| `SCHEDULER_ENABLED` | `true` | `false`: this instance never schedules and never takes the lock. Stage sets `false` (tools/stage/api.sh). |
| `SCHEDULER_LEADER_LOCK` | `true` | `false`: no election; the instance schedules because `SCHEDULER_ENABLED` is on. One instance only (development). |
| `LEADER_POLL_MS` | `5000` | election and liveness step |
| `SCHEDULER_TICK_MS` | `60000` | the tick (at least 1000) |

**The old flag follows the lock.** `LeaderService.isScheduler` (common/, the flag the discovery scan, the gathering recovery and the
scrape schedule dispatch ask) was a constant. Installing this module makes it a live answer: `false` when disabled; `true` until the
first election has finished (so the boot-time recovery of the gathering service still runs once per instance, as before); then `true`
on the leader only. No file outside this package is edited for that: `LeaderLockService.onModuleInit` redefines the property on the
instance. If common/leader.service.ts is ever rewritten, keep an `isScheduler` property or move these callers to
`LeaderLockService.isLeader`.

Limit, stated plainly: if the leader's connection is cut by the network without the server noticing, the database may give the lock
to another replica while the first still believes it leads, until its next health query fails (at most `LEADER_POLL_MS` plus 5 s).
Everything the leader does is idempotent or uniquely keyed (a scheduled slot, a live dedupe key, the reaper's row locks), so the
overlap is harmless, not invisible. The lock is held per database: two environments sharing one database share one scheduler.

## The tick (leader only)

Each `SCHEDULER_TICK_MS`:

1. `ops.reap_expired()`: an `ops.job` whose lease ran out is requeued while attempts remain, finished after the last one.
2. Pipelines (below): start the runs that are due, move the running ones forward.
3. Retention, once per slot of `RETENTION_CRON` (default `0 4 * * *`, `RETENTION_TZ` default `Asia/Tbilisi`).
4. The AI assessment sweep, every `AI_SWEEP_MINUTES` (default 5).
5. `ops.scheduler_state` row `leader`: which instance, when it last ticked, what it did.

A finished job (`NOTIFY ops_job_done`, heard on the leader's own connection) moves the running pipelines on at once, so the steps of a
DAG follow each other without waiting for the next tick.

Not in the tick, still in `workers/worker-jobs.service.ts` with their `@Cron` and the same leader flag: the scrape schedule dispatch
(`workerSchedules`, all disabled by default) and the scrape lease reaper (`ops.scrape_reap`, every minute). They keep working if this
module is not registered.

## Pipelines (the nightly DAG)

Defined as JSON in `app_settings` key `pipelines`; the format is documented at the top of `pipeline.ts` and checked by
`parsePipelines` (a broken pipeline is reported and does not run; the others are unaffected). The step catalogue (`kind` values) is
the nightly pipeline's: this package only enqueues `ops.job` rows of the named kind and queue and follows them.

* A run is a row of `ops.pipeline_run`, its steps rows of `ops.pipeline_step` (`job_id` points at the `ops.job`). `(pipeline, run_key)`
  is unique and the run key of a scheduled run is the wall-clock slot (`2026-10-21T02:00`), so a slot starts one run even if two
  schedulers ever overlapped. Each step is enqueued with the dedupe key `pipeline:<run id>:<step>`.
* A step runs when all steps it comes `after` ended. `onFail: "stop"` (default) skips what comes after a failed step;
  `"continue"` lets it go on. `when: {step, path, equals}` runs the step only if that earlier step's job result has that value
  (how "dealers is skipped if the freshness gate says no" is written); a skipped step is not a failure.
* A job retry (`ops.fail` with retry) leaves the step `queued`; only the last failure fails the step.
* A slot missed by more than `catchUpMinutes` (default 60) is not started late. A slot that comes while the previous run of the same
  pipeline still runs is recorded as `skipped` (`previous_run_still_running`). `maxRunMinutes` (default 480) cancels a run that
  overran, with its queued jobs.
* The definition is copied into the run (`definition`), so editing it mid-run does not change that run.

## Demo hold

`app_settings` key `demoHold` `{enabled, until?, reason?}`. While active, a pipeline with `holdable: true` (default) does not start a
scheduled run (the slot is recorded as `skipped`, `demo_hold`) and a running one enqueues no further step; what already runs goes on.
Scrape schedules, the reapers and retention are not held. `until` makes it expire by itself. Set it with the CLI:

    node dist/scheduler/scheduler.cli.js hold on --until 2026-10-22T18:00:00Z --reason "investor demo"
    node dist/scheduler/scheduler.cli.js hold off

## Retention (daily)

| What | Kept |
| --- | --- |
| `ops.job_event`, `models.run_event` | 30 days (`EVENT_RETENTION_DAYS`) |
| finished `ops.job` (with their events) | 90 days (`JOB_RETENTION_DAYS`) |
| finished `ops.pipeline_run` (with steps) | 180 days |
| `ops.worker_heartbeat` | 7 days since last seen |
| `ops.audit_log` | 2 years, only through `ops.audit_log_prune()` |
| `collection_runs`, discovery scans that created nothing | 7 days (`DISCOVERY_NOOP_KEEP_DAYS`); every other row is kept |
| `models.estimate_cache` | expired rows; rows of a set that is neither serving nor previous after 7 days |

Never pruned: `spend_events`, `ai_assessments`, `scrape_jobs`. `RETENTION_DRY_RUN=true` or `scheduler.cli.js retention --dry-run`
counts instead of deleting; `RETENTION_ENABLED=false` switches the daily run off.

## AI assessment sweep

`ai/assessment-recovery.service.ts`: a row left `running` by a process that stopped (older than `AI_ASSESSMENT_STALE_MINUTES`,
default 20) becomes `error` with a message that says so, its step list is closed, the cost of the passes that did finish (their
spend events) is written to the row, and a row that already holds a verdict keeps it (it is never re-assessed: one run per VIN).
It has no dependency on the Claude client and makes no model call. Runs once at start-up of an instance that may schedule and then
from the tick. A restart therefore leaves the row `running` for up to the threshold, which is how a replica tells a dead process's
run from its neighbour's live one (there is no owner column).

## Integration (the integrator of app.module.ts)

    import { SchedulerModule } from './scheduler/scheduler.module';     // and SchedulerModule in imports: [ ... ]

No npm dependency, no new environment key that is required. The module asserts `ops.contract` `jobs >= 1` at boot when
`PlatformDbModule` is registered (it should be: it also applies sql/ops/0100 on the instance with `DB_MIGRATE=true`).

## Tests (host only)

`tools/ci-host.sh --detach P2.4` runs everything: `unit.test.js` (cron, definitions, planner, capability rules, job status),
`scheduler.db.test.js` (leader lock, DAG runner, tick, retention, AI sweep), `workers/test/queue.db.test.js` (scrape queue),
`stage-e2e.js` (two real replicas, a killed real vinworker, failover, the hold). `boot-p24.js` starts AppModule plus SchedulerModule
until the integration step registers the module.

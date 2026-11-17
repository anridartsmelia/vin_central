# health: probes, platform health, metrics, request log

Three modules belong together: `src/audit` (the audit writer), `src/ops` (the overview) and this one. Each registers itself; the
integrator of `app.module.ts` adds the lines below. They need nothing that is not already in `apps/backend/package.json`.

## The integrator's edit (app.module.ts)

```ts
// imports, next to the other module imports; REMOVE the old line  import { HealthController } from './health/health.controller';
import { AuditModule } from './audit/audit.module';
import { OpsModule } from './ops/ops.module';
import { HealthModule } from './health/health.module';

@Module({
  imports: [
    // ... existing modules ...
    AuditModule,
    OpsModule,
    HealthModule,
  ],
  // REMOVE the line  controllers: [HealthController],   (HealthModule owns /api/health/*)
  providers: [ /* unchanged: the filter and the four guards */ ],
})
```

`tools/ci/p23/integrate.js` makes exactly this edit to a copy of the file; `tools/ci/P2.3.sh` runs it and boots the result.
No ordering is needed among the three modules. The audit interceptor is registered as a global `APP_INTERCEPTOR` by AuditModule,
so it runs after the four guards of app.module.ts on every route.

## Routes

| Route | Who | Answer |
| --- | --- | --- |
| `GET /api/health/live` | public | `{status:"ok"}`, touches nothing |
| `GET /api/health/ready` | public | `{status}` for an anonymous caller from outside; `{status, db, migrations, models}` (booleans and one word, nothing else) for a direct loopback caller (no proxy header) or a signed-in admin (ready-detail.ts, 2026-10-21). 200, or 503 when the database or the migrations are not fine |
| `GET /api/health/platform` | admin and above | database, migrations and contract versions, models, queues, workers, serving snapshot, backup, nightly steps, audit counters, and `attention` |
| `GET /metrics` | the service port only | Prometheus text. Outside `/api` on purpose |

### Readiness and the models service (a decision for the user)

The plan says `ready` answers 503 when the Python app is down. Taken literally, one Python restart (the store takes seconds to
minutes to load) would take every backend pod out of the Kubernetes Service, and the Nest pages built to survive it (Learn, Ops) would
go dark with it. The deployment plan for DevOps therefore changes the contract to "database and migrations only".
This module therefore defaults to that: **models decide the HTTP status only when `HEALTH_READY_REQUIRES_MODELS=true`**; otherwise
they are reported (`models:false`, `status:"degraded"`) with 200. Both behaviours are tested.

"Migrations current" means: no migration file of this build is missing from `ops.schema_migrations`, none has a different hash, and
`ops.contract` has the versions in `REQUIRED_CONTRACTS`. A ledger row for a file this build does not have (a newer release ran) is
information (`newer_in_database`), not a failure, so a rollback is not refused by its own database. Consequence worth knowing: a new
backend against an unmigrated database (an environment where nobody ran `DB_MIGRATE=true` or the CLI) is not ready.

### /metrics

On the service port, not under `/api`, so the ingress and the web nginx (which route `/api/`) do not publish it. As a second line
of defence a request that carries a proxy header (`X-Forwarded-For`, `Forwarded`, `X-Real-IP`, ...) is answered 404 unless
`METRICS_ALLOW_FORWARDED=true`; with `METRICS_TOKEN` set a bearer token decides instead. Series: request counters and a latency
histogram by method, route TEMPLATE and status (a VIN or an id can never be a label; at most 300 routes), process memory, the audit
counters, and gauges from the ops snapshot: `vc_db_up`, `vc_models_ready`, `vc_jobs_queued|running|failed_24h|oldest_pending_seconds{queue}`,
`vc_workers_alive{role}`, `vc_serving_snapshot_promoted_age_seconds|data_age_days`, `vc_backup_age_seconds`, `vc_nightly_step_ok{kind}`,
`vc_attention_items{severity}`.

## Request log

One JSON line on stdout per request, written when the response ends:

```json
{"ts":"2026-10-20T19:02:11.412Z","level":"info","msg":"request","rid":"7b1f...","user":3,"role":"expert","method":"GET","route":"/api/vehicles/:vin","status":200,"ms":12.4}
```

`user` is the user id (or a service client's name), `route` the route template. Optional: `bytes`, `cache` (an `X-Served-From` that
is not `origin`), `job` (`res.locals.jobId`), `snapshot_set_id` (the response header). Never written: the query string, a header, a
cookie, a body, an email, a VIN. A successful probe is not logged. `REQUEST_LOG=false` turns the lines off (metrics stay).
`LOG_FORMAT=json` makes Nest's own log lines JSON as well (`{ts, level, context, rid, msg}`, secrets in connection strings and bearer
tokens masked); `rid` is the request id of the request being handled (AsyncLocalStorage).

Optional, for main.ts (the integrator): the lines Nest writes BEFORE HealthModule exists (about 40 at boot) are text. To make them JSON
too, create the app with `logger: process.env.LOG_FORMAT === 'json' ? new JsonLogger() : undefined`
(`import { JsonLogger } from './health/json-logger';`). Not done here: main.ts is the integrator's file.

For the gateway: set `res.locals.routeTemplate` (for example `/api/m/vin/{vin}`) and `res.locals.jobId` on a 202 so the line and
the metrics name the real route; without them the gateway's requests are labelled `/api/m/*`.

## Environment keys (names only)

`HEALTH_READY_REQUIRES_MODELS` (default false), `HEALTH_READY_REQUIRES_MIGRATIONS` (default true; an emergency valve for a rollback onto a
database this build does not match, `migrations:false` is still reported), `MODELS_URL`, `MODELS_PROBE_TIMEOUT_MS` (1500), `MODELS_PROBE_TTL_MS` (3000),
`METRICS_ENABLED` (true), `METRICS_TOKEN`, `METRICS_ALLOW_FORWARDED` (false), `REQUEST_LOG` (true), `LOG_FORMAT` (text|json),
`SCHEDULER_ENABLED` (read only to report it). The ops thresholds (`OPS_*`, `BACKUP_DIR`) are in `src/ops/README.md`; the audit keys
(`AUDIT_FAIL_CLOSED`) in `src/audit/README.md`.

## Tests

`src/health/test/unit.test.js` (readiness, platform, metrics, the /metrics gate, request log, JSON logger),
`wiring.test.js` (the real modules, guards and filter in one app with a fake database), `stage-e2e.js` (against two stage APIs).
All three need `nest build` first and run on the host through `tools/ci-host.sh P2.3`.

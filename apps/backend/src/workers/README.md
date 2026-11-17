# workers: the scrape queue and the job status API

`scrape_jobs` stays the queue of the scrapers until it moves to ops.job, and becomes a leased, capability-filtered one. The SQL is
`platform-db/sql/ops/0100_jobs_scheduler.sql` (`ops.scrape_*` functions, new columns, a partial unique index); this directory is
the HTTP face of it. The scraper side is `apps/scrapers/vinworker` (`CAPABILITIES.md`).

## Worker API (`/api/worker-api`, header `X-Service-Token`, scope `worker:claim`)

| Call | Body | Answer |
| --- | --- | --- |
| `POST /claim` | `{workerId, capabilities?[], leaseSeconds?, queue?: "scrape"}` | the job (as the old API returned it) plus `leaseToken`, `leaseExpiresAt`, `leaseSeconds`, `capabilities`, `attempts`, `maxAttempts`; or `{job: null}`. 201 as before. |
| `POST /jobs/:id/running` | `{workerId, leaseToken?}` | the job; 409 when the lease is not the caller's |
| `POST /jobs/:id/heartbeat` | `{workerId, leaseToken, extendSeconds?, progress?}` | 200 `{ok, cancelRequested, leaseExpiresAt}`; a cancel request is 200 with `cancelRequested: true, ok: false`; 409 when the lease is lost |
| `POST /jobs/:id/release` | `{workerId, leaseToken?, reason?}` | 200 `{ok: true}`; the job is pending again and no attempt is lost; 409 when it was not held |
| `POST /jobs/:id/complete` | `{workerId, ok, message?, result?, payload?, source?, leaseToken?}` | the job (201 as before); 409 when the lease is gone. The lease is checked BEFORE the payload is ingested. |
| `GET /jobs`, `GET /known/myauto`, `POST /enqueue` | as before | as before |

* **Capability filter.** A job is handed only to a worker whose capabilities contain everything the job needs: the capabilities of
  its source (`scrape.<source>`, and for AutoHelperBot `office-vpn` as well) plus any listed on the row. The source's capabilities are
  always required, even for a row written without any (the old code), so an AutoHelperBot job cannot reach a worker without
  `office-vpn` whatever the row says. What counts as the worker's capabilities is what it advertises cut down to what its service token
  class may advertise (`ops.service_client.capabilities`); anything else it says is ignored and logged. The old shared token
  (`WORKER_TOKEN_LEGACY=true`) carries no grants: a worker that advertises nothing is taken to be a plain scraper (copart, iaai, myauto).
* **Queue.** A token whose class lists queues may claim only from those (`403 service_scope`).
* **Lease.** The claim grants `leaseSeconds` (30 to 86400; 2700 = the old 45 minutes when the worker does not ask). Every later call
  carries `leaseToken`. A worker that sends no token (one that predates leases) still works: its job is judged by the 45 minute lease.
* **Idle heartbeat.** Every claim, with or without a job, records the worker in `ops.worker_heartbeat` (role `scrape`, its queues and
  capabilities, `info.scrape_job` = `s<id>` while it holds a job).
* **409 body.** The closed set of error codes has no lease code, so the body is the standard one with `code: "bad_request"`, status 409
  and `params.reason: "lease_lost"`. The scraper treats any 409 as "lease lost". Adding `lease_lost` to the closed set
  (docs/contracts, `api-error.ts`) is a one-line change for their owners.
* **Reaper** (every minute, leader only): a job whose lease ran out is requeued with its attempt counted
  (`message`: "lease expired, requeued (attempt n of m used by <worker>)"), and finished as `error` ("lease expired after the last
  attempt") only after `max_attempts` (3). Cancelled, finished and pending jobs are never touched. A row claimed by an old worker (no
  lease) is judged by `claimed_at` older than 45 minutes.
* **Cancel.** `POST /api/workers/jobs/:id/cancel` (and `POST /api/jobs/:id/cancel`): a pending job is cancelled at once; a claimed or
  running one is asked to stop at its next heartbeat; if the worker then reports a failure the job ends `cancelled`, a success stays
  a success.
* **Dedupe.** One live job per source; for AutoHelperBot one live job per VIN (`scrape:autohelperbot:<VIN>`), so several VINs are
  collected side by side. The database enforces it (partial unique index on `dedupe_key` among pending, claimed, running).

## Job status API (`/api/jobs`)

`GET /api/jobs/:id` (`j<n>` for an `ops.job`, `s<n>` for a scrape job), `GET /api/jobs?status=&kind=&queue=&limit=` (admin and above),
`POST /api/jobs/:id/cancel` (admin and above, 200). Body: `schemas/job-status.schema.json` (checked field by field by the e2e run).

* `status`: the database says `queued`, the API says `pending`. `dead_letter`: failed and `attempts >= max_attempts`.
* `error.code` is read from the text: `<code>: <sentence>` written by a worker (the last ` | ` part), the database's own
  `lease expired after the last attempt` (`lease_expired`) and a cancel reason (`cancelled_by_admin`); anything else is
  `internal_error` with the first line, at most 300 characters, never a trace. `retryable` only for `store_unavailable` and `lease_expired`.
* `result_url` is `payload.result_url` of the job (a string starting `/api/`) once it succeeded: **the convention for whoever enqueues a
  per-car job (the compute path) is to put the original request's path and query there.**
* `queue_position` 0 = running, 1 = next (from `ops.job_status` for platform jobs, a count for scrape jobs); `eta_s` is the median
  duration of the last 20 succeeded jobs of the kind (remaining time for a running one, position times the median for a queued one),
  `null` without history.
* Visibility (route policy `jobs.get`): `price.*` jobs by any signed-in user; every other kind by admin and above or by the user who
  requested it (`requested_by` equals the session email, case-insensitive); anyone else gets the same 404 `job_not_found` as for an
  unknown id. `requested_by` is shown to admin and above only. No lease token or secret is in any answer.
* The list reads `ops.v_jobs_detail`, a NEW view (`ops.v_jobs` and `ops.v_jobs_api` are untouched: widening a view would have made
  ops/0005 and ops/0010 non-re-executable, which the migration runner test requires).

## Not changed on purpose

`/api/workers/*` keep their response shapes (the entity does not map the new columns, so no list leaks a lease token).

Their ROLES changed in a review: every `/api/workers/*` route (jobs list, enqueue, cancel, stats, schedules), `/api/scrape/:source`,
`/api/import/:source`, `/api/discovery/*` and `/api/runs` are admin and above, as the "TIGHTENS" rows of docs/contracts/access-matrix.md say (the
tightening used to wait for the screen change; an expert could start scrapers and imports through the API meanwhile). The local `autoastat` spawn
is off unless `ALLOW_LOCAL_SPAWN=true` and its child gets no secret-looking environment key.

`GET /api/jobs/:id` returns `result_url` only to the requester and to admin and above (it names the VIN and the repair figure of the original request).

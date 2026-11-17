# Jobs and the 202 answer

Status: DRAFT for the user's review (P1.5). The server side is built by P2.8 (compute path), P2.4
(job tables, `/api/jobs`) and P2.1 (gateway); the client side by P2.9 (kit) and P3.6 (Car page).
The client rules (polling, states, copy) are in `error-and-states.md` section 5.

## 1. When a request answers 202, and when it never does

| Class | Examples | Behaviour |
| --- | --- | --- |
| Light and catalog | meta, models, glossary, leaderboard, replay, series, price, gauge, maxbid, regime | Synchronous, 10 to 280 ms. Never 202. |
| VIN-independent analytics | emerging, emerging/matrix, forward, unit outlook, duration, pressure, policy, outcomes | Read precomputed rows tagged with `snapshot_set_id`. A **miss** enqueues a job and answers 202. It never computes inline (target after P3.4; until then the unmodified library computes inline in 1 to 4 s and the routes answer 200). |
| Per-car | `/m/lab/vinprice`, `/m/lab/vinprice/estimate`, `/m/vin/{vin}`, `/m/vin/{vin}/prices` | Cache hit: 200 at once. Miss: enqueue, wait up to 2.5 s, then 202. |
| Ops run | `POST /m/ops/jobs` | Always 202 with a job. |

A 202 is **never** a verdict and never an error. Its `status` is `pending` or `warming` and nothing
else (schema `schemas/job-accepted.schema.json`). A per-car route never answers `cannot value`
because of load, a timeout or a warm-up: it answers 202 or 503 `busy` (error-and-states.md).

## 2. The flow for a per-car request

```
 browser            Nest (gateway)                 Python API                    estimate worker
    |  GET vinprice      |                              |                               |
    |------------------->| assertion, audit(vin)        |                               |
    |                    |----------------------------->| K = cache key (section 3)     |
    |                    |                              | estimate_cache hit? ----yes---+--> 200 (X-Served-From: cache)
    |                    |                              | no: ops.enqueue(kind='price.estimate',
    |                    |                              |     queue='estimate', dedupe_key=K)   (idempotent)
    |                    |                              | LISTEN ops_job_done: wait <= 2.5 s              |
    |                    |                              |                         claim, fit/load, write cache
    |                    |                              |<--------- NOTIFY ops_job_done ----------------|
    |                    |                              | cache hit now? --yes--> 200 (X-Served-From: computed)
    |                    |                              | still no: 202 {job_id, status_url, eta_s, ...}
    |<-------------------| 202 + Location + Retry-After |                               |
    |  poll GET /api/jobs/{id}   (Nest answers; works even if Python is down)           |
    |  ... status succeeded ...                                                          |
    |  GET result_url (the original request) ----------------------------------------> 200 from cache
```

The database channels are `ops_job_queued` (payload: the queue) and `ops_job_done` (payload:
`{"id": <ops.job.id>, "status": "succeeded|failed|cancelled"}`); the LISTEN is a convenience, the cache row
and `ops.job_status` are the truth (a missed notification costs a poll, not a result).

The poll is answered by **Nest** from `ops.v_jobs`, so it keeps working while Python restarts.
The result is fetched by repeating the original request, so there is exactly one answer shape
(answer-contract.md) whether the answer was instant or came after a job. The job status body carries
no numbers.

## 3. The cache key and the dedupe key (one value, K)

`K = sha256` of a canonical JSON (sorted keys, no whitespace, numbers as the library prints them)
of exactly these inputs:

1. the car as the library receives it: make, model, year, mileage_km, damage, title, fuel, drive,
   body, transmission, customs, est_retail_usd, engine_l, and `current_bid` with its `kind` **only
   when the bid is used by the decision** (`decision_use` is `used` or `final_price`). A stale or
   ageless bid is removed from the car before pricing, so an ignored bid can never floor the
   auction draws of the deal;
2. `repair` and the bid policy (capital_rate, margin_pct, risk_factor, repair_contingency, carry_in_bid);
3. `as_of`, the UTC calendar day the price is for;
4. `snapshot_set_id`;
5. `FIT_VERSION`.

Not in the key: `lang`, the request id, the user, the headers. Language changes sentences, never
numbers.

**Decision recorded here, and a deviation from the plan's wording to confirm with P2.8:** the plan
lists the key as "profile fields, repair, mileage, snapshot_set_id, FIT_VERSION". It must also
contain `as_of`, the bid policy and the used bid, because the library's answer depends on all
three: the sale date and the resale curve move with `as_of`, and the max bid moves with the policy.
Without them a cached answer from yesterday would be served as today's, or a policy change would
silently return the old number.

A pointer flip changes `snapshot_set_id`, so every key changes and nothing stale is ever served.
Old rows are removed by the retention job (P2.4), not by time.

## 4. The 202 body

```
HTTP/1.1 202 Accepted
Location: /api/jobs/j48213
Retry-After: 2
X-Request-Id: 7b1f6c2e-...
Content-Type: application/json

{ "status": "pending", "rid": "7b1f6c2e-...", "job_id": "j48213", "status_url": "/api/jobs/j48213",
  "kind": "price.estimate", "queue": "estimate", "eta_s": 7, "queue_position": 1,
  "poll_after_ms": 1500, "retry_after_s": 2,
  "result_url": "/api/m/lab/vinprice?vin=...&as_of=2026-10-20", "snapshot_set_id": 1 }
```

| Field | Meaning |
| --- | --- |
| `status` | `pending`: a job exists and will finish. `warming`: the system cannot price yet (below). |
| `job_id`, `status_url` | Opaque id (`j<n>`, section 5) and the Nest URL to poll. `job_id` may be absent for `warming` when no warm job exists. |
| `kind`, `queue` | `ops.job.kind` and queue (`estimate`, `batch`, `gpu`). |
| `eta_s` | Best estimate of seconds to completion, from the median of recent jobs of the kind; null if unknown. A hint, not a promise. |
| `queue_position` | 0 is running now; 1 is next; null if unknown. |
| `poll_after_ms`, `retry_after_s` | Server-chosen first poll delay; equals the `Retry-After` header. |
| `result_url` | The original request, path and query as sent (with `as_of` filled in), to repeat when the job has succeeded. |
| `reason_code` | `warming` only: `fits_loading`, `store_loading` or `pointer_swapping`. |
| `snapshot_set_id` | The serving set the job was queued against. |

### Warming

`warming` means: Python is alive, the question is valid, and the answer cannot be computed **yet**:

- `fits_loading`: the champion fits are not in memory (after a restart, or a code-hash change that
  needs a refit). The stage warm job (P2.8) is the `job_id`; its `eta_s` is the measured cold-fit
  time.
- `store_loading`: the process is up but `/readyz` is false while the store builds. The gateway
  itself answers the per-car routes with this 202 (it polls `/readyz`); every other route answers
  `503 models_unavailable` meanwhile.
- `pointer_swapping`: a promotion is swapping the store; a few seconds.

While warming, no 200 carrying a price is produced. This is the replacement for today's Oracle
headline "Prices are still being prepared", which was a verdict with `call: unknown`; that
`headline_code` no longer exists (answer-contract.md).

## 5. `GET /api/jobs/{id}` (Nest)

Schema `schemas/job-status.schema.json`. One shape for `ops.job` rows and legacy `scrape_jobs` rows
(the `ops.v_jobs` union).

**The id.** `ops.job.id` and `scrape_jobs.id` are independent sequences and both start at 1, so a bare
number is ambiguous. The API's `id` and `job_id` are therefore `ops.v_jobs_api.public_id` (the view Nest reads; `ops.v_jobs` plus this column): `j<number>` for a
row of `ops.job` (for example `j48213`) and `s<number>` for a legacy scrape job (`s22`). The prefix is
part of the opaque id, the poll URL is `/api/jobs/{public_id}`, and an id without a valid prefix is
`404 job_not_found`. Nest resolves the prefix to the origin; `ops.job_status(id)` and the worker SQL
functions take the bare number of an `ops.job` row. (`schemas/job-status.schema.json` and
`job-accepted.schema.json` pin the pattern `^[js][0-9]{1,18}$`.)

**What the database stores and what Nest derives.** The database holds the words below; the fields the
schema adds are computed by Nest, not stored:

| API `status` | `ops.v_jobs.status` for `ops.job` | for `scrape_jobs` (mapped inside the view) | gathering `JOB_STATUS` |
| --- | --- | --- | --- |
| `pending` | `queued` (Nest renames it) | `pending` is shown as `queued`, then renamed the same way | `pending` |
| `running` | `running` (a held lease) | `claimed`, `running` are shown as `running` | `running` |
| `succeeded` | `succeeded` | `success` is shown as `succeeded` | `succeeded` (and `skipped` with `skipped: true`) |
| `failed` | `failed` | `error` is shown as `failed` | `failed` (and `dead_letter` with `dead_letter: true`) |
| `cancelled` | `cancelled` | `cancelled` | none |

Derived by Nest: `dead_letter` = `failed` and `attempts >= max_attempts`; `skipped` only for the gathering
flow (the queue has no such state); `eta_s` from the median of recent jobs of the kind; `queue_position`
from `ops.job_status` (null for legacy rows); `result_url` from the request that created the job (kept in
`ops.job.payload`); `error.code` and `error.retryable` from the stored `ops.job.error` text (below).
There is no `dead` status in the database.

Visibility (route policy `by_kind`): a `price.*` job is shared (identical requests share one job and
the status carries no numbers and no email) but, since 2026-10-21, owner-only: admin and above, its
requester, a user the gateway handed the id to in a 202, or a user with an audited read
(`ops.audit_log`, class vin, outcome ok) of that job's VIN in the last 7 days; anyone else gets the
404 below and the refusal is audited (`jobs.get`, outcome `denied`, at most one row per user per
minute). More than 30 job 404s in 5 minutes answer 429 `rate_limited` for the rest of the window. Every other kind
(batch, gpu, scrape, ops) is readable by admin and above, **or by the user who requested it**: an
expert who starts an AutoHelperBot or myauto collect polls that job, and today both flows are open
to every role. `requested_by` is shown to admin and above only. Anyone who may not read a job gets
`404 job_not_found`, not 403, so ids cannot be probed.
**`result_url` goes only to the requester and to admin and above** (Phase 2 review): it is the original
request, and for a `price.*` job that names a VIN and a repair figure somebody looked up; job ids are
sequential, so showing it to every signed-in user would let any of them list what colleagues looked
up, with no audit row. Another user who polls a shared job gets `result_url: null` and repeats the
request URL of **their own** 202, which carries it (the kit does this: `accepted.result_url`, then the
original URL).
`POST /api/jobs/{id}/cancel` is admin and above.

Failure vocabulary for `error.code`: `lease_expired` (worker stopped answering, retries used up),
`fit_failed`, `store_unavailable`, `cancelled_by_admin`, `promote_gate_failed`, `pointer_moved`,
`internal_error`. A car the engine refuses, a unit with no sales, an unknown model: these are
**results** (200 with `ok: false` or a verdict `unknown`), not failed jobs.

How a code reaches the API when the database keeps only the free text `ops.job.error`: a worker that
fails a job writes the code first, as `<code>: <sentence>` (`ops.fail(id, token, 'fit_failed: no fit for
toyota camry')`). Nest takes the text before the first `: ` when it is one of the codes above. The
database itself writes two texts, which Nest maps: `lease expired after the last attempt` becomes
`lease_expired`, and a cancel reason (`ops.cancel(id, reason)`) becomes `cancelled_by_admin`. Anything
else is `internal_error`, with the sentence as `message` (cut to 300 characters; it is never a stack
trace or an SQL fragment). `retryable` is true only for `store_unavailable` and `lease_expired`.

Who may poll or cancel in the database: `ops.job_status` returns a job only to the role that enqueued
it, to roles that may claim from its queue, and to `vin_core`; to anyone else it returns nothing (the
same as an unknown id). `ops.cancel` works for the enqueuing role and `vin_core`. The Nest rules above
(visibility by kind, admin cancel) sit on top: Nest reads as `vin_core`.

## 6. Retries, leases and what the user sees

- `max_attempts` is 3. A job whose worker dies is requeued when its lease expires (P2.4 reaper),
  `attempts` increments, and the status stays `running` or `pending` from the user's side. Only after
  the last attempt does it become `failed` with `dead_letter: true`.
- The poll shows `queue_position` and `eta_s` changing; it never shows a worker name.
- A second request for the same K while a job is live joins it: same `job_id`, no second job.
  Eight viewers asking for the same car cost one job (P2.8 test).
- `POST /m/ops/jobs` accepts an `Idempotency-Key` header, used as the `dedupe_key` (the same key
  while the first job is live returns the same job).

## 7. Other 202s that exist today, and what happens to them

| Route | Today | Under this contract |
| --- | --- | --- |
| `GET /m/ops/outcomes` | The library answers 202 while it computes the table | Re-shaped into the body above (`kind: ops.outcomes`, queue `batch`) |
| `GET /m/lab/emerging`, `/emerging/matrix`, `/forward` | 200, computed inline, 1 to 4 s | 200 from precomputed rows after P3.4; 202 only on a miss |
| `POST /api/collect/submit` | 202 in the gathering shape, progress read from `/api/vehicles/:vin/status` | Unchanged. It is a collection, not a computation; its vocabulary is the existing gathering one. The two shapes are told apart by route. |
| `POST /api/ai/assess` | Returns a row to poll | Unchanged (AI assessments move to durable jobs in P6.5) |

## 8. Checks that belong to this contract

(P2.8 and P4.1 turn these into tests.)

- 8 simultaneous identical requests produce exactly 1 job and 8 identical `job_id`s.
- 8 requests for 8 different cars return 8 priced answers, some after 202 and a poll; none says "cannot value".
- Killing an estimate worker mid-job requeues the job; it completes once.
- With the champion fits not loaded, a per-car request answers 202 `warming` and never 200.
- The same request with a different `lang` is a cache hit.
- A pointer flip changes K; the first request after it is a miss.
- A stale or ageless bid never changes the cached car (and so never changes K).

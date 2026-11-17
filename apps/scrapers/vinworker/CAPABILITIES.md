# vinworker: capabilities, leases, service token

What the scraper worker says when it claims a job, what it does while it holds one, and what it expects from the
backend. The backend half (the capability filter and lease on the `scrape_jobs` claim, the reaper, the heartbeat and
release routes, the scoped service token) is the backend's job queue and auth. This file is the wire contract both sides build against;
`tests/fakegateway.py` implements it and the unit tests run the worker against it.

No handler changed. Copart, IAAI, myauto and AutoHelperBot run exactly as before.

## 1. Capabilities

| Name | Meaning |
| --- | --- |
| `scrape.copart`, `scrape.iaai`, `scrape.myauto` | this worker can run that source (credentials and network are the operator's job) |
| `scrape.autohelperbot` | this worker can run AutoHelperBot jobs (one VIN's detail page) |
| `office-vpn` | this machine is on the office VPN. AutoHelperBot's site is reachable from there only |

A job needs a set of capabilities. A worker may take it only if its advertised set **contains** that set
(`job.capabilities <@ worker.capabilities`, the test `ops.claim` uses).

Rules the worker enforces on itself (`capabilities.py`):

1. `office-vpn` is advertised only when `OFFICE_VPN=true`. It is never inferred.
2. `scrape.autohelperbot` is never advertised without `office-vpn`. `SOURCES=autohelperbot` or
   `CAPABILITIES=scrape.autohelperbot` without it makes the worker refuse to start (exit 2), not drop the source quietly.
3. A claimed job is checked again: the worker needs the job's listed capabilities, its own `scrape.<source>`, and
   `office-vpn` for source `autohelperbot` **even if the backend did not list it**. A job that fails the check is not
   started: the worker calls `release` (section 3) and goes back to polling. Against a backend that has no
   `release` route the job stays claimed until the backend's own timeout; that is why the filter must live in the backend.

Default advertised set: `scrape.copart scrape.iaai scrape.myauto`; with `OFFICE_VPN=true` also `scrape.autohelperbot`
and `office-vpn`. `vinworker capabilities` prints what a process would send, offline.

The capability names are for the job queue to put on scrape jobs (`ops`/`scrape_jobs.capabilities text[]`): `{scrape.<source>}`,
and `{scrape.autohelperbot, office-vpn}` for AutoHelperBot.

## 2. Credential

`X-Service-Token: <SERVICE_TOKEN>`, client class `worker-scrape`, scope `worker:claim`
(docs/contracts/identity-assertion.md section 3). The legacy shared token (`WORKER_TOKEN`, header `X-Worker-Token`) is
used only when `SERVICE_TOKEN` is empty, and the backend accepts it only while `WORKER_TOKEN_LEGACY=true`. One
credential header per request, never both. Neither value is ever logged or placed in an error message.

## 3. Wire contract (all under `/api/worker-api`)

| Call | Body from the worker | Answer |
| --- | --- | --- |
| `POST /claim` | `{workerId, capabilities[], leaseSeconds, queue:"scrape"}` | a job `{id, source, args, capabilities?, leaseToken, leaseExpiresAt?, leaseSeconds?}` or `{job: null}` |
| `POST /jobs/:id/running` | `{workerId, leaseToken?}` | the job |
| `POST /jobs/:id/heartbeat` | `{workerId, leaseToken, extendSeconds, progress?}` | `{ok, cancelRequested, leaseExpiresAt}`; **409 `lease_lost`** when the token is not the holder's or the job is no longer running |
| `POST /jobs/:id/release` | `{workerId, leaseToken?, reason}` | `{ok:true}`; the job is queued again, no attempt lost. Optional route; a 404 is tolerated |
| `POST /jobs/:id/complete` | `{workerId, ok, message, result, payload, source, leaseToken?}` | the job; **409 `lease_lost`** when the lease is gone |
| `GET /jobs`, `GET /known/myauto`, `POST /enqueue` | as today | as today |

- **An empty claim is the worker's idle heartbeat.** It carries `workerId` and `capabilities`, so the backend records
  "this worker is alive and can do this" (`ops.worker_beat` / `worker_heartbeat`) without a separate call.
- **Lease fields are optional.** An old backend returns none; the worker then runs without heartbeats, as before.
  When `leaseToken` is present every later call carries it. Accepted spellings: `leaseToken|lease_token`,
  `leaseExpiresAt|lease_expires_at`.
- **Heartbeat answers the worker understands:** 200 `{ok:true}`; 200 `{ok:false|true, cancelRequested:true}`
  (cancel: the scrape cannot be interrupted, its result is discarded and the job is completed `ok:false`, "cancelled
  while running"); 409, 410 or a code in `lease_lost|lease_expired|lease_mismatch|job_not_found` (lease lost: no
  `complete` is sent, because another worker may own the job); 404/405/501 without those codes (an old backend: the
  keeper stops, the job carries on); anything else (network, 5xx) is retried at the next beat and is not loss.
  `ops.heartbeat` returns false for both "lease lost" and "cancel requested": the backend's route must answer the first
  with 409 `lease_lost` and the second with 200 `cancelRequested:true`.
- **Complete failing for another reason** (for example the backend's ingest rejected the payload, HTTP 4xx/5xx): the
  worker reports the job failed with that reason, as it did before.
- Error bodies: the platform body (`code`, `message`, docs/contracts/error-and-states.md) and the old Nest body are both read.

## 4. While a job runs

`worker.py` starts a `LeaseKeeper` thread (own HTTP session) when the claim granted a lease. It posts a heartbeat every
`HEARTBEAT_SECONDS` asking for `LEASE_SECONDS` more, until the handler returns. The handler is not touched; what the
keeper learned is applied after it returns (lost: report nothing; cancelled: report failure; otherwise report the result).
SIGTERM still finishes the job in hand first (the heartbeat keeps running through the drain). A worker that dies
mid-job simply stops heartbeating: the backend requeues the job when the lease runs out (the reaper), and a
late `complete` from the dead worker is refused with 409.

## 5. Dry-run mode

`DRY_RUN=true` or `vinworker start --dry-run`: the worker claims, leases, heartbeats and completes jobs with a stub
handler (no browser, no subprocess, no payload, nothing ingested; result `{dryRun:true, source, argKeys}`). It exists
because stage has no scraper credentials. Because it completes real queue rows as successes it refuses to start
unless `BACKEND_URL` is a loopback host and not a live demo port (3001, 5190, 5173, 5180, 8099, 8110, 8600, 5432); the
default `BACKEND_URL` is `http://localhost:3001`, so a dry run always needs an explicit stage URL.
`DRY_RUN_SECONDS` makes the stub "work" for a while, to exercise heartbeats.

## 6. Environment (names only)

| Key | Default | Meaning |
| --- | --- | --- |
| `SERVICE_TOKEN` | none | the `worker-scrape` token (new; replaces `WORKER_TOKEN`) |
| `WORKER_TOKEN` | none | legacy shared token, used only when `SERVICE_TOKEN` is empty |
| `OFFICE_VPN` | `false` | `true` only on the office-VPN machine |
| `SOURCES` | `myauto,copart,iaai` (+`autohelperbot` with `OFFICE_VPN`) | sources this worker serves |
| `CAPABILITIES` | derived | explicit override, comma list, validated by the same rules |
| `QUEUE` | `scrape` | sent as `queue` on a claim |
| `LEASE_SECONDS` | `900` | lease asked for on claim and heartbeat (60 to 86400) |
| `HEARTBEAT_SECONDS` | `60` | heartbeat interval while a job runs (1 to LEASE_SECONDS/3) |
| `DRY_RUN`, `DRY_RUN_SECONDS` | `false`, `0` | section 5 |

`BACKEND_URL`, `WORKERS`, `POLL_SECONDS`, `WORKER_ID`, `HEADLESS`, `SCHEDULES`, the site credentials and the paths are unchanged.
`deploy/services.yaml` and `deploy/CONFIG.md` (not owned here) list the scrape worker's keys;
`OFFICE_VPN`, `SOURCES`, `CAPABILITIES`, `QUEUE`, `LEASE_SECONDS`, `HEARTBEAT_SECONDS`, `DRY_RUN` and `DRY_RUN_SECONDS` are
the new ones to add there (integration step).

## 7. Tests

```
cd apps/scrapers
python -m unittest discover -s vinworker/tests -t . -v       # capabilities, config, client, worker, CLI (fake backend on 127.0.0.1)
python -m vinworker.tests.fake_claim_run                     # real vinworker processes, dry run, fake backend: the AutoHelperBot proof
```

On the host these run through `tools/ci-host.sh P2.5` (`tools/ci/P2.5.sh`). Nothing runs on the laptop.

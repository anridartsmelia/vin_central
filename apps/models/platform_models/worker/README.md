# platform_models.worker and platform_models.server.compute

The compute path of the Python API and the workers that do the work. Host only (nothing here runs on the laptop).

```
 browser -> Nest gateway -> Python API (server/compute)             estimate worker x2             batch worker x1           gpu worker x0-1
                              GET /m/lab/vinprice[/estimate]          claims queue 'estimate'        queue 'batch'             queue 'gpu', capability gpu
                              K = sha256(canonical inputs)            fits loaded in memory          child processes           child processes
                              cache hit        -> 200 (cache)         price.estimate -> cache row    vinprice.warm             gpu.train, gpu.backtest_ai ...
                              fits not loaded  -> 202 warming         heartbeat lease 60 s           backtest.market|segment   one job at a time
                              miss             -> ops.enqueue(K)      SIGTERM drain                  registry.promote|rollback
                                                  wait <= 2.5 s                                       lease 900 s, run rows
                                                  else 202 pending                                  tailer: progress.jsonl -> models.run_event
```

## What changed for a per-car request

Before: the API called the library inline. A fit no process held made the library start a thread inside the API, the 200 body could carry the library's own
`warming` flag, and eight viewers of one car meant eight computations of about 5.5 s on one GIL.

Now (docs/contracts/jobs-202.md, plan section 4): the API validates with the library's own signature, resolves the car with the library's resolver, answers at once whatever
needs no model (not a car, VIN unknown), and otherwise looks K up in `models.estimate_cache`. A miss is `ops.enqueue('price.estimate', 'estimate', dedupe_key 'price.estimate:K')`:
identical requests share one job. The API waits up to 2.5 s (LISTEN `ops_job_done`; the cache row is the truth) and then answers 202 `pending`; repeating the request answers
200 from the cache. While no estimate worker holds the champion fits the answer is 202 `warming` (reason `fits_loading`, the warm job's id when there is one), never a price.

## Entry points

| Process | Command | Role marker | Database role | Cores | Port |
| --- | --- | --- | --- | --- | --- |
| Python API with the compute path | `uvicorn platform_models.server.compute.asgi:app --host $HOST --port $PORT --workers 1` | `api` | vin_models | 0-7 | 8199 (stage) |
| estimate worker | `python -m platform_models.worker.runner estimate` (or `--queue estimate`) | `estimate` | vin_models (`DATABASE_URL_MODELS`) | 0-7 | none |
| batch worker | `python -m platform_models.worker.runner batch` | `batch` | vin_batch (`DATABASE_URL_BATCH`) | 8-39 | none |
| gpu worker | `python -m platform_models.worker.runner gpu` | `gpu` | vin_batch | 8-39 | none |
| tailer | `python -m platform_models.worker.tailer` | `tailer` | vin_batch | 0-7 | none |

All run at nice 10, hold ONE database role's DSN, refuse `ASSERTION_PRIVATE_KEY` and `JWT_SECRET`, and on stage refuse any DSN that is not the stage cluster (5434), the live Oracle
URL and a non-loopback `HOST`. A violation exits with code 78 and a message that names KEYS, never values. `runner ROLE --check` validates the configuration and exits.

## Environment (key names only)

`VIN_STAGE`, `VIN_PLATFORM_ROLE`, `DATABASE_URL_MODELS` | `DATABASE_URL_BATCH`, `DATA_ROOT`, `FIT_VERSION` (part of K, the same value in the API and the workers),
`VIN_ORACLE_URL` (stage: a closed port), `VINPRICE_WARM` (forced 0), `VIN_CENTRAL_HOME`, `VINCENTRAL_ENV`, `PRICE_ENGINE_PACKAGE`, `DEMAND_LAB_HOME`, `PYTHONPATH` (staged library, then apps/models).
Tuning: `WORKER_NAME`, `WORKER_LEASE_S` (estimate 60, batch and gpu 900), `WORKER_HEARTBEAT_S` (15, 60), `WORKER_DRAIN_S` (60, 300), `WORKER_IDLE_S`, `WORKER_NICE`, `WORKER_CORES`,
`WORKER_THREADS` (estimate and tailer: numeric threads, default 1), `COMPUTE_WAIT_S` (API, 2.5), `LIMIT_HEAVY` (API; unset: the compute path raises the heavy class to 16 because a heavy
request now only waits), `PROMOTE_MAX_DERIVED_AGE_DAYS`, `PROMOTE_MAX_CENTRAL_AGE_DAYS`, `PROMOTE_ALLOW_OLDER`, `WARM_TIMEOUT_S`, `BACKTEST_TIMEOUT_S`, `GPU_TIMEOUT_S`, `TAILER_FILES`,
`PLATFORM_TEST_KINDS` (stage only: the test.* job kinds).

## Job kinds

| Kind | Queue | Worker | What |
| --- | --- | --- | --- |
| `price.estimate` | estimate | estimate | prices one car; payload `{key, route, inputs, result_url}`; writes `models.estimate_cache` |
| `vinprice.warm` | batch | batch (child `worker.warm`) | load the champion fits, fit the missing ones; registers new pickles (registry adopt) |
| `backtest.market`, `backtest.segment` | batch | batch | `python -m demandlab.backtest` on a derived directory that is NOT the serving one |
| `backtest.vinprice` | batch | batch | refused unless `acknowledge_serving_write` (it writes into the central results the serving set registers) |
| `registry.promote`, `registry.rollback` | batch | batch | the registry's gates and pointer move, on the batch role |
| `derive.chain` | batch | batch | NOT implemented yet; fails with that message |
| `gpu.train`, `gpu.backtest_ai`, `gpu.vinprice_ai` | gpu | gpu | neural and foundation jobs (implemented, not run yet) |

Failure codes written as `<code>: <sentence>` (docs/contracts/jobs-202.md section 5): `fit_failed`, `store_unavailable`, `pointer_moved`, `promote_gate_failed`, `internal_error`
(plus `invalid_input` and `fits_loading`, which Nest maps to `internal_error` with the sentence).

## The estimate worker's state, and why the API says warming

The worker claims nothing until the champion fits are loaded in its own process (`fits.load(allow_fit=False)`: every fit the CURRENT key names must be on disk; nothing is ever fitted
here). It keeps a `models.run` row (kind `estimate.worker`, status running) fresh every ~15 s with `fits_ready`, the reason and the warm job. The API reads those rows; with none
fresh and ready for the serving set it answers 202 `warming`. When fits are missing the worker asks for the warm job itself (queue batch, dedupe key per serving set and code stamp).
A pointer move makes it not ready again; a body with the library's `warming` flag is never stored.

## Facts measured on the host (2026-10-20, idle host, unmodified library)

* Estimate worker: 20 fits loaded from disk in 4.3 s, RSS about 0.8 GB, restart to ready 6 s; one lookup 5.4 s (resale 0.9 s, new 0.4 s, auction 4 s).
* **OpenMP**: two estimate workers on cores 0-7 with the default thread count do not finish a lookup in 400 s (spin-wait oversubscription of 8 OpenMP threads each); with
  `OMP_NUM_THREADS=1` each answers in 5.7 s with the baseline's canonical hash. The worker sets one numeric thread (WORKER_THREADS) before numpy is imported.
* Cold fit of the champion set (20 fits, three targets) by the warm job: 54 s on the idle host; the refit reproduces the baseline's numbers exactly (only the body's `code.*` digest differs).
* Cache hit through the API: p50 11 ms.

## Not here

The vectorised auction predict, native lazy store and hot swap (the library change set), a queue-depth `503 busy` (needs a SQL function; no migration number is reserved for it yet),
the nightly chain, the freeze, real GPU runs.

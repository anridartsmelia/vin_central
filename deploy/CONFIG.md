# Configuration keys: names only, per service and per environment

Status: draft. This file lists key **names**. It never holds a value,
and a check fails the build if one appears (`docs/contracts/check/validate.py`, section 7).
It is the committed list that the host check compares a names-only listing of the host's
`~/platform/env/*.env` against, and the list `deploy/services.yaml` is generated from.

## 0. Rules for every service

1. **Names, never values.** Documents, logs, tickets and chat carry key names. A value is typed by
   the person who owns it, or generated on the host by `openssl rand` redirected straight into a
   mode-600 file. Nobody reads it back.
2. **Mode 600**, directory 700. On the host the files live in `~/platform/env/`. In Kubernetes the
   same names come from Vault: the Vault build bakes them into the image, so changing a secret
   means rebuilding the image (a DevOps matter, stated in the request).
3. **Parsed, never sourced.** The `.env` parsers here are not multi-line safe and a shell `source`
   would execute a value. A PEM key is therefore stored as **base64 on one line**.
4. **Fail fast.** Every service refuses to start when a required secret is missing, empty or equal
   to a known default (`dev-only-change-me` is not accepted anywhere). The "Required" column says
   which keys stop a boot.
5. **Stage never spends money.** On stage `APIAUCTIONS_API_TOKEN`, `CARFAX_USER`, `CARFAX_PASSWORD`
   and `ANTHROPIC_API_KEY` exist but are **blank**, and scraper credentials are absent.
6. **No key is shared across environments.** Stage, rehearsal and live each have their own
   `JWT_SECRET`, assertion key pair, service tokens and database role passwords.

Legend. Secret: the value must never be printed. New: introduced by the unified platform; the
others exist in the code today.

## 1. Cookie names, per environment

| Environment | Where | `COOKIE_NAME` | `COOKIE_SECURE` | `JWT_SECRET` |
| --- | --- | --- | --- | --- |
| live platform on the host | `http://localhost:3001` through the tunnel | `vc_session` | false | its own |
| stage | `http://localhost:3101`, `3102` | `vc_session_stage` | false | its own |
| cutover rehearsal | `http://localhost:3201` | `vc_session_rehearsal` | false | its own |
| Kubernetes test | `https://vin-central-test.caucasusauto.com` | `__Host-vc_session_test` | true | its own |
| Kubernetes production | `https://vin-central.caucasusauto.com` | `__Host-vc_session` | true | its own |

Browsers scope cookies by host, not port, so two environments on `localhost` share a jar. Distinct
names mean neither overwrites the other, and each server reads only its own name. Details:
`docs/contracts/identity-assertion.md` section 1.

## 2. Nest API (`apps/backend`, role `api`)

Host file `stage-api.env`. Kubernetes: Vault path `test|prod/vin-central/backend`.

| Key | Required | Secret | New | Meaning |
| --- | --- | --- | --- | --- |
| `PORT` | yes | no | | listen port (8080 in Kubernetes; the nginx image proxies to it) |
| `HOST` | no | no | new | bind address; default `0.0.0.0` so DevOps is unaffected, `127.0.0.1` on the host |
| `VIN_PLATFORM_ROLE` | host | no | new | `api`; marks the process for the watchdog allow-list |
| `DATABASE_URL` | yes | yes | | Postgres DSN of role `vin_core` (stage cluster 127.0.0.1:5434 on stage) |
| `JWT_SECRET` | yes | yes | | signs the browser session JWT (HS256). Never distributed to Python. No default accepted. |
| `JWT_EXPIRES_IN` | no | no | | session life, default 12 h, written as a duration |
| `COOKIE_NAME` | yes | no | new | session cookie name, from section 1 |
| `COOKIE_SECURE` | yes | no | new | `true` over HTTPS |
| `FRONTEND_ORIGIN` | yes | no | | exact list of the platform's own origins; the CORS allow-list that makes the CSRF header work. Never "any localhost port". |
| `MODELS_URL` | yes | no | new | the Python API base URL: `http://127.0.0.1:8199` on stage, `http://127.0.0.1:8099` after cutover, a ClusterIP URL in Kubernetes |
| `ASSERTION_PRIVATE_KEY` | yes | yes | new | base64, one line, of a PKCS8 PEM EC P-256 private key. **Only the Nest image holds it.** |
| `ASSERTION_KID` | yes | no | new | the key id Nest signs with, for example `vin-nest-YYYYMM` |
| `WORKER_TOKEN` | no | yes | | the old shared worker token; accepted on `/api/worker-api/*` only while `WORKER_TOKEN_LEGACY` is true |
| `WORKER_TOKEN_LEGACY` | no | no | new | `true` or `false`; remove the key when the old scrapers are retired |
| `SERVE_WEB_DIR` | host | no | new | the built web app directory Nest serves on the host; unset in Kubernetes (nginx serves it) |
| `SCHEDULER_ENABLED` | yes | no | | `true` on the one scheduler leader, `false` on API-only replicas; the leader lock makes a wrong value safe |
| `DB_MIGRATE` | yes | no | | `true` on the one instance that applies migrations under the advisory lock |
| `DB_SYNC` | no | no | | TypeORM auto-create of tables (development only). Must be `false` on the platform; migrations are the only schema path. |
| `SUPERADMIN_EMAIL`, `SUPERADMIN_PASSWORD` | first boot | password: yes | | seeds the first superadmin on an empty database only |
| `APIAUCTIONS_BASE_URL`, `APIAUCTIONS_API_TOKEN` | live | token: yes | | paid VIN source; token blank on stage |
| `NHTSA_BASE_URL` | no | no | | free VIN decoder |
| `CARFAX_BASE_URL`, `CARFAX_USER`, `CARFAX_PASSWORD` | live | password: yes | | paid reports; blank on stage |
| `CARFAX_STORAGE_DIR`, `CARFAX_POLL_INTERVAL_MS`, `CARFAX_MAX_POLLS` | no | no | | CarFax PDF handling and polling |
| `RAD_DIR` | no | no | | absolute path of the scrapers directory (scraper scripts and `data/*.csv`) that the API reads for imports and the myauto sync |
| `MYAUTO_BASE_URL`, `MYAUTO_DELAY_MS` | no | no | | myauto.ge listings client and its politeness delay between pages (ms) |
| `POOL_API_WORKERS`, `POOL_SCRAPER_WORKERS` | no | no | | in-process queue concurrency: fast API lookups get more workers than browser scrapers (defaults 3 and 1) |
| `ANTHROPIC_API_KEY` | live | yes | | AI assessment; **blank on stage** (the route then answers `400 ai_not_configured`) |
| `AI_MODEL`, `AI_EFFORT`, `AI_MAX_IMAGES`, `AI_MAX_IMAGE_BYTES`, `AI_TRANSLATE_MODEL`, `AI_TRANSLATE_EFFORT` | no | no | | AI assessment settings (the `AI_*` family) |
| `STORAGE_DRIVER`, `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_PREFIX`, `S3_REGION`, `S3_FORCE_PATH_STYLE` | no | secret key: yes | | the media bucket (the `STORAGE_*` and `S3_*` families); not the data root |

## 3. Python API (`apps/models`, role `api`)

Host file `stage-models.env`. Kubernetes: Vault path `test|prod/vin-central/models`.

| Key | Required | Secret | New | Meaning |
| --- | --- | --- | --- | --- |
| `PORT`, `HOST` | yes | no | new | `127.0.0.1:8199` on stage, `:8099` after cutover; in Kubernetes a ClusterIP with no ingress |
| `VIN_PLATFORM_ROLE` | host | no | new | `api` |
| `DATABASE_URL_MODELS` | yes | yes | new | DSN of role `vin_models` (read and write on `models` caches, claims jobs through SQL functions, no access to users, spend or AI tables) |
| `PYTHON_TRUSTED_KEYS` | yes | no | new | public key set: one or more `kid:base64(SPKI PEM)` pairs separated by commas; at most two. Public data, but never edited by hand. |
| `SERVICE_TOKEN` | yes | yes | new | this client class's token (`models-api`) for calls to Nest; stored hashed in `ops.service_client` |
| `NEST_URL` | yes | no | new | Nest base URL, used only for service-token calls |
| `DATA_ROOT` | yes | no | new | POSIX data root: `~/platform/data` of the platform account on the host, a shared volume in Kubernetes. Must resolve under that path or the process exits (startup assert). |
| `FIT_VERSION` | yes | no | new | bumped by hand when a numeric change is intended; part of every fit key and cache key |
| `VINPRICE_WARM` | yes | no | | `0` on stage: the warm job, not the API, loads fits |
| `VIN_ORACLE_URL` | stage | no | | set to a **closed local port** on stage so any leak to the live Oracle on 8110 fails loudly; unused once the resolver is in-process |
| `VIN_CENTRAL_HOME`, `VINCENTRAL_ENV` | host | no | new | stage: a directory under `~/platform/run` that has **no** `apps/backend/.env`, and a path inside it. The lab library's dealers code falls back to the LIVE vin-central `.env` (and so the live Postgres) when these, `VIN_CENTRAL_DSN` and `DATABASE_URL` are all absent; `startup_assert` refuses a process that would. Every Python service sets both. |
| `BID_MAX_AGE_HOURS` | no | no | new | N, the longest a seen bid is used in a decision; proposed `6`; echoed in every answer (`answer-contract.md` section 8) |
| `FRESHNESS_FRESH_DAYS`, `FRESHNESS_AGING_DAYS` | no | no | new | thresholds of the freshness banner; proposed `2` and `7` (`answer-contract.md` section 5) |

## 4. Workers

All workers are started with `VIN_PLATFORM_ROLE` set; the watchdog pauses or kills only `batch` and
`gpu`, and never `api`, `estimate`, `tailer`, `supervisor`, `redirector` or `edge-guard`.

| Worker | Role | Host file | Keys |
| --- | --- | --- | --- |
| estimate (x2) | `estimate` | `stage-models.env` | as the Python API: `DATABASE_URL_MODELS`, `DATA_ROOT`, `FIT_VERSION`, `SERVICE_TOKEN`, `VIN_PLATFORM_ROLE`, `VIN_CENTRAL_HOME`, `VINCENTRAL_ENV` |
| batch (x1) | `batch` | `stage-batch.env` | `DATABASE_URL_BATCH`, `DATA_ROOT`, `FIT_VERSION`, `SERVICE_TOKEN`, `VIN_PLATFORM_ROLE`, `VIN_CENTRAL_HOME`, `VINCENTRAL_ENV`, `MARKET_DB_*` for freeze jobs only |
| gpu (x0 or 1) | `gpu` | `stage-gpu.env` | the same as batch |
| tailer | `tailer` | `stage-models.env` | `DATABASE_URL_MODELS`, `DATA_ROOT`, `VIN_PLATFORM_ROLE`, `VIN_CENTRAL_HOME`, `VINCENTRAL_ENV` |
| scrape (xN) | none (not a platform role) | `stage-scrape.env` | `BACKEND_URL`, `SERVICE_TOKEN` (class `worker-scrape`), and on the real hosts `COPART_EMAIL`, `COPART_PASSWORD`, `COPART_SEARCH_QUERY`, `IAAI_EMAIL`, `IAAI_PASSWORD`, `HEADLESS`, `WORKERS`, `POLL_SECONDS`, `SCHEDULES`, `WORKER_ID`, and for AutoHelperBot `AUTOHELPERBOT_EMAIL`, `AUTOHELPERBOT_PASSWORD` |

`DATABASE_URL_BATCH` is the DSN of role `vin_batch`. `MARKET_DB_*` is the read-only ClickHouse
credential (host 10.25.0.114, port 8123); it is present **only** for batch freeze jobs and is not
created on stage until decision D17 is made. The exact names
in the family are fixed with the freeze jobs. The service token of each class is a different value.

## 5. Dealers pipeline adapter

The dealers exporter (`export.py`) reads its settings only from a parsed env **file** and issues
DDL, so until cutover it runs as the owning role `vin` through its own mode-600 file.

| Host file | Keys |
| --- | --- |
| `dealers-owner.env` | `DATABASE_URL` (the owning role `vin`, on the stage cluster), `DEALERS_SCHEMA` (`public` today) |

## 6. Web image (`apps/frontend`, owned by DevOps)

| Key | Required | Meaning |
| --- | --- | --- |
| `API_BASE_URL` | no | default `/api` (same origin, proxied by nginx, no CORS). Written into `/config.js` at container start by `docker-entrypoint.d/40-vin-config.sh`. This contract is unchanged by the platform. |

Kubernetes path `test|prod/vin-central/frontend`.

## 7. Host-only files (`~/platform/env/`, created)

These are the files a names-only listing is compared with. Mode 600 in a mode-700 directory.

| File | Key names |
| --- | --- |
| `stage-pg.env` | `STAGE_PG_SUPERUSER_PASSWORD`, `STAGE_PG_VIN_CORE_PASSWORD`, `STAGE_PG_VIN_MODELS_PASSWORD`, `STAGE_PG_VIN_BATCH_PASSWORD`, `STAGE_PG_VIN_BACKUP_PASSWORD`, `STAGE_PG_VIN_OWNER_PASSWORD` |
| `stage-api.env` | `DATABASE_URL`, `JWT_SECRET`, `COOKIE_NAME`, `ASSERTION_PRIVATE_KEY`, `ASSERTION_KID`, `WORKER_TOKEN`, `APIAUCTIONS_API_TOKEN` (blank), `CARFAX_USER` (blank), `CARFAX_PASSWORD` (blank), `ANTHROPIC_API_KEY` (blank), `HOST` (`127.0.0.1`: main.ts defaults to `0.0.0.0`), `PORT` (`3101`), `VIN_PLATFORM_ROLE` (`api`) |
| `stage-models.env` | `DATABASE_URL_MODELS`, `PYTHON_TRUSTED_KEYS`, `SERVICE_TOKEN`, `HOST` (`127.0.0.1`), `PORT` (`8199`) |
| `stage-batch.env` | `DATABASE_URL_BATCH`, `SERVICE_TOKEN` |
| `stage-gpu.env` | `DATABASE_URL_BATCH`, `SERVICE_TOKEN` |
| `stage-scrape.env` | `SERVICE_TOKEN` (the `COPART_*` and `IAAI_*` keys are absent on purpose) |
| `stage-service-tokens.env` | `SERVICE_TOKEN_MODELS_API`, `SERVICE_TOKEN_WORKER_BATCH`, `SERVICE_TOKEN_WORKER_GPU`, `SERVICE_TOKEN_WORKER_SCRAPE` (plaintext, for the one-time seeding of `ops.service_client`, where only the hash is stored) |
| `dealers-owner.env` | `DATABASE_URL`, `DEALERS_SCHEMA` |

The rows above were compared on 2026-10-20 with a names-only listing of the host's files (values
cut off before they reached the output); the two agree. The files the platform does not have yet:
a ClickHouse file (`MARKET_DB_*`, decision D17) and any paid-API or scraper credential.

## 8. Shapes (placeholders only)

```
COOKIE_NAME=vc_session_stage
COOKIE_SECURE=false
ASSERTION_KID=<kid>
PYTHON_TRUSTED_KEYS=<kid-base64-pairs>
ASSERTION_PRIVATE_KEY=<base64-pem-one-line>
DATABASE_URL_MODELS=<postgres-dsn>
BID_MAX_AGE_HOURS=6
```

A key id matches `^[a-z0-9][a-z0-9._-]{2,31}$`. `PYTHON_TRUSTED_KEYS` and `ASSERTION_KID` agree:
the kid Nest signs with is one of the kids Python trusts. Rotation steps are in
`docs/contracts/identity-assertion.md` section 2.4; in Kubernetes a rotation rebuilds and redeploys
both images because Vault is baked in at build time.

## 9. Which service may hold which secret

| Secret | Nest | Python API and workers | Scrapers | Browser |
| --- | --- | --- | --- | --- |
| `JWT_SECRET` | yes | **never** | never | never |
| `ASSERTION_PRIVATE_KEY` | yes | **never** | never | never |
| `PYTHON_TRUSTED_KEYS` (public) | no | yes | no | no |
| `DATABASE_URL` (`vin_core`) | yes | never | never | never |
| `DATABASE_URL_MODELS`, `DATABASE_URL_BATCH` | no | yes | never | never |
| `SERVICE_TOKEN` | stores the hash | yes (own class) | yes (own class) | never |
| `MARKET_DB_*` | no | batch and gpu only | never | never |
| paid-API keys | live only | never | never | never |

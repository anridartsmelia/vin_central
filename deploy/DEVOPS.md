# VIN Central — deployment specification

Handoff document for whoever deploys and operates the platform. Covers what to
provision, how the pieces fit, every config key, the deploy sequence, and the
constraints that shape the topology.

Manifests live in [`deploy/k8s/`](k8s/). Application-level detail is in
[`docs/architecture/PLATFORM.md`](../docs/architecture/PLATFORM.md).

---

## 1. What gets deployed

Three images, four workloads, one external database.

```
                    Internet
                       │  HTTPS
                 ┌─────▼──────┐
                 │  Ingress   │  vin.<company>.com
                 └──┬──────┬──┘
                /api│      │/
          ┌─────────▼─┐  ┌─▼──────────┐
          │  backend  │  │  frontend  │   nginx + static SPA
          │  2 pods   │  │  2 pods    │
          └─────┬─────┘  └────────────┘
                │
   ┌────────────┼──────────────────┐
   │            │                  │
┌──▼──────────┐ │        ┌─────────▼──────────┐
│  backend-   │ │        │  scraper-worker    │  polls the queue over HTTP
│  scheduler  │ │        │  1+ pods           │  (no DB access)
│  EXACTLY 1  │ │        └─────────┬──────────┘
└──┬──────────┘ │                  │
   │            │                  │ + office-based workers
   └────────────┼──────────────────┘   (see §8)
                │
        ┌───────▼────────┐      ┌──────────────┐
        │ Managed Postgres│     │ MinIO (S3)   │  CarFax PDFs
        └────────────────┘      └──────────────┘
```

| Workload | Image | Replicas | Purpose |
| --- | --- | --- | --- |
| `backend` | `vin-central-backend` | 2 | REST API. Cron handlers **disabled**. |
| `backend-scheduler` | `vin-central-backend` | **exactly 1** | Same image. Runs all scheduled work + applies migrations. |
| `frontend` | `vin-central-frontend` | 2 | nginx serving the built SPA. |
| `scraper-worker` | `vin-central-worker` | 1+ | Playwright scrapers, claims jobs from the queue. |

**`backend-scheduler` must never exceed 1 replica.** It owns the interval
dispatcher, the stale-job reaper, the hourly discovery scan, and restart
recovery. Two instances double-fire every cron and can enqueue duplicate
scrape jobs. Its manifest uses `strategy: Recreate` so even a rollout never
overlaps two of them.

---

## 2. Prerequisites (provision before first deploy)

| # | Item | Notes |
| --- | --- | --- |
| 1 | **Managed PostgreSQL 16** | The manifests do not include a database. Needs ~10 GB to start. Use `sslmode=require` in the URL. |
| 2 | **Container registry + pull secret** | See §3. Manifests reference a secret named `gitlab-registry`. |
| 3 | **Node pool labelled `pool: workers`** | The worker's `nodeSelector`. Workers are CPU/memory heavy and should not share nodes with the API. Remove the `nodeSelector` block if you have no dedicated pool. |
| 4 | **Ingress controller + cert-manager** | Manifest assumes a `letsencrypt` ClusterIssuer and host `vin.yourcompany.com` — change both. |
| 5 | **DNS A/CNAME** → ingress load balancer | |
| 6 | **MinIO bucket + service-account keys** | See §6. Only if `STORAGE_DRIVER=s3` (recommended over a PVC). |

**Worker node sizing:** each worker runs a Chromium instance. Budget **2 vCPU /
4 GiB per worker**. Prefer scaling `replicas` (one worker per pod) over raising
`WORKERS` inside a pod.

---

## 3. Images and CI

### Repositories

Three GitLab projects, each with its own `.gitlab-ci.yml` at the root:

| Repo | Contains |
| --- | --- |
| `vin-central-backend` | the API — **plus `deploy/` and `docs/`**, since the manifests span all three services |
| `vin-central-frontend` | the web app |
| `vin-central-scrapers` | vinworker + the Playwright scripts |

Per-project CI/CD variables (Settings → CI/CD → Variables):

| Variable | Value | Flags |
| --- | --- | --- |
| `KUBE_CONFIG` | base64-encoded kubeconfig scoped to the namespace | masked, protected |
| `KUBE_NAMESPACE` | `vin-central` (optional, this is the default) | |

Registry credentials come from GitLab's built-in `$CI_REGISTRY_*` — nothing to set.

### Pipeline

`check → build → deploy` in every repo. `check` runs on every commit (TypeScript
build, or package install + import check for Python — **there is no test suite
yet**; add it to this stage when there is). `build` runs on the default branch,
tagging the image with the commit SHA. `deploy` is **manual** — a backend deploy
can apply database migrations, and a worker deploy interrupts running scrapes,
so both should be a deliberate click.

Backend deploys roll `backend-scheduler` first (so migrations land) before the
API replicas. Doc- and manifest-only commits skip the image build.

### Manual builds

Each application directory is a self-contained Docker build context — nothing
reaches outside its own folder, so the three can live in separate repositories.

```bash
TAG=$(git rev-parse --short HEAD)      # never deploy :latest — rollback needs an immutable tag

docker build -t $REGISTRY/vin-central-backend:$TAG  apps/backend
docker build -t $REGISTRY/vin-central-frontend:$TAG apps/frontend
docker build -t $REGISTRY/vin-central-worker:$TAG   apps/scrapers
docker push $REGISTRY/vin-central-{backend,frontend,worker}:$TAG
```

Manifests carry an `IMAGE_TAG` placeholder; substitute at apply time:

```bash
sed "s|IMAGE_TAG|$TAG|g; s|REGISTRY|$REGISTRY|g" k8s/backend.yaml | kubectl apply -f -
```

Registry pull secret (referenced by all deployments):

```bash
kubectl -n vin-central create secret docker-registry gitlab-registry \
  --docker-server=registry.gitlab.com \
  --docker-username=<deploy-token-user> \
  --docker-password=<deploy-token>
```

| Image | Base | Approx. size | Notes |
| --- | --- | --- | --- |
| backend | `node:20-alpine` | ~250 MB | Multi-stage, prod deps only |
| frontend | `nginx:alpine` | ~50 MB | Static build |
| worker | `mcr.microsoft.com/playwright/python:v1.47.0-jammy` | ~1.8 GB | Chromium included |

---

## 4. Configuration reference

### `vin-central-secrets` — backend + scheduler

| Key | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | ✅ | `postgres://user:pass@host:5432/vin_central?sslmode=require` |
| `JWT_SECRET` | ✅ | Long random string. Rotating it invalidates all sessions. |
| `JWT_EXPIRES_IN` | | Token lifetime, default `12h` |
| `SUPERADMIN_EMAIL` | ✅ | First admin, auto-seeded **only when the users table is empty** |
| `SUPERADMIN_PASSWORD` | ✅ | Change after first login |
| `WORKER_TOKEN` | ✅ | Shared secret with the workers. **Must match `worker-secrets`.** |
| `FRONTEND_ORIGIN` | ✅ | CORS origin, e.g. `https://vin.yourcompany.com` |
| `APIAUCTIONS_API_TOKEN` | ✅ | Paid per call |
| `CARFAX_USER` / `CARFAX_PASSWORD` | ✅ | Paid per report (~$1) |
| `APIAUCTIONS_BASE_URL`, `NHTSA_BASE_URL`, `CARFAX_BASE_URL` | | Defaults are correct |
| `STORAGE_DRIVER` | | `local` or `s3` — see §6 |
| `S3_ENDPOINT` / `S3_BUCKET` / `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | s3 only | The cluster's MinIO. All four required — the pod will not start if any is missing. |
| `S3_PREFIX`, `S3_REGION`, `S3_FORCE_PATH_STYLE` | | Default `carfax/`, `us-east-1`, `true` |
| `ANTHROPIC_API_KEY` | | AI assessments. Paid once per VIN (~$0.25–0.75); a repeat request is refused with 409. **Omit it and the AI endpoints report `configured:false` and the UI hides the trigger** — nothing else breaks. |
| `AI_MODEL` | | Default `claude-opus-5` |
| `AI_EFFORT` | | `low`\|`medium`\|`high`\|`xhigh`\|`max`, default `high`. The damage pass always runs at `max`. |
| `AI_MAX_IMAGES` | | Photos sent to the vision pass, default `8`. The main cost lever. |
| `AI_TRANSLATE_MODEL` | | Model for the Georgian pass, default `claude-sonnet-5`. Measured at ~13c/report against ~32c on `claude-opus-5` for indistinguishable Georgian. |
| `AI_TRANSLATE_EFFORT` | | Default `low`. Translation is transcription, not analysis. |

### Non-secret env (set in the deployment manifests)

| Key | `backend` | `backend-scheduler` | Meaning |
| --- | --- | --- | --- |
| `PORT` | `8080` | `8080` | **8080 — verified running.** The `cai` chart's `containerPort`/`targetPort` are 8080, which is also what the Dockerfile's `EXPOSE` says. Note the discrepancy: this project's `.gitlab-ci.yml` sets `APPLICATION_PORT: "3001"`, which looks authoritative and is not — the chart does not take the port from it. Do not "fix" PORT to 3001 on the strength of that variable; ask DevOps to drop or correct it instead. |
| `DB_SYNC` | `false` | `false` | `true` lets TypeORM auto-create schema — **dev only** |
| `DB_MIGRATE` | `false` | `true` | Applies pending migrations on boot. Exactly one writer. |
| `SCHEDULER_ENABLED` | `false` | `true` | Gates all cron + restart-recovery work |

### `worker-secrets` — scraper workers

| Key | Required | Description |
| --- | --- | --- |
| `WORKER_TOKEN` | ✅ | Must equal the backend's |
| `COPART_EMAIL` / `COPART_PASSWORD` | | Copart login |
| `IAAI_EMAIL` / `IAAI_PASSWORD` | | IAAI login |
| `AUTOHELPERBOT_EMAIL` / `AUTOHELPERBOT_PASSWORD` | | Needs office VPN (§8) |
| `AUTOASTAT_EMAIL` / `AUTOASTAT_PASSWORD` | | Manual tool only |

### Worker non-secret env

| Key | Default | Meaning |
| --- | --- | --- |
| `BACKEND_URL` | — | `http://backend:3001` in-cluster; the public ingress URL for office workers |
| `WORKERS` | `1` | Worker processes per pod. Each = one Chromium. |
| `POLL_SECONDS` | `10` | Queue poll interval |
| `HEADLESS` | `true` | `false` only for interactive debugging |
| `PROFILES_DIR` | `/app/profiles` | Playwright login sessions (mounted volume) |
| `HEARTBEAT_FILE` | `/tmp/vinworker-heartbeat` | Liveness probe target |
| `SCHEDULES` | empty | Optional local scheduler, e.g. `myauto=60`. Leave empty in-cluster — the backend owns scheduling. |

---

## 5. Deploy sequence

```bash
kubectl apply -f k8s/namespace.yaml

kubectl -n vin-central create secret docker-registry gitlab-registry ...   # §3

# Secrets: fill two plain KEY=value files (start from the .env.example files
# in the backend and scrapers repos), then generate both Secrets at once.
# This avoids hand-editing YAML — the S3 secret key in particular
# is easy to break with wrong quoting. It also fails if the two WORKER_TOKEN
# values disagree, which would otherwise 401 every worker.
./make-secrets.sh backend.env worker.env | kubectl apply -f -

# Apply backend first — the frontend's nginx resolves the `backend` service
# name at startup and will crash-loop if the Service does not exist yet.
kubectl apply -f k8s/backend.yaml
kubectl -n vin-central rollout status deploy/backend-scheduler   # runs migrations
kubectl apply -f k8s/frontend.yaml -f k8s/worker.yaml
```

Verify:

```bash
kubectl -n vin-central get pods
curl -fsS https://vin.<company>.com/api/health/ready
kubectl -n vin-central logs deploy/backend-scheduler | grep -i "Scheduled jobs"
# expect: "Scheduled jobs ENABLED in this instance"
kubectl -n vin-central logs deploy/backend | grep -i "Scheduled jobs"
# expect: "Scheduled jobs disabled in this instance"
```

**Rollback:** `kubectl -n vin-central rollout undo deploy/backend`. This works
only because images are tagged by commit SHA. Note that a rollback does **not**
revert database migrations — see §7.

---

## 6. Blob storage (CarFax PDFs)

`STORAGE_DRIVER` selects where generated files go. Refs are stored
driver-prefixed (`s3:<bucket>/<key>`, `local:<path>`), so switching drivers
never orphans rows written by the previous one — each ref still resolves to the
store that holds it.

**`local`** writes to `CARFAX_STORAGE_DIR` on the container filesystem. In
Kubernetes that needs a **ReadWriteMany PVC**. Without one the PDFs are lost on
every pod restart — and that is not merely inconvenient: `CarfaxService.collect`
calls `storage.exists()` to decide whether it can reuse a cached report, so a
missing file means the report is bought again at roughly $1.

**`s3`** targets any S3-compatible store, which here means the cluster's MinIO.
Preferred: no volume to provision, survives restarts, and shared by every
replica.

What DevOps needs to supply for `s3`:

| Value | Notes |
| --- | --- |
| `S3_ENDPOINT` | in-cluster service URL, e.g. `http://minio.minio.svc.cluster.local:9000`. `http` is fine inside the cluster |
| `S3_BUCKET` | a bucket the app owns, or a shared one plus `S3_PREFIX` |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | a MinIO service account scoped to read/write that bucket only |

Keep `S3_FORCE_PATH_STYLE=true` for MinIO — virtual-host addressing would try
to resolve `<bucket>.minio…` and fail.

Google Drive was evaluated and dropped: a service account has no Drive storage
quota, so uploads must target a Shared Drive (Workspace-only), a Shared Drive
caps at 500,000 items, and Drive has no presigned-URL equivalent so every byte
would proxy through the backend.

## 7. Database & migrations

Schema is owned by **TypeORM migrations**, not `synchronize`.

- `DB_SYNC=false` everywhere in production.
- `DB_MIGRATE=true` on `backend-scheduler` only → exactly one pod applies
  migrations on boot, so API replicas never race on DDL.

**Baselining an existing database** (one previously built by `synchronize`):
the initial migration would try to re-create existing tables. Mark it applied
instead of running it:

```sql
CREATE TABLE IF NOT EXISTS migrations (
  id SERIAL PRIMARY KEY, timestamp bigint NOT NULL, name varchar NOT NULL);
INSERT INTO migrations (timestamp, name)
VALUES (1788336536962, 'InitialSchema1788336536962');
```

A brand-new database needs nothing — the scheduler creates the full schema.

**Migrations are not auto-reverted on rollback.** Treat schema changes as
forward-only: deploy additive migrations first, then the code that uses them.

**Backups:** enable managed-Postgres automated backups (daily + PITR). The
database is the system of record; everything except CarFax PDFs lives there.

---

## 8. Scrapers — the topology constraint

This shapes the deployment and is not a configuration problem.

| Source | In-cluster? | Why |
| --- | --- | --- |
| myauto.ge | ✅ usually fine | Cloudflare, but the persistent profile handles it |
| Copart | ⚠️ unreliable | Imperva bot detection; datacenter IPs + headless are the most-flagged combination |
| IAAI | ⚠️ unreliable | Cloudflare, same reasoning |
| AutoHelperBot | ❌ impossible | Requires the office VPN |

**Recommended: run a worker on an office machine** for Copart/IAAI/AutoHelperBot:

```bash
cd apps/scrapers
pip install -U pip && pip install -e . && python -m playwright install chromium
BACKEND_URL=https://vin.<company>.com \
WORKER_TOKEN=<same as cluster> \
  vinworker start --workers 2
```

Same queue, same token, same ingest path. Jobs appear in **Admin → Workers**
next to in-cluster ones. Keep 1 in-cluster worker for myauto.

Requirements for that machine: always-on, office VPN, Python 3.9+, ~4 GB RAM,
outbound HTTPS to the ingress. Run it under `systemd` so it restarts on boot.

**Scaling:** the backend coalesces to **one live job per source**, so N workers
give parallelism across *different* sources, never two Copart runs at once.

---

## 9. Health, observability, operations

| Workload | Probe |
| --- | --- |
| backend / scheduler | `GET /api/health/ready`, `GET /api/health/live` |
| frontend | `GET /` |
| worker | `exec: vinworker healthcheck --max-age 300` (heartbeat file freshness) |

The worker heartbeat is written by a background thread every 30s, deliberately
independent of job progress — a 30-minute Copart scrape must not look wedged.

**Graceful shutdown:** workers finish the job in hand on SIGTERM;
`terminationGracePeriodSeconds: 150` gives them room. A scrape longer than that
is killed, and the backend's stale-job reaper marks it failed after 45 min.
**Drain workers before planned maintenance** to avoid wasting long scrapes.

**Logs:** all three write structured lines to stdout — no log files, nothing to
rotate. Ship with whatever the cluster already uses.

**Worth alerting on:**
- `backend-scheduler` replicas ≠ 1
- Worker pod restart rate (Chromium OOM → raise memory or lower `WORKERS`)
- Scrape jobs stuck `pending` (no worker is claiming)
- Rising `error` job rate for copart/iaai (bot detection)
- Spend cap approaching (Admin → Settings; CarFax is ~$1/report)

**Cost control is in-app:** a monthly spend cap is enforced before every paid
API call. Set it in Admin → Settings on day one.

---

## 10. Security notes

- All API routes require a JWT except health checks and the worker API.
- The worker API is unauthenticated by JWT and guarded by `WORKER_TOKEN`
  instead — treat that token as a credential of equal weight, and use a
  different value from `JWT_SECRET`.
- Office workers reach the worker API **through the public ingress**. Restrict
  `/api/worker-api/*` by source IP at the ingress if the office has a static IP.
- Secrets are plain Kubernetes Secrets (base64, not encrypted at rest by
  default). Consider sealed-secrets or external-secrets — **do not commit
  `secrets.yaml` or `worker-secrets.yaml`**; both are gitignored.
- CarFax reports are personal vehicle-history data. They are never link-shared;
  access goes through an authenticated endpoint.

---

## 11. Open items before go-live

| Item | Owner |
| --- | --- |
| Provision managed Postgres + backups | DevOps |
| Create registry pull secret, node pool, DNS, TLS issuer | DevOps |
| Set `KUBE_CONFIG` CI/CD variable in each of the 3 GitLab projects | DevOps |
| Fill the MinIO bucket + keys, verify one CarFax fetch | DevOps + app owner |
| Set the ingress host (currently `vin.yourcompany.com`) | DevOps |
| Choose secrets tooling (plain Secrets today) | DevOps |
| Provision the office worker machine | IT |
| Load test to right-size replicas and resources | DevOps |

None of the Kubernetes manifests have been applied to a live cluster yet — they
are reviewed but not cluster-validated. Expect the first apply to surface
environment-specific adjustments (storage classes, ingress annotations,
resource quotas).

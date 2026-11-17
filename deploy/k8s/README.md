# vin-central Kubernetes manifests

## What runs here

| Workload | Replicas | Notes |
| --- | --- | --- |
| `backend` | 2 | API only — `SCHEDULER_ENABLED=false` |
| `backend-scheduler` | **1** | Same image, runs the @Cron work and applies migrations. Keep at 1 |
| `frontend` | 2 | nginx serving the SPA |
| `scraper-worker` | 1+ | vinworker pool; scale replicas for throughput |

The database is **external** (managed Postgres) — set `DATABASE_URL` in the secret.

## Prerequisites

```bash
# 1. Registry pull secret (all deployments reference "gitlab-registry")
kubectl -n vin-central create secret docker-registry gitlab-registry \
  --docker-server=registry.gitlab.com \
  --docker-username=<deploy-token-user> --docker-password=<deploy-token>
```

A `pool: workers` node pool must exist for the worker's `nodeSelector`, or the
pods stay `Pending` — remove that block if you don't have a dedicated pool.

## Apply

```bash
kubectl apply -f namespace.yaml
cp secrets.example.yaml secrets.yaml            # fill in real values
cp worker-secrets.example.yaml worker-secrets.yaml
kubectl apply -f secrets.yaml -f worker-secrets.yaml
kubectl apply -f backend.yaml -f frontend.yaml -f worker.yaml
```

## Images

Manifests carry an `IMAGE_TAG` placeholder — CI substitutes the commit SHA so
rollbacks are possible (`:latest` cannot be rolled back).

```bash
TAG=$(git rev-parse --short HEAD)
docker build -t REGISTRY/vin-central-backend:$TAG  apps/backend
docker build -t REGISTRY/vin-central-frontend:$TAG apps/frontend
docker build -t REGISTRY/vin-central-worker:$TAG   apps/scrapers
docker push REGISTRY/vin-central-backend:$TAG REGISTRY/vin-central-frontend:$TAG REGISTRY/vin-central-worker:$TAG

sed "s|IMAGE_TAG|$TAG|g; s|REGISTRY|$YOUR_REGISTRY|g" backend.yaml | kubectl apply -f -
```

## Schema migrations

`DB_SYNC=false` everywhere — TypeORM no longer auto-creates tables. Only
`backend-scheduler` has `DB_MIGRATE=true`, so exactly one pod applies pending
migrations on boot; the API replicas never race on DDL.

**Baselining an existing database** (one that TypeORM `synchronize` built):
the initial migration would try to re-create existing tables, so mark it as
already applied instead of running it:

```sql
CREATE TABLE IF NOT EXISTS migrations (
  id SERIAL PRIMARY KEY, timestamp bigint NOT NULL, name varchar NOT NULL);
INSERT INTO migrations (timestamp, name)
VALUES (1788336536962, 'InitialSchema1788336536962');
```

A brand-new database needs nothing — the scheduler applies the full schema.

## Storage (CarFax PDFs)

`STORAGE_DRIVER=s3` (the cluster's MinIO, or AWS S3) is recommended in-cluster: no PVC, survives restarts,
shared by every replica. With `local` you **must** attach a ReadWriteMany PVC,
otherwise PDFs are written to one pod's ephemeral disk, are invisible to the
other replica, and disappear on restart while the DB rows still reference them.

Refs are driver-prefixed (`s3:<bucket>/<key>` / `local:<path>`), so files written
before a driver switch keep resolving.

## Scrapers: what actually works in-cluster

- **myauto.ge** — usually fine headless.
- **Copart / IAAI** — expect Imperva/Cloudflare challenges from datacenter IPs.
  Sessions live in the `profiles` volume, but a fresh pod means a fresh login.
- **AutoHelperBot** — requires the office VPN; it cannot work from the cluster.

The reliable pattern for those three is a worker **on an office machine**:

```bash
BACKEND_URL=https://vin.yourcompany.com WORKER_TOKEN=<same-token> \
  vinworker start --workers 2
```

Same queue, same token, same ingest path — the cluster needs no changes, and
`Admin → Workers` shows those jobs alongside in-cluster ones.

## Scaling workers

Two axes: `replicas` (one worker per pod — preferred) and `WORKERS=N` (N
workers in one pod, sharing its CPU/memory). The backend coalesces to one live
job per source, so more workers add throughput across *different* sources.

# Infrastructure Resource Request — VIN Intelligence Platform

**To:** DevOps / IT
**From:** AI team (anri.dartsmelia@caucasusauto.com)
**Date:** 2026-08-22
**Purpose:** Kubernetes cluster + supporting services for the VIN Intelligence Platform production deployment.

---

## 1. What we are deploying

Two business modules on one shared platform:

| Module | What it does |
|---|---|
| **Price Forecast Engine** | Forecasts a car's resale price in Georgia (~6-month horizon) from market sales data — per model-generation regression, monthly refits, backtest grid |
| **Cost & Income Calculator** | Landed cost (auction + shipping + fees + repairs) → expected profit and maximum bid, consuming the forecast |

Three technical layers:

| Layer | Stack | Deployment shape |
|---|---|---|
| Backend | NestJS (API, price engine, orchestration, auth) | K8s Deployment, 2 replicas |
| Frontend | React SPA behind nginx | K8s Deployment, 2 replicas |
| Scrapers | Python + Playwright (Chromium) workers: myauto.ge, Copart, IAAI, autohelperbot, Automarket ingest | K8s Jobs/CronJobs on a dedicated worker node pool |

Plus: **PostgreSQL 16 with pgvector** (single DB for relational + vector search), object storage (PDF reports, raw scrape dumps), **Google Drive for the vehicle image collection** (existing company Workspace — no new infra), and the **Claude API** (AI vehicle-condition reports and grounded chat — external SaaS, budget below, no infra).

---

## 2. Node pools requested

Kubernetes (DOKS/EKS/GKE — any managed K8s; sizes below assume DigitalOcean droplet names, map to equivalents).

| Pool | Nodes | Size per node | Purpose |
|---|---|---|---|
| **apps** | 2 (fixed) | 4 vCPU / 8 GB | Frontend, backend replicas, queue, cron jobs. Two nodes so one can drain. |
| **workers** | 0–3 (autoscale) | 4 vCPU / 8 GB | Playwright scraper pods. Chromium needs ~1 vCPU / 1.5–2 GB per browser; scale to zero when idle. |
| Database | — | managed service (below) | Not in-cluster. |

**Total steady-state: 8 vCPU / 16 GB (apps) + 0–12 vCPU / 24 GB burst (workers).**

## 3. Per-workload resource requests/limits

| Workload | Replicas | CPU req/limit | Mem req/limit | Notes |
|---|---|---|---|---|
| frontend (nginx) | 2 | 100m / 250m | 128Mi / 256Mi | Static + `/api` proxy |
| backend (NestJS) | 2 | 500m / 1000m | 512Mi / 1Gi | API, auth, orchestration, price-forecast serving |
| price-engine refit (CronJob, monthly) | 1 | 500m / 2000m | 1Gi / 4Gi | OLS fits ~135 units + 228-cell backtest grid; runs minutes, bursty |
| scraper worker (Playwright) | 0–4 | 1000m / 1500m | 1.5Gi / 2Gi | One Chromium per pod; keep ≤2 concurrent per node |
| ingest/discovery CronJobs | 1 | 250m / 500m | 256Mi / 512Mi | CSV import, hourly candidate scan, myauto incremental sync |
| RabbitMQ (queue) | 1 | 250m / 500m | 512Mi / 1Gi | Job queue for gathering workers (replaces current in-process queue) |

## 4. Database

**Managed PostgreSQL 16 with the `pgvector` extension enabled** (DO Managed PG, RDS, and Cloud SQL all support it).

| Item | Request | Basis |
|---|---|---|
| Size | **2 vCPU / 4 GB RAM**, upgrade path to 4/8 | Current workload is light; monthly refits are the only heavy queries |
| Storage | **100 GB SSD** | Measured: current platform DB = 39 MB. Year-1 projection: company sales files ~2 GB, myauto ~0.7 GB/yr, platform data ~1 GB, **pgvector ~8 GB** (500k embeddings × 1536 dims + HNSW index), WAL/bloat headroom → ~15 GB real, 100 GB is comfortable |
| HA / standby | Optional at pilot; required before the bidding module goes live | Forecast feeds real purchasing decisions |
| Backups | **Daily automated + PITR**, 14-day retention | The generation map and coefficient version history are business-critical and hand-curated |
| Extensions | `pgvector` | AI report/chat retrieval |

## 5. File & image storage

Split across two systems:

**a) S3-compatible bucket (Spaces/S3), 100 GB** — system files only:
CarFax PDFs (~1 MB each), raw scrape snapshots (JSON/HTML), and acceptance data snapshots (frozen CSVs the price engine's golden numbers are pinned to — must be immutable; versioning ON for the `acceptance-snapshots/` prefix).

**b) Google Drive — vehicle image collection** (company decision: images live in Drive, not the bucket):
- Uses the existing Google Workspace — **no new storage infra**, but check Workspace storage quota (vehicle photos run ~100–300 KB each; 50k vehicles × 10 photos ≈ **75–150 GB/yr**).
- **Ask to DevOps/IT:** a **Google Cloud service account** with Drive API access, a dedicated shared drive (e.g. `VIN-Platform-Images/`) the account can write to, and the service-account JSON key delivered to the cluster as a K8s Secret (`GOOGLE_SERVICE_ACCOUNT_KEY`).
- Egress: workers and backend need `www.googleapis.com` / `drive.googleapis.com` allowed.
- Note: Drive API quotas (~12k requests/min default) are ample for our write volume; reads by the frontend go through the backend (signed/proxied), not directly from browsers to Drive.

## 6. Network & security

- 1 load balancer, TLS terminated (Let's Encrypt or corporate cert), only 443 public.
- Backend and DB **not** publicly exposed; DB reachable from cluster only.
- Secrets via K8s Secrets or a vault: `DATABASE_URL`, `JWT_SECRET`, `APIAUCTIONS_API_TOKEN`, `CARFAX_*`, `ANTHROPIC_API_KEY`, `GOOGLE_SERVICE_ACCOUNT_KEY` (Drive).
- **Egress required from worker pool:** copart.com, iaai.com, myauto.ge/api2.myauto.ge, autohelperbot.com, apiauctions.io, vpic.nhtsa.dot.gov, carfax.studio, api.anthropic.com, static.my.ge (photo source CDNs), drive.googleapis.com + www.googleapis.com (image storage).
- ⚠️ **Special cases DevOps should know:** `autohelperbot.com` is only reachable from the **office VPN** (IP-allowlisted) — its scraper needs either a VPN gateway/sidecar for the worker pool or stays on an office machine pushing data in. `autoastat.com` requires interactive human Cloudflare clearance — cannot run headless in the cluster at all. Copart/IAAI logins may also behave worse from datacenter IPs; if so we fall back to an office runner for those two and the cluster ingests their exports.

## 7. Claude API budget (external SaaS — money, not infra)

Used for AI vehicle-condition reports and per-vehicle grounded chat.

| Item | Unit cost (current list) | Volume assumption | Monthly |
|---|---|---|---|
| Condition report — Claude Opus 5 ($5/$25 per MTok, ~15k in / 2k out) | ~$0.13/report | 1,000 reports | ~$125 |
| Same on Sonnet 5 ($3/$15; intro $2/$10 through 2026-08-31) | ~$0.08/report | 1,000 reports | ~$75 |
| Bulk backfill via Batches API | −50% on the above | one-off | — |
| Chat (short grounded Q&A) | ~$0.03–0.08/conversation | 500 conv. | ~$25–40 |

**Request: $200/month budget cap at pilot, review at 3 months.** Prompt caching (system prompt + vehicle dossier cached) cuts input cost up to ~90% on repeat traffic; the platform already has a spend-cap mechanism that will enforce this cap in software.

## 8. Cost summary (DigitalOcean reference pricing)

| Item | Monthly |
|---|---|
| apps pool — 2 × 4 vCPU/8 GB | ~$96 |
| workers pool — autoscale 0–2 × 4 vCPU/8 GB | $0–96 (≈$50 typical) |
| Managed PostgreSQL 2 vCPU/4 GB + 100 GB | ~$60–100 |
| Object storage 100 GB | ~$5 |
| Google Drive (images) | $0 — existing Workspace (watch quota) |
| Load balancer | ~$12 |
| **Infra total** | **~$225–310 / month** |
| Claude API | $75–200 / month (capped) |
| **Grand total** | **~$300–500 / month** |

Equivalent AWS/GCP sizing runs ~1.5–2× this; the shapes above transfer 1:1.

## 9. Scaling triggers (when to revisit)

| Signal | Action |
|---|---|
| >10 concurrent users or bidding module live | backend to 3 replicas; DB to 4 vCPU/8 GB + standby |
| Full myauto history + whole-market feed | +100 GB DB storage |
| Drive image volume nears Workspace quota | buy Workspace storage add-on, or revisit moving images to the bucket |
| >5,000 AI reports/month | move report generation to Batches API; renegotiate budget |
| Scraper queue wait >30 min | workers pool max 3 → 5 nodes |

## 10. What we do NOT need (explicitly out of scope)

- GPU nodes — no self-hosted models at this stage (Claude API only; GPU fallback is a later roadmap item).
- Multi-region / CDN — single region is fine; users are internal.
- Kafka/Redis cluster — RabbitMQ single node covers current queue volume.

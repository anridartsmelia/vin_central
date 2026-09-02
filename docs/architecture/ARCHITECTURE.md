# VIN Intelligence Platform — Architecture

## 1. Overview

A tool for independent inspection/appraisal experts: input a VIN, the system gathers
all available data about that vehicle through two independent pipelines (commercial/
government API integrations, and web scraping), stores it in a structured data store,
and produces two outputs for the expert:

1. **Data Dossier** — every piece of gathered data, organized by source group, plus photos.
2. **AI Report + Chat** — an automated condition report generated from that data, plus a
   chat assistant the expert can ask follow-up questions, grounded only in that VIN's data.

Goal: help experts assess condition and decide/advise whether a car is worth buying,
faster and with a fuller picture than manually checking multiple sources.

## 2. Users — Phase 1

Independent inspection/appraisal experts only. No client-facing accounts yet.
The data model doesn't block adding client access later — it's just not built in phase 1.

## 3. High-Level Architecture

```
                              ┌───────────────────┐
                              │   Next.js frontend  │
                              │  (expert dashboard)  │
                              └──────────┬────────────┘
                                         │ REST
                                         v
                              ┌───────────────────┐
                              │   NestJS backend     │
                              │ auth, orchestration,  │
                              │ serves data to FE      │
                              └──────────┬────────────┘
                                         │ publishes jobs
                                         v
                              ┌───────────────────┐
                              │      RabbitMQ         │
                              └────┬─────────────┬───┘
                                   │             │
                     ┌─────────────┘             └─────────────┐
                     v                                          v
       ┌───────────────────────┐                 ┌───────────────────────┐
       │ Python API-integrator  │                 │   Python scraper        │
       │       workers            │                 │       workers            │
       │ (Group 2: commercial/   │                 │ (Group 1: auction sites, │
       │  government VIN APIs)   │                 │  marketplaces, dealers)  │
       └───────────┬─────────────┘                 └───────────┬─────────────┘
                    │                                            │
                    └───────────────┬────────────────────────────┘
                                    v
                         ┌───────────────────┐        ┌───────────────────┐
                         │   PostgreSQL          │        │       MinIO            │
                         │ (structured records,   │        │ (photos + raw scrape/   │
                         │  + pgvector for RAG)   │        │  API payload dumps)      │
                         └──────────┬────────────┘        └───────────────────┘
                                   │
                                   v
                         ┌───────────────────────┐
                         │   AI Service (Python)   │
                         │      LangChain            │
                         │ context assembly +        │
                         │ PRIMARY: Claude API         │
                         │ FALLBACK (self-hosted):     │
                         │  - Ollama (CPU, no GPU)    │
                         │  - vLLM (GPU)               │
                         │ fallback options speak      │
                         │ OpenAI-compatible API       │
                         └───────────────────────┘
```

Everything runs on-prem on physical servers, orchestrated with **k3s** (lightweight Kubernetes).

## 4. Components

### Frontend — Next.js (React)
- Expert login/auth
- VIN submission form (manual single-VIN entry for phase 1, no bulk/batch upload) + gathering status
- Data Dossier view (Group 1 + Group 2 data, image gallery)
- AI Report view (structured report, citations link back to raw source rows)
- Chat panel, grounded in the same VIN's data

### Backend API — NestJS
- Auth (expert accounts, phase 1 single role)
- VIN submission endpoint — creates `vin_records` row, publishes jobs to RabbitMQ for both worker pools
- Tracks per-VIN gathering status until both pipelines report done
- Serves Data Dossier, AI Report, and chat data/endpoints to the frontend
- Does **not** talk to the LLM directly — delegates to the AI Service

### Scraping workers — Python (Group 1: scraped data)
- Consume jobs from RabbitMQ
- Scrape auction sites / marketplaces / dealer listings (targets TBD)
- Download images to MinIO
- Normalize and write to `scraped_listings` + `images`
- Keep raw HTML/JSON dumps in MinIO for reprocessing if a scraper breaks

### API-integrator workers — Python (Group 2: API integration data)
- Consume jobs from RabbitMQ
- Call VIN decode/history APIs (NHTSA vPIC free baseline + commercial provider(s), TBD)
- Normalize and write to `api_data_sources` + `vehicle_decode` + `history_events`
- Keep raw API responses for audit/reprocessing

### AI Service — Python + LangChain
- Context assembly: pulls a VIN's full record (both groups + images metadata) from Postgres
- If context is large, retrieval via **pgvector** (Postgres extension, no separate vector DB)
- **Primary provider: Claude API** — best reasoning/instruction-following quality for
  citation-grounded reports and chat, zero model-ops burden, fastest path to a working system.
  This is the default for launch.
- **Fallback provider (self-hosted, activated only if needed — see below):**
  - **No GPU** — Ollama running a small quantized model on CPU (dev/testing)
  - **With GPU** — vLLM running a larger open model (production, concurrent users)
  - Both fallback options expose an OpenAI-compatible API, so switching to them is a
    configuration change, not a rewrite
- Selected by config via a swappable `LLMProvider` interface — report generation and chat
  logic are written once against this interface, regardless of which provider is active
- The self-hosted fallback exists specifically so the platform is never irreversibly locked
  into Claude: if cost, quality, vendor-dependency, or data-residency requirements ever demand
  it, the system can move to fully in-house AI operation via a config change alone
- Produces structured `ai_reports` and answers `chat_messages`, both grounded in stored data only,
  with citations back to the specific source row for every claim

### Data store — PostgreSQL
Structured data, split into two source groups plus a shared layer (see §5).

### Object storage — MinIO
Self-hosted, S3-compatible. Stores photos and raw scrape/API payload dumps.
Same API as AWS S3, so tooling/libraries work unmodified; could migrate to real S3 later
without app changes if ever needed.

### Message broker — RabbitMQ
Connects NestJS (producer) to the two Python worker pools (consumers). Chosen over Redis
for built-in retry/dead-letter support and first-class support in both Nest and Python (Celery/pika).

### Deployment — k3s
All services containerized, running on your on-prem physical servers via k3s.
Chosen over Docker Compose despite more setup overhead, since it supports rolling updates
and scaling across multiple physical servers as the project grows.

## 5. Data Model

### Group 1 — Scraped data
```
scraped_listings
  id, vin_record_id (FK), source_site (copart | iaai | autotrader | craigslist | ...),
  source_url, scraped_at, status (active/sold/removed/error),
  listing_price, seller_info (JSONB), raw_dump_ref (MinIO key),
  normalized_data (JSONB)
```

### Group 2 — API integration data
```
api_data_sources
  id, vin_record_id (FK), provider (nhtsa_vpic | vinaudit | marketcheck | ...),
  fetched_at, status (success/failed/partial), raw_response (JSONB),
  normalized_data (JSONB)

vehicle_decode
  id, vin_record_id (FK), source_id (FK -> api_data_sources),
  make, model, year, trim, engine, ...decoded spec fields...

history_events
  id, vin_record_id (FK), source_id (FK -> api_data_sources),
  event_type, event_date, description, raw_payload (JSONB)
  -- e.g. accidents, title changes, odometer readings, salvage/flood flags
```

### Shared layer
```
vin_records      id, vin, status, created_by (FK -> users), created_at, updated_at

images           id, vin_record_id (FK), origin ('scraped' | 'api'), origin_id (FK),
                 storage_path (MinIO key), image_type, uploaded_at

ai_reports       id, vin_record_id (FK), generated_at, provider_used,
                 report_json, condition_score, risk_flags (JSONB)

chat_messages    id, vin_record_id (FK), user_id (FK -> users),
                 role ('user' | 'assistant'), content, created_at

users            id, email, name, password_hash, role, created_at   -- experts only, phase 1

vin_lookup_history   id, user_id (FK -> users), vin_record_id (FK), first_viewed_at
                 -- one row per (user, VIN) pair; powers each expert's personal dashboard list
```

Design intent: adding a new commercial API or a new scrape target is additive
(new `provider`/`source_site` value), never a schema change.

## 6. AI Report Structure

```
report_json:
  summary_text          — plain-language overview of the car and its story
  condition_score        — { value, scale, confidence }
  risk_flags[]           — { type, severity, description, source_refs[] }
  value_assessment        — { listed_price, estimated_fair_range, notes }  (if pricing data available)
  data_completeness       — { sources_used[], gaps[] }
  recommended_checks[]    — things a human inspector should verify in person
  citations[]             — { claim, source_type ('scraped'|'api'), source_id }
```

Every claim in the report and in chat answers must trace back to a citation — a specific
row in `scraped_listings` or `api_data_sources`. This makes ungrounded claims visible
(no citation = red flag) and lets the expert click through to raw source data before
trusting anything the AI says. This matters more here than in a typical chatbot since
real purchase decisions and liability are on the line.

## 8. VIN Submission Flow

- VIN validated on submission: 17-character format check (alphanumeric, excluding I/O/Q),
  soft checksum warning for North American-format VINs (not a hard block — international
  VINs don't all follow the NA checksum rule)
- New VIN (never searched by anyone in the system): create `vin_records`, publish gathering
  jobs to both worker pools, status = `gathering`; add a `vin_lookup_history` row for the
  submitting expert
- Already-seen VIN (searched by *any* expert before, not just this one): the underlying
  data (`vin_records`, Data Dossier, latest AI report) is a **shared, system-wide cache
  keyed by VIN** — the expert gets it instantly, no wasted paid API calls, regardless of
  who originally gathered it. A `vin_lookup_history` row is added for this expert too, so
  it now shows up on *their* personal dashboard. A manual **"Refresh Data"** button re-runs
  gathering and is visible to whoever's viewing it.
- Refresh re-runs both pipelines and appends new rows rather than overwriting existing
  `scraped_listings`/`api_data_sources` — this builds a history of how a car's data changed
  over time (price drops, relisting, updated title status), and the AI report can reference
  "as of [date]"
- Frontend polls a status endpoint while `gathering` — no WebSocket for phase 1 (low
  concurrency, on-prem, simplicity over real-time push); noted as a fast-follow upgrade

## 9. Job & Status Tracking

```
gathering_jobs
  id, vin_record_id (FK), job_type ('scrape' | 'api'),
  status ('queued' | 'running' | 'success' | 'failed'),
  started_at, completed_at, error_message, retry_count
```
`vin_records.status` derives from its jobs: `gathering` while any job is queued/running,
`ready` once both succeed, `partial` if one succeeded and one failed, `error` if both failed.

## 10. Auth & Roles

- JWT-based auth in NestJS
- Two roles for phase 1:
  - `expert` — submit VINs, view dossiers/reports, chat
  - `admin` — everything an expert can do, plus manage users and see system-wide
    gathering/job status (e.g. which scrapers are currently failing)
- No client role yet (per earlier decision — experts only, phase 1)

## 11. Error Handling & Retries

- RabbitMQ: failed jobs retry with backoff, capped at a small number of attempts (e.g. 3),
  then routed to a dead-letter queue with `gathering_jobs.status = 'failed'` and `error_message` set
- API-integrator workers: retry transient errors (timeouts, 5xx); don't retry 4xx (bad VIN,
  bad key) — fail fast with a clear error type so it surfaces in the UI instead of hanging
- Scraper workers: rate-limit requests per target site, respect robots.txt where applicable,
  log the raw response on failure (to MinIO) for debugging without blocking other jobs

## 12. Secrets Management

- k3s-native Secrets for commercial API keys, DB credentials, MinIO credentials — mounted
  into pods as env vars. Simple, no extra service, appropriate for a small-team MVP.
- Upgrade path: a dedicated secrets manager (e.g. Vault) if the team/credential surface grows.

## 13. Observability & Backups

- Structured JSON logs from every service (Nest, workers, AI service), viewable via k3s pod
  logs for phase 1 — no dedicated log aggregation stack yet (fast-follow: Loki/Grafana)
- k3s liveness/readiness probes on every service, so crashed pods restart automatically
- Scheduled PostgreSQL dumps + MinIO backups to a separate disk (or off-site), on a cron
- Single server for phase 1 — no live failover, accepted risk for MVP; redundancy (replica DB,
  multi-node k3s) is a fast-follow once a second physical machine is available

## 14. CI/CD

- Build Docker images, push to a small self-hosted private registry (or a private Docker Hub repo)
- Apply k3s manifests manually or via a simple deploy script for phase 1 — full automated
  CI/CD (e.g. GitHub Actions triggering deploys) is a fast-follow, not essential for a small
  team shipping directly

## 15. Frontend Screens & Navigation

- **Login**
- **Dashboard** — each expert's personal list of VINs *they've* looked up (via
  `vin_lookup_history`), searchable/filterable by VIN, make/model, status, date. Not a
  team-wide feed. The underlying VIN data itself is shared system-wide though (§8) — if a
  VIN was already gathered by another expert, searching it here is instant and it's added
  to this expert's own list too. VIN submission bar lives here.
- **VIN detail page** — two tabs:
  - *Data Dossier* — Group 2 (API data: decode info, history events) and Group 1 (scraped
    listings, images gallery) as separate sections, each showing source + timestamp,
    with a **"Refresh Data"** button
  - *AI Report & Chat* — report card (summary, condition score, risk flags, value
    assessment, data completeness, recommended checks) with citations that jump to the
    relevant Data Dossier section, a **"Regenerate Report"** button, and the chat panel
- **Admin panel** (admin-only) — user management, system-wide job/gathering status
  (which scrapers are failing), spend tracking dashboard (§16)

## 16. Cost Tracking & Guardrails

- `api_data_sources` gets a `cost_estimate` field, populated per call based on the
  provider's known pricing
- Admin panel shows running spend total (daily/monthly)
- A configurable spend cap (admin-editable) — once hit, paid commercial API calls are
  blocked for new/refresh requests until reset; free sources (NHTSA vPIC) keep working
  regardless of the cap
- The cap check happens server-side in the API-integrator worker before making a paid
  call, not just as a UI-level restriction

## 17. Scraping Legal/Compliance Posture

- Internal-use tool for your expert team — not republishing scraped content publicly,
  which lowers the risk profile considerably
- Technical safeguards: per-site rate-limiting, respecting robots.txt, standard (non-evasive)
  request patterns — no aggressive anti-detection or proxy rotation for phase 1
- Once concrete scrape targets are chosen (§18 Open Items), do a lightweight ToS check per
  site before enabling that scraper in production — informal, doesn't block build work now

## 18. Report Regeneration

- Separate action from data refresh — a **"Regenerate Report"** button on the AI Report
  tab, manually triggered (avoids automatic AI cost/compute firing on every data refresh)
- Each regeneration creates a new `ai_reports` row rather than overwriting — report
  history is preserved, latest shown by default, older ones viewable
- Typical flow: expert clicks "Refresh Data" → reviews updated Data Dossier → clicks
  "Regenerate Report" when ready for an updated AI take

## 19. Open Items

- **Concrete VIN data sources** — which commercial VIN-history API(s) and which scraping
  targets (auction sites, marketplaces, dealer sites). Design is source-agnostic/pluggable,
  so this can be filled in without changing the architecture.
- **GPU hardware** — not yet sourced. Self-hosted AI path starts on Ollama/CPU for dev,
  swaps to vLLM once a GPU is available (config change only, same code).

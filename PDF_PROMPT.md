Create a professional, well-designed PDF project architecture document, 6–11 pages long,
for a project called the **VIN Intelligence Platform**. This document will be used for
internal stakeholder review, so it should look polished: consistent color palette, clear
typography hierarchy, a cover page, page numbers, and — importantly — real diagrams and
tables, not just paragraphs of text. Use box-and-arrow architecture diagrams, a flow/sequence
diagram, an entity-relationship-style table for the data model, and a roadmap/timeline visual
for the MVP plan. Aim for a clean modern tech/product-doc aesthetic (think a well-produced
engineering design doc), not a slide deck.

Structure the document with these sections, using the content below as the source of truth —
do not invent facts beyond what's given, but do expand explanatory prose around it so it reads
as a complete, professional document rather than bullet dumps.

---

## Cover Page
Title: "VIN Intelligence Platform — System Architecture & MVP Plan"
Subtitle: "Phase 1 Design Document"
Include today's date.

## 1. Executive Summary
A tool for independent inspection/appraisal experts: an expert inputs a car's VIN, and the
system automatically gathers all available data about that vehicle from two independent
pipelines — commercial/government API integrations, and web scraping of listings/auctions/
photos. That data is stored in a structured, shared data store. The system then produces two
outputs for the expert: (1) a full "Data Dossier" showing everything gathered, organized by
source, and (2) an AI-generated condition report plus a chat assistant that can answer
questions grounded strictly in that vehicle's data — helping the expert judge condition and
advise clients on whether a car is worth buying, faster and with a fuller picture than manual
research across scattered sources.

Phase 1 users: independent inspection/appraisal experts only (no client-facing accounts yet).
VINs are entered manually, one at a time (no bulk upload in phase 1).

## 2. High-Level System Architecture
Render this as a clear top-to-bottom architecture diagram, then explain each component in
1-2 sentences below it:

- **Next.js (React) frontend** — the expert-facing dashboard, calls the backend over REST
- **NestJS backend API** — handles auth, orchestrates VIN gathering requests, publishes jobs
  to a message queue, serves data to the frontend. Does not talk to the LLM directly.
- **RabbitMQ** — message broker connecting the backend (producer) to two independent Python
  worker pools (consumers). Chosen for reliable delivery, retries, and dead-letter queue
  support, with first-class support in both NestJS and Python.
- **Python API-integrator workers** — call commercial/government VIN data APIs
- **Python scraper workers** — scrape auction sites, marketplaces, and dealer listings, and
  download photos
- **PostgreSQL** — primary structured data store (with the pgvector extension enabled for
  future AI retrieval use)
- **MinIO** — self-hosted, S3-compatible object storage for photos and raw scrape/API
  payload dumps
- **AI Service (Python + LangChain)** — assembles context from a vehicle's stored data and
  generates the report / answers chat, via a swappable LLM backend (see Section 5)

Everything is deployed on-premises on physical servers, orchestrated with **k3s** (a
lightweight Kubernetes distribution), chosen over simpler options like Docker Compose because
it supports rolling updates and scaling across multiple physical machines as the system grows.

## 3. Data Pipeline — Two Independent Source Groups
Explain the deliberate architectural split into two groups, and why: it keeps data
provenance clean, lets each source type be trusted/weighted differently later, and lets the
Python worker pools (and message queues) scale and fail independently of each other.

**Group 1 — Scraped Data** (auction sites, marketplaces, dealer listings)
Table columns: Field | Purpose
- `source_site` — which site the data came from (e.g. auction platform, marketplace, dealer)
- `source_url`, `scraped_at`, `status` (active/sold/removed/error)
- `listing_price`, `seller_info`
- `raw_dump_ref` — pointer to the original raw HTML/JSON kept in MinIO, so a broken scraper's
  parser can be fixed and reprocessed without re-scraping
- `normalized_data` — cleaned, structured version of the listing

**Group 2 — API Integration Data** (commercial VIN-history APIs + free government decode API)
Table columns: Field | Purpose
- `provider`, `fetched_at`, `status`
- `raw_response` — original API payload, kept for audit/reprocessing
- `normalized_data`
- Derived tables: `vehicle_decode` (make/model/year/trim/engine/specs) and `history_events`
  (accidents, title changes, odometer readings, salvage/flood flags), both tied back to the
  API source row that produced them

Both groups feed into a shared layer used everywhere else in the system (Section 4).

**Concrete data sources** (which specific commercial API and which scrape targets) are
intentionally left open/pluggable in this design — adding a new source later is additive
(a new value in `provider` or `source_site`), never a schema or architecture change.

## 4. Shared Data Model
Present as a clean table (Table Name | Key Fields | Purpose):

- `vin_records` — id, vin, status, created_by, created_at — the master row per VIN
- `images` — id, vin_record_id, origin ('scraped'|'api'), origin_id, storage_path, image_type
- `ai_reports` — id, vin_record_id, generated_at, provider_used, report_json, condition_score,
  risk_flags — versioned, never overwritten (see Section 6, Report Regeneration)
- `chat_messages` — id, vin_record_id, user_id, role, content, created_at
- `users` — id, email, name, password_hash, role — experts and admins, phase 1
- `vin_lookup_history` — id, user_id, vin_record_id, first_viewed_at — one row per
  (user, VIN) pair
- `gathering_jobs` — id, vin_record_id, job_type ('scrape'|'api'), status, started_at,
  completed_at, error_message, retry_count — tracks each pipeline's progress per VIN

**Important shared-data behavior to call out clearly (use a callout box or highlighted note):**
Vehicle data is a **shared, system-wide cache keyed by VIN** — if any expert has already
looked up a VIN, another expert searching the same VIN gets the existing data instantly, with
no wasted paid API calls and no re-scraping. However, each expert's **dashboard/search
history is personal** (via `vin_lookup_history`) — you only see VINs *you've* searched, not a
team-wide feed, even though the underlying data itself is shared. A manual "Refresh Data"
button re-runs gathering for anyone viewing a record, appending new rows rather than
overwriting old ones — this builds a history of how a vehicle's data changed over time
(e.g. price drops, updated title status).

## 5. AI Assistant Architecture
Render as a diagram with a shared "context assembly" stage feeding a clearly labeled
**primary path** and a **fallback path** (a good candidate for a labeled flowchart/diagram —
make the primary/fallback distinction visually obvious, e.g. a solid-line box for primary and
a dashed-line box for fallback, not two equal-weight options side by side):

**Shared groundwork:** once a VIN's data is gathered, a context-assembly step builds a
structured package of that vehicle's full record (both data groups + image metadata) from
Postgres.

**Primary path — Claude API**
Context → Claude API call → structured JSON report → stored. Chat reuses the same context per
turn. This is the default, production path: best reasoning quality, native strong performance
on citation-grounded structured output, zero extra infrastructure to build or operate.

**Fallback path — Self-hosted (LangChain), activated only if needed**
Context → (if large, retrieval via pgvector similarity search) → LangChain chain → a locally
served open-source model → structured JSON report → stored. This path exists so the platform
is never irreversibly locked into one external AI vendor — full data control and no per-call
cost once hardware is paid for, at the tradeoff of owning model operations.

The fallback path itself splits by hardware availability, and — worth visually emphasizing —
**this split is a runtime configuration change, not a different codebase**, because both
serving options expose the same OpenAI-compatible API:
- **No GPU:** served via **Ollama** on CPU, small quantized models (e.g. Llama 3.2 3B,
  Qwen2.5 7B quantized) — fine for development, testing, and low-volume use
- **With GPU:** served via **vLLM**, larger models (e.g. Llama 3.1 8B–70B, Qwen2.5 14B–32B) —
  production-grade throughput for multiple experts querying concurrently

A pluggable "LLM provider" interface lets the whole system swap between Claude API, Ollama,
and vLLM via configuration alone — report generation and chat logic are written once. Add a
highlighted callout: the fallback path is kept functional on an ongoing basis specifically so
it's a real, ready option — not a rewrite project — if the day comes to use it.

**Report structure (`report_json`):**
Table: Field | Description
- `summary_text` — plain-language overview of the vehicle and its story
- `condition_score` — value, scale, and a confidence level (based on data completeness)
- `risk_flags[]` — type, severity, description, source references
- `value_assessment` — listed price vs. estimated fair range, if pricing data exists
- `data_completeness` — which sources were used, and any gaps
- `recommended_checks[]` — things a human inspector should verify in person
- `citations[]` — every claim in the report ties back to a specific source database row

Emphasize as a design principle (good candidate for a highlighted callout box): because real
purchase decisions and liability sit on top of this tool, **every claim the AI makes — in the
report or in chat — must cite the specific data row it came from.** An uncited claim is
treated as a red flag, and citations let the expert click straight through to the raw source
data to verify anything before trusting it.

## 6. Frontend & User Experience
Describe the two-view structure per vehicle record, and the screen list:
- **Login**
- **Dashboard** — an expert's personal list of VINs they've looked up, searchable/filterable,
  with a submission bar
- **VIN detail page**, two tabs:
  - *Data Dossier* — Group 1 and Group 2 data plus an image gallery, with a "Refresh Data" button
  - *AI Report & Chat* — the structured report with clickable citations, a chat panel
    answering questions grounded in that vehicle's data only, and a "Regenerate Report" button
    (a separate, manually-triggered action from data refresh, so AI cost/compute isn't spent
    automatically on every data refresh — each regeneration is versioned and kept, not overwritten)
- **Admin panel** (admin role only) — user management, system-wide job/gathering health
  (which scrapers/APIs are failing), and a spend-tracking dashboard

## 7. Access Control & Cost Guardrails
- Two roles in phase 1: `expert` (submit VINs, view dossiers/reports, chat) and `admin`
  (everything an expert can do, plus user management and system-wide visibility)
- JWT-based authentication in NestJS
- Commercial VIN APIs charge per lookup, so cost is tracked explicitly: each paid API call
  records an estimated cost, admins see a running spend total, and a configurable spend cap
  blocks further paid calls once hit (free government decode data keeps working regardless)
  — enforced server-side in the worker itself, not just as a UI restriction

## 8. Operational Foundations
Brief subsections:
- **Error handling & retries** — failed queue jobs retry with backoff (capped attempts) before
  landing in a dead-letter queue; API workers retry transient errors but fail fast on bad
  input; scrapers rate-limit per site and respect robots.txt
- **Secrets management** — Kubernetes-native secrets for API keys and credentials, appropriate
  for a small-team MVP, with a dedicated secrets manager as a future upgrade path
- **Observability & backups** — structured logs per service, k3s health checks for automatic
  pod restarts, scheduled database and object-storage backups to separate disk; single-server
  for phase 1 with redundancy planned as a fast-follow once a second physical machine is available
- **Scraping compliance posture** — pragmatic for an internal-use tool: rate-limiting and
  robots.txt compliance as the main technical safeguards, with a lightweight ToS check done
  per site once concrete scrape targets are chosen
- **CI/CD** — Docker images to a private registry, k3s manifests applied directly for phase 1;
  full automated deploy pipelines are a fast-follow

## 9. MVP Build Roadmap
Render as a visual step timeline/roadmap (numbered, left-to-right or top-to-bottom flow),
grouping into rough phases:

**Foundation:** (1) k3s + core infra (Postgres, RabbitMQ, MinIO, secrets, backups) →
(2) database schema → (3) NestJS backend skeleton (auth, VIN submission/refresh, status,
spend guardrails)

**Data pipelines:** (4) API-integrator worker, starting with the free government decode API,
then a commercial history API once chosen → (5) scraper worker for chosen target sites →
(6) end-to-end orchestration and status tracking

**Product surface:** (7) frontend dashboard + Data Dossier view → (7.5) admin panel →
(8) AI service with context assembly and a pluggable provider, starting on CPU/Ollama →
(9) AI Report view with citations and regeneration → (10) chat

**Hardening & scale-up:** (11) end-to-end testing with real VINs, checking citation accuracy →
(12) GPU-backed fallback readiness: stand up vLLM and verify the Claude-to-self-hosted
config-swap actually works end-to-end, then flip back to Claude (config change only) →
(13) ongoing fallback-path validation, keeping the contingency plan ready without becoming a
rewrite project if it's ever needed

**Explicitly out of scope for phase 1:** bulk/batch VIN upload, client-facing accounts,
multi-server horizontal scaling, model fine-tuning.

## 10. Open Items
Call out clearly as a short "what's left to decide" list:
- Concrete VIN data sources — which commercial VIN-history API(s) and which specific scraping
  targets (auction sites, marketplaces, dealer sites) — architecture is source-agnostic so
  this doesn't block build work
- GPU hardware sourcing — Claude API (the primary provider) doesn't need it; GPU brings the
  self-hosted fallback path to production-grade readiness via Ollama-to-vLLM config swap once
  hardware is available

---

Formatting requirements: use a professional color scheme (e.g. a dark slate/navy for headers
with a single accent color), consistent section numbering matching the outline above, a
diagram for Section 2 (system architecture), a flowchart for Section 5 (AI flows), a table
for Section 4 (data model) and Section 6/7 where relevant, and a roadmap/timeline graphic for
Section 9. Keep prose tight — this is a reference document, not marketing copy. Target 6–11
pages total.

# Phase 1 MVP — Build Plan

Ordered so each step produces something testable before moving on. See ARCHITECTURE.md
for the full design behind each piece.

## Step 0 — Open decisions to resolve before/alongside building
- [ ] Concrete VIN data sources: which commercial VIN-history API(s), which scraping targets
- [ ] GPU hardware sourced (Claude API is the primary provider and doesn't need it; GPU is
      needed to bring the self-hosted fallback path to production-grade readiness — no blocker
      for launch)

## Step 1 — Infra bootstrap
- Stand up k3s on the physical server(s)
- Deploy core infra services into the cluster: PostgreSQL, RabbitMQ, MinIO (with persistent volumes)
- Set up k3s-native Secrets for DB/MinIO/API credentials
- Set up scheduled Postgres + MinIO backups to a separate disk
- Verify each is reachable and durable across a pod restart

## Step 2 — Database schema
- Write Postgres migrations for all tables in ARCHITECTURE.md §5 (including `vin_lookup_history`),
  plus `gathering_jobs` (§9)
- Enable pgvector extension (not used yet, but schema-ready for AI retrieval later)

## Step 3 — NestJS backend skeleton
- Project scaffold, JWT auth module with two roles: `expert`, `admin`
- VIN submission endpoint: validates VIN format (§8), creates `vin_records` row if the VIN
  has never been searched by anyone, publishes a `gathering_jobs` entry + RabbitMQ job per
  worker pool; always adds/updates a `vin_lookup_history` row for the requesting expert
- If VIN already exists (searched by any expert before): return the existing shared record
  instantly instead of re-gathering — just add it to this expert's `vin_lookup_history`
- Refresh endpoint: re-triggers gathering for an existing VIN (manual button, §8)
- Status endpoint: derives `vin_records.status` from `gathering_jobs` (pending/gathering/ready/partial/error)
- Read endpoints: fetch Data Dossier data, AI report, chat history for a given VIN
- Admin endpoints: list users, system-wide job/gathering status, spend total + spend cap config
- Spend cap check: API-integrator worker refuses paid calls once the configured cap is hit (free NHTSA calls unaffected)

## Step 4 — API-integrator worker (Python, Group 2)
- Consume jobs from its RabbitMQ queue, update `gathering_jobs` status as it progresses
- Start with NHTSA vPIC (free, no account needed) to get decode data flowing end-to-end
- Add commercial history API once source is chosen (Step 0)
- Normalize responses, write to `api_data_sources` + `vehicle_decode` + `history_events`
- Keep raw API responses for reprocessing
- Retry policy: back off on transient errors (timeouts/5xx), fail fast on 4xx (§11)

## Step 5 — Scraper worker (Python, Group 1)
- Consume jobs from its RabbitMQ queue, update `gathering_jobs` status as it progresses
- Implement scraper(s) for chosen target site(s) (Step 0)
- Download images to MinIO, normalize listing data
- Write to `scraped_listings` + `images`
- Keep raw HTML/JSON dumps in MinIO for reprocessing if a scraper breaks
- Rate-limit per site, respect robots.txt where applicable (§11)

## Step 6 — Orchestration end-to-end
- NestJS: mark `vin_records.status = ready` once both worker pools report done for a VIN,
  `partial` if only one succeeded, `error` if both failed
- Failed jobs retry with backoff (capped attempts) before landing in a dead-letter queue
- Test: submit a real VIN, confirm data lands in both groups + images in MinIO;
  test refresh on an existing VIN and confirm history accumulates instead of overwriting

## Step 7 — Frontend: auth + dashboard + Data Dossier
- Next.js scaffold, login flow against NestJS auth (expert/admin)
- Dashboard: this expert's personal list of past VIN lookups (via `vin_lookup_history`),
  searchable/filterable, submission bar
- Polling-based live gathering status
- Existing-VIN case (already gathered by anyone): show shared record immediately + "Refresh Data" button
- Data Dossier tab: render Group 1 + Group 2 data, image gallery
- This is your first fully demoable slice: submit a VIN, see everything gathered about it

## Step 7.5 — Admin panel
- User management (create/deactivate expert accounts)
- System-wide gathering/job status view (which scrapers/APIs are failing)
- Spend tracking dashboard + spend cap configuration (§16)

## Step 8 — AI Service (Python + LangChain)
- Context assembly: pull a VIN's full record (both groups + image metadata) from Postgres
- Provider interface (`LLMProvider`) with pluggable backends; wire up **Claude API as the
  primary/default provider** for launch
- Also implement the **Ollama (CPU) fallback provider** behind the same interface early —
  don't defer this, since it's the whole point of having a contingency path ready
- Report generation chain: produces `report_json` per the structure in ARCHITECTURE.md §6,
  every claim carrying a citation back to its source row
- Store result in `ai_reports`

## Step 9 — Frontend: AI Report view
- Render the structured report: summary, condition score, risk flags, value assessment,
  data completeness, recommended checks
- Citations are clickable — jump to the underlying Data Dossier row they came from
- "Regenerate Report" button (manual trigger, creates a new versioned `ai_reports` row,
  older reports remain viewable)

## Step 10 — Chat
- AI Service: chat endpoint, same context as the report, conversation memory per VIN
- Every answer grounded in stored data only, with citations
- Frontend: chat panel alongside the AI Report view

## Step 11 — End-to-end testing pass
- Run several real VINs through the full pipeline (scrape + API + report + chat)
- Check citation accuracy — flag any ungrounded claims in report/chat output
- Sanity-check `data_completeness` reporting when a source fails or returns nothing

## Step 12 — GPU-backed fallback readiness (when hardware is ready)
- Stand up vLLM serving a larger open model, as the production-grade version of the fallback path
- Flip AI Service config from Claude to Ollama/vLLM to verify the fallback actually works
  end-to-end — no code changes, same provider interface — then flip back to Claude
- Compare report/chat quality and latency against the Claude baseline, to keep the contingency
  plan's readiness data current (see MASTER_TECHNICAL_ARCHITECTURE.md §4.2)

## Step 13 — Fallback path validation: self-hosted as contingency
- Confirm the self-hosted provider (Ollama/vLLM) stays fully functional as a config-swap
  fallback behind Claude, the primary provider — same provider interface, no pipeline changes
- This is not a "someday" step: periodically verify the fallback path actually works, so it's
  ready if cost, quality, or data-residency needs ever require moving off Claude

## What's explicitly out of scope for phase 1
- Bulk/batch VIN upload (manual single-VIN entry only for phase 1)
- Client-facing accounts/access (data model allows it later, not built now)
- Multi-server horizontal scaling (k3s supports it later; single-node is fine for MVP)
- Fine-tuning or training any model

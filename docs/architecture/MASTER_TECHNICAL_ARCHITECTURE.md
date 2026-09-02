# VIN Intelligence Platform — Master Technical Architecture

**Audience:** Engineering leadership, technical stakeholders, implementation teams
**Scope:** Consolidates Phase 1 (data platform + expert tooling) and Phase 2 (automated
auction buying pipeline) into a single technical reference, plus enterprise-grade sections
not previously covered: AI vendor strategy, security/compliance, disaster recovery, cost
governance, technology risk, and organizational requirements.
**Status:** Living document. Owned by engineering leadership; updated as decisions are made.

This document supersedes the AI-provider framing in `ARCHITECTURE.md` §5 and
`PHASE2_TECHNICAL_ARCHITECTURE.md` §6 — see §4 below for the current AI strategy. All other
content in those documents remains accurate and is consolidated here.

---

## 1. System Purpose

An internal automation platform for the region's largest auto-import company. It has two
integrated capabilities:

1. **Data Platform (Phase 1):** given a VIN, gather every available fact about that vehicle —
   from commercial/government APIs and from web scraping of listings, auctions, and photos —
   store it in a shared structured record, and give inspection experts both a raw data
   dossier and an AI-generated condition report with grounded chat.
2. **Automated Buying Pipeline (Phase 2):** continuously discover candidate vehicles at
   auction matching the company's sourcing criteria, run them through cost-controlled research
   and dual-verdict decisioning (rules engine + AI), price them (repair, shipping, margin,
   resale forecast), size an internal risk reserve against uncertainty, and route
   recommendations to human experts who retain sole authority to execute a purchase.

Both capabilities share one data platform, one deployment environment, and one AI service
layer. Phase 2 is built as an extension of Phase 1's pipeline, not a parallel system.

## 2. System-Wide Architecture

```
                                   ON-PREMISES PHYSICAL SERVERS — K3S
┌─────────────────────────────────────────────────────────────────────────────────────┐
│                                                                                       │
│   Next.js (React) Frontend  ──REST──►  NestJS Backend API  ──publishes──►  RabbitMQ  │
│   (expert dashboard,                   (auth, orchestration,                  │      │
│    buying queue, admin)                spend guardrails)                       │      │
│                                                                                  ▼      │
│                          ┌──────────────────────────────┬─────────────────────────┐   │
│                          ▼                              ▼                          │   │
│              Auction Discovery Service        Python API-Integrator Workers        │   │
│              (scheduled, criteria-driven)      + Python Scraper Workers            │   │
│                          │                              │                          │   │
│                          └──────────────┬───────────────┘                          │   │
│                                         ▼                                          │   │
│                         PostgreSQL (+ pgvector)      MinIO (S3-compatible)          │   │
│                         structured data, all groups   photos, raw payload dumps     │   │
│                                         │                                          │   │
│                                         ▼                                          │   │
│                          Rules Engine  +  AI Service (Python + LangChain)           │   │
│                          (configurable)    Claude API primary / self-hosted fallback │  │
│                                         │                                          │   │
│                                         ▼                                          │   │
│                          Pricing Engine  +  Risk Reserve Calculation                │   │
│                                         │                                          │   │
│                                         ▼                                          │   │
│                          Legacy System Connector (read-only adapter)                │   │
│                          → company's existing rate-card / historical data system    │   │
│                                                                                       │
└─────────────────────────────────────────────────────────────────────────────────────┘
```

**Component inventory:**

| Component | Technology | Role |
|---|---|---|
| Frontend | Next.js (React) | Expert dashboard, VIN detail views, buying queue, admin panel |
| Backend API | NestJS | Auth, orchestration, REST, job publishing, spend guardrails |
| Message broker | RabbitMQ | Connects backend/services to worker pools; retry + dead-letter |
| Auction Discovery | Python | Scheduled Copart (+ future sources) scan, criteria filtering |
| API-Integrator Workers | Python | Commercial + government VIN data API calls |
| Scraper Workers | Python | Auction/marketplace/dealer listing + photo scraping |
| Data store | PostgreSQL + pgvector | Structured data, all source groups, RAG-ready |
| Object storage | MinIO | Photos, raw scrape/API payload dumps |
| AI Service | Python + LangChain | Report generation, chat, decisioning, vision analysis |
| Rules Engine | Python (in AI Service or standalone module) | Configurable hard-stop/soft-flag evaluation |
| Pricing Engine | Python | Repair/shipping cost, resale forecast, max bid price |
| Legacy Connector | Python adapter | Read-only integration to existing company data system |
| Orchestration | k3s (Kubernetes) | Deployment, scaling, health, rolling updates |

## 3. Data Model (Consolidated)

### Phase 1 — Core VIN data
```
vin_records            id, vin, status, created_by, created_at, updated_at
scraped_listings       id, vin_record_id, source_site, source_url, scraped_at, status,
                        listing_price, seller_info, raw_dump_ref, normalized_data
api_data_sources       id, vin_record_id, provider, fetched_at, status,
                        raw_response, normalized_data, cost_estimate
vehicle_decode         id, vin_record_id, source_id, make, model, year, trim, engine, ...
history_events         id, vin_record_id, source_id, event_type, event_date, description, raw_payload
images                 id, vin_record_id, origin, origin_id, storage_path, image_type
ai_reports             id, vin_record_id, generated_at, provider_used, report_json,
                        condition_score, risk_flags
chat_messages          id, vin_record_id, user_id, role, content, created_at
users                  id, email, name, password_hash, role, created_at
vin_lookup_history     id, user_id, vin_record_id, first_viewed_at
gathering_jobs         id, vin_record_id, job_type, status, started_at, completed_at,
                        error_message, retry_count
```

### Phase 2 — Auction & decision data
```
discovery_criteria     id, make, model, year_min, year_max, price_min, price_max,
                        location_filter, active, created_by, created_at
auction_listings       id, vin_record_id, source_site, external_listing_id, auction_date,
                        opening_bid, current_bid, location, primary_damage, secondary_damage,
                        odometer, run_and_drive_status, keys_present, raw_dump_ref,
                        discovered_at, status
decision_rules         id, rule_tier, rule_type, field, operator, value, weight, active,
                        created_by, updated_at
ai_decisions           id, auction_listing_id, generated_at, provider_used, ai_verdict,
                        confidence, condition_summary, market_forecast, vision_findings, citations
decision_reviews       id, auction_listing_id, rules_verdict, ai_verdict, agreement, status,
                        reviewed_by, review_outcome, reviewed_at
pricing_estimates      id, auction_listing_id, repair_cost_estimate, shipping_cost_estimate,
                        predicted_resale_price, target_margin, max_bid_price, currency, calculated_at
risk_reserves          id, auction_listing_id, confidence_score, reserve_amount,
                        reserve_basis, created_at
purchases               id, auction_listing_id, purchase_price, purchase_date,
                        predicted_resale_price, predicted_repair_cost, decision_confidence,
                        reserve_amount
arrival_inspections     id, purchase_id, actual_condition_notes, actual_repair_cost,
                        discrepancy_flags, inspected_by, inspected_at
reserve_claims          id, purchase_id, claim_amount, reason, approved_by, claimed_at
```

Design principle carried through both phases: every table that stores an AI or data-sourced
claim also stores enough to trace that claim back to its origin (source row, provider, or
photo). No unattributed facts anywhere in the system.

## 4. AI Strategy — Primary Provider & Contingency Plan

This is a deliberate two-stage strategy, not a single fixed choice. It is written the way a
CTO would write a vendor-dependency risk plan: adopt the fastest path to value now, with a
pre-defined, already-architected exit if that path stops serving the business.

### 4.1 Primary Strategy — Claude (Anthropic) API

For launch and the foreseeable operating horizon, **all AI reasoning in this platform — report
generation, chat, market/price forecasting, and vision-based photo condition analysis — runs
on the Claude API (Anthropic's model suite).**

**Why Claude first:**
- Best available reasoning and instruction-following quality for the structured,
  citation-grounded outputs this platform depends on (condition reports, buy/no-buy
  reasoning) — correctness matters more here than anywhere else in the stack, since real
  purchase decisions sit on top of it
- Native, strong vision capability — directly supports the Phase 2 photo condition analysis
  requirement without building or hosting a separate vision model
- Zero model-operations burden: no GPU procurement, no model serving infrastructure, no
  tuning, no capacity planning — the fastest path from architecture to a working system
- Enterprise-grade reliability and support posture, appropriate for a system a large
  import company will depend on operationally
- Every AI call in the system already goes through a single internal interface (the
  "LLM provider" abstraction, §4.3) — adopting Claude first does not create lock-in at the
  application layer, only at the infrastructure layer, which is exactly the layer this
  contingency plan is designed to be able to replace

### 4.2 Contingency Plan — Self-Hosted, In-House Model Operations

**This is not a hypothetical fallback — it is a fully specified, pre-built alternative path,**
ready to be activated as a major initiative if defined trigger conditions are met.

**Trigger conditions for activating the contingency plan** (any one is sufficient to open a
formal review; leadership sets final go/no-go):
- **Cost:** at production volume (thousands of evaluated vehicles/day in Phase 2), Claude API
  spend exceeds a board-approved threshold relative to per-vehicle economics, and the
  cost trend does not improve with API pricing changes or usage optimization
- **Quality:** report/decision accuracy, hallucination rate, or citation-grounding failures
  exceed an acceptable threshold in production monitoring (see §14 KPIs), and prompt/context
  engineering does not resolve it
- **Dependency risk:** an unacceptable business risk emerges from being fully dependent on a
  single external AI vendor for a decision-critical system (service disruption, pricing
  changes, contract terms, geopolitical/regulatory exposure)
- **Data governance:** a compliance, data-residency, or client-confidentiality requirement
  emerges that requires vehicle and pricing data to never leave company infrastructure

**What activating it means:** the platform already runs on **LangChain**, and the "LLM
provider" interface (§4.3) already has a working self-hosted implementation, tested during
Phase 1 development, not built from scratch under pressure:
- **No GPU / early stage of the pivot:** Ollama, serving open-source models (e.g. Llama,
  Qwen family) on CPU — functional but not production-throughput
- **With GPU (the target end state of a full contingency activation):** vLLM, serving larger
  open-source models with production-grade concurrent throughput, on company-procured GPU
  hardware, entirely on-premises
- Both expose an OpenAI-compatible API, matching the same interface Claude is called through
  — reactivating this path is a **configuration change to the provider setting**, not a
  rewrite of report generation, chat, decisioning, or vision-analysis logic
- Vision analysis specifically will need a self-hosted multimodal model behind the same
  interface if this path activates — this is flagged as the one component requiring
  additional validation work before the contingency plan is production-ready end-to-end (see
  §13 open items)

**Governance:** this contingency plan should be reviewed on a fixed cadence (recommended:
quarterly, alongside the KPI review in §14) regardless of whether trigger conditions have been
met, so the self-hosted path never goes stale and is genuinely ready if activated.

### 4.3 The Abstraction That Makes This Possible

```
LLMProvider (interface)
  ├── ClaudeProvider        — Anthropic API, primary, production default
  ├── OllamaProvider        — self-hosted, CPU, contingency (early stage / dev)
  └── VLLMProvider          — self-hosted, GPU, contingency (production target)
```

Report generation, chat, market forecasting, and vision analysis are written once against this
interface. Switching providers — including switching under contingency-plan activation — is a
configuration change, not an engineering project. This is the single most important technical
decision underpinning the AI strategy: **it converts "which AI vendor" from an irreversible
bet into a reversible, monitored, cheaply-exercised option.**

## 5. Phase 2 Pipeline (Detailed)

*(Full stage-by-stage detail retained from `PHASE2_TECHNICAL_ARCHITECTURE.md` §1–§9; summarized
here for completeness of this master document.)*

1. **Auction Discovery** — scheduled scan (Copart registered-buyer API + pluggable future
   sources), filtered by admin-configured `discovery_criteria`
2. **Stage 1 — Cheap Pre-Filter** — free: listing data + NHTSA decode only; eliminates
   obvious non-matches before any paid spend
3. **Stage 2 — Enrichment** — paid VIN-history API + resale comps scraping (reuses Phase 1
   Group 1/2 pipeline)
4. **Stage 3 — Parallel Decisioning** — full Rules Engine + AI Decision Layer (market
   forecast + vision photo analysis) run independently
5. **Stage 4 — Reconciliation** — agreement fast-tracks; disagreement routes to the Phase 1
   inspection-expert role for review
6. **Stage 5 — Pricing** — repair cost + shipping cost (via Legacy Connector rate cards) +
   margin + resale forecast → max bid price
7. **Stage 6 — Risk Reserve** — confidence-scored internal buffer, no external insurance
   product
8. **Human Review & Execution** — buying queue dashboard; human always executes the actual
   bid — no automated purchasing in this system
9. **Outcome Tracking** — arrival inspection, discrepancy flags, reserve claims feed the
   historical accuracy dataset used to recalibrate rules and AI confidence over time

## 6. Security & Compliance Posture

| Area | Approach |
|---|---|
| Authentication | JWT-based, issued/verified by NestJS backend |
| Authorization | Role-based: `expert`, `admin` (Phase 1); extend as needed for Phase 2 buying-queue permissions |
| Secrets | Kubernetes-native Secrets for API keys, DB/MinIO credentials; dedicated secrets manager (e.g. Vault) as a scale-triggered upgrade |
| Data in transit | TLS between all internal services and at the frontend edge |
| Data at rest | PostgreSQL and MinIO encryption at rest (platform-level, k3s/storage layer) |
| External AI data exposure | Under the primary strategy (§4.1), vehicle data is sent to the Claude API per call; this is an explicit, accepted tradeoff for launch, and is precisely the data-governance trigger condition in §4.2 if requirements change |
| Audit trail | Every `ai_reports` / `ai_decisions` row is versioned and retained (never overwritten); every claim carries a citation; `decision_reviews` records who reviewed what and when |
| Legacy system access | Read-only adapter (§8.4 of Phase 2 doc) — the platform cannot write to or duplicate the company's existing rate-card/historical system |

**Not yet formally addressed (flagged for review with company compliance/legal function
before production go-live):** data retention policy specifics, any regulatory requirements
tied to vehicle import/purchase record-keeping in the operating jurisdiction, and whether
sending vehicle/pricing data to a third-party AI vendor requires any disclosure or contractual
review.

## 7. Reliability & Disaster Recovery

| Element | Phase 1 target | Phase 2 addition |
|---|---|---|
| Deployment topology | Single on-prem server cluster (k3s), Phase 1 launch | Same cluster; horizontal worker scaling under Phase 2 volume |
| Backups | Scheduled PostgreSQL dumps + MinIO backups to separate disk | Same mechanism covers new tables; no change in approach |
| Failover | None — single server accepted as a Phase 1 risk | **Elevated priority for Phase 2**: at thousands-of-listings/day scale and real purchase decisions riding on uptime, a second physical server (even cold-standby) should be prioritized sooner than originally planned |
| Recovery objectives | Not formally set in Phase 1 | **Recommend formalizing RTO/RPO targets before Phase 2 production go-live** — currently undefined; this is a leadership decision, not a technical default |
| Health monitoring | k3s liveness/readiness probes, automatic pod restart | Add queue-depth alerting (RabbitMQ) given real operational cost of a stalled pipeline at volume |

## 8. Cost Governance

Two independent cost surfaces exist and must both be governed:

**1. Data acquisition cost** (Phase 1 §16, carried into Phase 2): commercial VIN-history API
calls are metered, cost-estimated per call, and capped by an admin-configurable spend limit
enforced server-side in the worker itself.

**2. AI inference cost** (new, Phase 2 scale): under the primary Claude strategy, every report
generation, chat turn, market forecast, and vision analysis call has a real per-call cost. At
thousands-of-listings/day volume, **the Stage 1 cheap pre-filter (§5.2) is the primary
governor of this cost** — it exists specifically to ensure AI calls only happen for candidates
that have already cleared a free filter, not for raw discovery volume.

**Recommended governance additions before Phase 2 production go-live:**
- A running AI-spend dashboard (extends the existing admin spend-tracking panel from Phase 1
  §16 to include AI inference cost, not just data-API cost)
- A configurable AI-spend cap, mirroring the existing data-API cap mechanism
- Per-vehicle-class cost/value framing (e.g. cost-to-evaluate as a percentage of typical
  purchase price) so cost governance decisions are made in business terms, not raw dollars

This cost surface is also the primary quantitative input to the §4.2 contingency-plan trigger
conditions — cost governance and AI vendor strategy are directly linked.

## 9. Vendor & Technology Risk Register

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Claude API dependency (vendor risk) | Low–Medium | High (decision-critical system) | Fully specified contingency plan (§4.2), reversible via configuration, reviewed quarterly |
| Copart/auction API access changes or revocation | Low | High (discovery pipeline stops) | Pluggable discovery-source design (§2 of Phase 2 doc); scraping fallback already part of the architecture |
| GPU hardware unavailable/delayed | Medium | Medium (blocks contingency plan readiness, blocks Phase 1 self-hosted upgrade) | CPU/Ollama path remains available at reduced throughput; hardware sourcing tracked as an open item |
| Legacy system integration friction (unknown technology) | Medium | Medium (blocks pricing engine accuracy) | Adapter-pattern connector (§10 of Phase 2 doc) isolates this risk to one component |
| Single-server infrastructure (no failover) | Medium | High at Phase 2 volume | Elevated priority per §7; recommend second server before Phase 2 production |
| Rule/AI miscalibration in early operation | High (expected, early on) | Medium, bounded by human review | Human-in-the-loop is mandatory on every purchase (§5.8); disagreement routing (§5.5) surfaces exactly the uncertain cases |

## 10. Organizational & Team Requirements

Not previously addressed. For a system of this scope (real purchasing decisions, thousands of
evaluations/day, dual AI-provider strategy), the following capabilities are needed, whether as
dedicated hires, existing staff, or contracted support:

- **Backend engineering** (NestJS/TypeScript) — API, orchestration, auth
- **Data/pipeline engineering** (Python) — scrapers, API integrators, discovery service,
  queue-based workers
- **AI/ML engineering** — prompt/context engineering for the Claude integration now, and
  ownership of the self-hosted contingency path's readiness (§4.2 governance cadence)
- **DevOps/infrastructure** — k3s cluster operations, backups, observability, and the
  elevated-priority second-server initiative (§7)
- **Business/domain ownership** — the discovery criteria, rule thresholds, and margin/pricing
  parameters are business decisions requiring an owner (likely existing sourcing/buying
  leadership) with an admin-panel interface to manage them directly, not a standing
  engineering request queue
- **Inspection experts** (existing Phase 1 role) — expanded scope in Phase 2 to include
  reconciliation review and arrival inspection recording

## 11. Deployment Topology

- **Orchestration:** k3s across on-premises physical servers
- **Environments:** production cluster is the Phase 1 launch target; a staging/dev
  environment (can run on the same hardware with resource limits, or a separate smaller
  machine) is recommended before Phase 2 introduces real-money purchase recommendations into
  daily operation
- **CI/CD:** Docker images to a private registry, k3s manifests applied directly for Phase 1;
  automated deploy pipelines are a fast-follow, worth prioritizing before Phase 2 given the
  higher operational stakes of shipping changes to a system driving real purchases

## 12. Consolidated Build Roadmap

**Phase 1 — Foundation & Data Platform**
Infra (k3s, Postgres, RabbitMQ, MinIO) → schema → NestJS skeleton → API-integrator worker →
scraper worker → orchestration → frontend dashboard + Data Dossier → admin panel → AI service
(Claude primary) → AI Report view → chat → end-to-end testing

**Phase 2 — Automated Buying Pipeline**
Auction discovery + cheap pre-filter → enrichment reuse of Phase 1 pipeline → rules engine →
AI decision layer with vision → reconciliation + expert review UI → pricing engine + legacy
connector → risk reserve → buying queue dashboard → outcome tracking → accuracy feedback loop

**Cross-cutting, ongoing from Phase 2 onward**
AI contingency-plan quarterly readiness review (§4.2) · cost governance dashboard (§8) ·
second-server DR initiative (§7) · rule/threshold tuning based on outcome data

## 13. Open Items

Carried forward and consolidated from both phase documents:
- Concrete VIN data sources (commercial API provider, scrape targets)
- GPU hardware sourcing — now higher priority given both the Phase 2 vision-analysis workload
  and the AI contingency plan's readiness requirement
- Legacy system's actual technology (blocks concrete connector implementation only)
- Exact discovery criteria and rule thresholds (business decisions, admin-configurable)
- Formal RTO/RPO targets and second-server timeline (§7)
- Self-hosted vision model validation — the one gap in making the AI contingency plan fully
  production-ready end-to-end (§4.2)
- Data retention policy and any regulatory/compliance review (§6)

## 14. Success Metrics (KPIs)

Recommended as the standing review set for both engineering and business leadership:

- **Pipeline cost efficiency:** cost per evaluated vehicle (data + AI), tracked against the
  cost governance thresholds in §8
- **Decision accuracy:** rules/AI agreement rate; for disagreements, how often the human
  reviewer sided with rules vs. AI (signal for recalibration)
- **Prediction accuracy over time:** predicted vs. actual condition/repair cost from
  `arrival_inspections`, trended — this is the direct measure of whether the system is
  improving, and the core input to rule/AI recalibration
- **Reserve accuracy:** how often `reserve_claims` actually occur vs. `risk_reserves`
  predicted, and whether reserve sizing is well-calibrated (over- or under-provisioning)
- **Throughput:** listings discovered vs. listings surviving each funnel stage vs. purchases
  made — visibility into whether the pre-filter and rules are too strict, too loose, or well-tuned
- **AI provider health:** quality/cost/latency metrics feeding the §4.2 contingency-plan
  trigger review

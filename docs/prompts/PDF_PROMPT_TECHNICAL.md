Create a professional, enterprise-grade PDF technical architecture document, 15–22 pages long,
for a project called the **VIN Intelligence Platform**. Write and design this as a CTO would
present it to engineering leadership and technical stakeholders at a large company: authoritative,
precise, and structured for reference — not a slide deck, not marketing copy. Use a cover page,
consistent header/footer with page numbers, a clear color palette (dark navy/slate with a single
accent color works well), and real diagrams/tables throughout — box-and-arrow architecture
diagrams, an ER-style schema reference, a risk register table, a RACI-style governance table, and
a roadmap/timeline graphic. Do not invent facts beyond what's given below, but do write full,
professional prose around the structured content so it reads as a complete reference document.

Structure the document with these sections, using the content below as the source of truth:

---

## Cover Page
Title: "VIN Intelligence Platform — Master Technical Architecture"
Subtitle: "Consolidated Architecture: Data Platform & Automated Buying Pipeline"
Include today's date and mark it "Engineering Leadership — Internal Reference."

## 1. System Purpose
An internal automation platform for the region's largest auto-import company, with two
integrated capabilities built on one shared foundation:
- **Data Platform:** given a VIN, automatically gather every available fact about that
  vehicle — from commercial/government APIs and web scraping of listings, auctions, and
  photos — into a shared structured record, giving inspection experts a raw data dossier, an
  AI-generated condition report, and a grounded chat assistant.
- **Automated Buying Pipeline:** continuously discover candidate vehicles at auction matching
  the company's sourcing criteria, run cost-controlled research, produce two independent
  buy/no-buy opinions (a rules engine and an AI assessment including photo analysis), price
  the deal, size an internal risk reserve, and route recommendations to human experts who
  retain sole authority to execute a purchase.

## 2. System-Wide Architecture
Render as a full box-and-arrow architecture diagram (top to bottom or layered), showing:
Next.js frontend → NestJS backend API → RabbitMQ → [Auction Discovery Service, Python
API-Integrator Workers, Python Scraper Workers] → [PostgreSQL + pgvector, MinIO object
storage] → [Rules Engine, AI Service (Python + LangChain, primary: Claude API)] → [Pricing
Engine, Risk Reserve Calculation] → Legacy System Connector (read-only adapter to the
company's existing rate-card/historical data system). All on-premises, orchestrated by k3s
(lightweight Kubernetes). The AI Service box specifically must show "Claude API (primary)"
as a visible label inside or directly beneath it — not just described in prose later in the
document — since this is the platform's default, production AI provider and should be
visually obvious at the architecture-diagram level, not buried in a later section.

Follow with a component table (Component | Technology | Role) covering: Frontend (Next.js),
Backend API (NestJS), Message broker (RabbitMQ), Auction Discovery (Python), API-Integrator
Workers (Python), Scraper Workers (Python), Data store (PostgreSQL + pgvector), Object storage
(MinIO), AI Service (Python + LangChain), Rules Engine, Pricing Engine, Legacy Connector,
Orchestration (k3s).

## 3. Data Model
Present as a clean reference table or ER-style diagram, grouped into two blocks:

**Core VIN data:** vin_records, scraped_listings, api_data_sources, vehicle_decode,
history_events, images, ai_reports, chat_messages, users, vin_lookup_history, gathering_jobs

**Auction & decision data:** discovery_criteria, auction_listings, decision_rules,
ai_decisions, decision_reviews, pricing_estimates, risk_reserves, purchases,
arrival_inspections, reserve_claims

State the cross-cutting design principle as a callout box: every table that stores an AI or
data-sourced claim also stores enough to trace that claim back to its origin (source row,
provider, or photo) — no unattributed facts anywhere in the system.

## 4. AI Strategy — Primary Provider & Contingency Plan
This is the most important strategic section — give it real weight and a distinctive layout
(consider a two-column "Plan A / Plan B" visual treatment).

**4.1 Primary Strategy — Claude (Anthropic) API.** All AI reasoning — report generation, chat,
market/price forecasting, and vision-based photo condition analysis — runs on the Claude API
for launch and the foreseeable operating horizon. Reasons: best available reasoning and
instruction-following quality for citation-grounded outputs; native strong vision capability
for photo condition analysis; zero model-operations burden (no GPU procurement, no serving
infrastructure, no tuning); enterprise-grade reliability; and critically, every AI call
already goes through one internal abstraction layer, so choosing Claude first creates no
application-layer lock-in.

**4.2 Contingency Plan — Self-Hosted, In-House Model Operations.** Not hypothetical — a fully
specified, pre-built alternative path. Trigger conditions (any one opens a formal leadership
review): (1) Cost — at production volume, Claude API spend exceeds a board-approved threshold
relative to per-vehicle economics and doesn't improve with optimization; (2) Quality — report/
decision accuracy or citation-grounding failures exceed acceptable thresholds and prompt
engineering doesn't fix it; (3) Dependency risk — unacceptable business risk from full
dependence on one external AI vendor for decision-critical work; (4) Data governance — a
compliance/data-residency requirement emerges that vehicle/pricing data must never leave
company infrastructure. Activation path: the platform already runs on LangChain with a working
self-hosted provider implementation — Ollama (CPU, functional but not production throughput)
as an early stage, and vLLM (GPU, production-grade concurrent throughput, fully on-premises)
as the target end state. Both expose an OpenAI-compatible API matching Claude's interface, so
switching is a configuration change, not a rewrite. One gap: a self-hosted multimodal/vision
model still needs validation before this path is fully production-ready for photo analysis —
flag this explicitly as an open item. Governance: this contingency plan should be reviewed on
a quarterly cadence regardless of whether triggers have been met, so it never goes stale.

**4.3 The abstraction that makes this possible.** Show as a small diagram: an `LLMProvider`
interface with three implementations — `ClaudeProvider` (primary, production default),
`OllamaProvider` (self-hosted, CPU, contingency/dev), `VLLMProvider` (self-hosted, GPU,
contingency/production target). Report generation, chat, forecasting, and vision analysis are
written once against this interface. State as a highlighted callout: this converts "which AI
vendor" from an irreversible bet into a reversible, monitored, cheaply-exercised option.

## 5. Automated Buying Pipeline — Stage by Stage
Render as a numbered vertical pipeline diagram with 9 stages, each with a one-line description:
(1) Auction Discovery — scheduled scan via Copart registered-buyer API, filtered by
admin-configured criteria; (2) Stage 1 Cheap Pre-Filter — free, listing data + NHTSA decode
only, eliminates non-matches before any paid spend; (3) Stage 2 Enrichment — paid VIN-history
API + resale comps scraping; (4) Stage 3 Parallel Decisioning — full Rules Engine + AI
Decision Layer run independently; (5) Stage 4 Reconciliation — agreement fast-tracks,
disagreement routes to human expert review; (6) Stage 5 Pricing — repair + shipping cost (via
Legacy Connector) + margin + resale forecast → max bid price; (7) Stage 6 Risk Reserve —
confidence-scored internal buffer, no external insurance product; (8) Human Review & Execution
— buying queue dashboard, human always executes the actual bid, no automated purchasing;
(9) Outcome Tracking — arrival inspection, discrepancy flags, reserve claims feed the
historical accuracy dataset used to recalibrate the system over time.

## 6. Security & Compliance Posture
Present as a table (Area | Approach): Authentication (JWT, NestJS-issued) · Authorization
(role-based: expert, admin) · Secrets (Kubernetes-native Secrets, dedicated secrets manager as
a scale-triggered upgrade) · Data in transit (TLS everywhere) · Data at rest (encryption at
the storage layer) · External AI data exposure (vehicle data sent to Claude API per call under
the primary strategy — an explicit accepted tradeoff for launch, and precisely the trigger
condition to revisit under §4.2 if requirements change) · Audit trail (every AI output
versioned and retained, every claim cited, every review logged) · Legacy system access
(read-only adapter, no write access, no duplication). Add a callout noting data retention
policy, jurisdiction-specific import/purchase record-keeping requirements, and third-party AI
data-sharing disclosure are flagged for compliance/legal review before production go-live.

## 7. Reliability & Disaster Recovery
Table (Element | Phase 1 target | Phase 2 addition): Deployment topology (single on-prem k3s
cluster / horizontal worker scaling under volume) · Backups (scheduled Postgres + MinIO
backups to separate disk / same mechanism, no change) · Failover (none, accepted Phase 1 risk
/ elevated priority — second physical server recommended sooner given real purchase decisions
at volume) · Recovery objectives (not formally set / recommend formalizing RTO-RPO before
Phase 2 go-live, a leadership decision) · Health monitoring (k3s liveness/readiness probes /
add RabbitMQ queue-depth alerting given operational cost of a stalled pipeline at scale).

## 8. Cost Governance
Explain the two independent cost surfaces: (1) Data acquisition cost — commercial VIN-history
API calls, metered and capped by an admin-configurable spend limit enforced server-side; (2)
AI inference cost — every report, chat turn, market forecast, and vision analysis call has a
real per-call cost under the Claude strategy; at thousands-of-listings/day volume, the Stage 1
cheap pre-filter is the primary governor, ensuring AI calls only happen for candidates that
already cleared a free filter. Recommend: an AI-spend dashboard extending the existing
data-API spend tracker, a configurable AI-spend cap mirroring the data-API cap, and
per-vehicle-class cost/value framing. Note this cost surface is also the primary quantitative
input to the §4.2 contingency-plan trigger conditions.

## 9. Vendor & Technology Risk Register
Render as a formal risk register table (Risk | Likelihood | Impact | Mitigation):
- Claude API dependency — Low-Medium / High / Fully specified contingency plan, reversible via config, reviewed quarterly
- Copart/auction API access changes or revocation — Low / High / Pluggable discovery-source design, scraping fallback built in
- GPU hardware unavailable/delayed — Medium / Medium / CPU/Ollama path remains available at reduced throughput; sourcing tracked as open item
- Legacy system integration friction (unknown technology) — Medium / Medium / Adapter-pattern connector isolates the risk to one component
- Single-server infrastructure (no failover) — Medium / High at Phase 2 volume / Elevated priority, second server recommended before production
- Rule/AI miscalibration in early operation — High (expected) / Medium, bounded / Mandatory human-in-the-loop on every purchase; disagreement routing surfaces uncertain cases

## 10. Organizational & Team Requirements
List the capabilities needed (as roles, not necessarily new headcount): Backend engineering
(NestJS/TypeScript), Data/pipeline engineering (Python — scrapers, API integrators, discovery,
queue workers), AI/ML engineering (Claude integration prompt/context engineering now, plus
ownership of the self-hosted contingency path's ongoing readiness), DevOps/infrastructure (k3s
operations, backups, observability, the second-server initiative), Business/domain ownership
(discovery criteria, rule thresholds, margin/pricing parameters — owned by sourcing/buying
leadership via the admin panel, not a standing engineering queue), and the existing Inspection
Experts role (expanded in Phase 2 to include reconciliation review and arrival inspections).

## 11. Deployment Topology
Orchestration via k3s across on-premises physical servers. Production cluster is the Phase 1
launch target; recommend a staging/dev environment (shared hardware with resource limits, or a
separate smaller machine) before Phase 2 introduces real-money purchase recommendations into
daily operation. CI/CD: Docker images to a private registry, k3s manifests applied directly
for Phase 1; automated deploy pipelines are a fast-follow, worth prioritizing given the higher
operational stakes once Phase 2 is live.

## 12. Consolidated Build Roadmap
Render as a roadmap/timeline graphic with two major tracks:
**Phase 1 — Foundation & Data Platform:** infra (k3s, Postgres, RabbitMQ, MinIO) → schema →
NestJS skeleton → API-integrator worker → scraper worker → orchestration → frontend dashboard
+ Data Dossier → admin panel → AI service (Claude primary) → AI Report view → chat →
end-to-end testing.
**Phase 2 — Automated Buying Pipeline:** auction discovery + cheap pre-filter → enrichment
(reuses Phase 1 pipeline) → rules engine → AI decision layer with vision → reconciliation +
expert review UI → pricing engine + legacy connector → risk reserve → buying queue dashboard →
outcome tracking → accuracy feedback loop.
**Cross-cutting, ongoing from Phase 2 onward:** AI contingency-plan quarterly readiness review,
cost governance dashboard, second-server DR initiative, rule/threshold tuning from outcome data.

## 13. Open Items
Present as a clear checklist: concrete VIN data sources (commercial API provider, scrape
targets) · GPU hardware sourcing (higher priority now given Phase 2 vision workload and AI
contingency-plan readiness) · legacy system's actual technology (blocks only the concrete
connector implementation) · exact discovery criteria and rule thresholds (business decisions,
admin-configurable) · formal RTO/RPO targets and second-server timeline · self-hosted vision
model validation (the one gap in full contingency-plan readiness) · data retention policy and
regulatory/compliance review.

## 14. Success Metrics (KPIs)
Table or dashboard-style visual for the standing review set: Pipeline cost efficiency (cost
per evaluated vehicle, tracked against governance thresholds) · Decision accuracy (rules/AI
agreement rate, and for disagreements, which side the human reviewer sided with) ·
Prediction accuracy over time (predicted vs. actual condition/repair cost, trended — the core
measure of system improvement) · Reserve accuracy (actual claims vs. predicted reserves,
over/under-provisioning signal) · Throughput (listings discovered vs. surviving each funnel
stage vs. purchases made) · AI provider health (quality/cost/latency feeding the contingency
plan trigger review).

---

Formatting requirements: professional dark navy/slate palette with a single accent color,
consistent section numbering matching the outline above, a real architecture diagram for
Section 2, a two-column "Plan A/Plan B" treatment for Section 4, a risk register table for
Section 9, and a roadmap/timeline graphic for Section 12. This is a reference document for
engineering leadership — keep prose precise and complete, not casual. Target 15–22 pages total.

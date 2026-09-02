# Phase 2 — Technical Architecture: Automated Buying Pipeline

Extends the Phase 1 platform (see `ARCHITECTURE.md`). Same infra (NestJS, Python, RabbitMQ,
PostgreSQL, MinIO, k3s, on-prem), same AI service pattern (LangChain, swappable provider).
This document covers only what's new for Phase 2.

**Scale context driving these decisions:** thousands of auction listings/day, internal tool
for the region's largest auto-import company, single source country → single destination
region, human always executes the final purchase.

---

## 1. Pipeline Overview

```
[1] Auction Discovery (scheduled)
        |
        v
[2] Stage 1 — Cheap Pre-Filter (free: listing data + NHTSA decode only)
        | pass                                    | fail
        v                                          v
[3] Stage 2 — Enrichment                    archived, no further cost
    (paid VIN-history API + resale comps
     scraping — reuses Phase 1 Group 1/2)
        |
        v
[4] Stage 3 — Parallel Decisioning
    +------------------+  +---------------------------+
    | Full Rules Engine|  | AI Decision Layer          |
    | (hard-stop /     |  | (market/price forecast +   |
    |  soft-flag)      |  |  vision photo analysis)    |
    +------------------+  +---------------------------+
        |                          |
        v                          v
[5] Stage 4 — Reconciliation
    agree -> fast-tracked recommendation
    disagree -> flagged for expert review
        |
        v
[6] Stage 5 — Pricing Engine
    repair cost + shipping cost + margin + resale forecast -> max bid price
        |
        v
[7] Stage 6 — Risk Reserve calculation (confidence-based)
        |
        v
[8] Buying Queue (expert dashboard) -> expert approves -> manual bid execution (external)
        |
        v
[9] Arrival Inspection -> Outcome Tracking -> feeds back into historical accuracy data
```

## 2. Auction Discovery Service

New Python service (own worker pool / own RabbitMQ queue, separate from the existing
scraper/API-integrator pools), triggered on a schedule (e.g. every 15–30 min, tunable).

- Uses Copart's registered-buyer API where available; falls back to scraping for anything
  the API doesn't expose. Same pluggable-source design as Phase 1 — other auction sites can
  be added later as additional discovery sources.
- Applies **discovery criteria** — admin-configurable, stored in Postgres:
  ```
  discovery_criteria
    id, make, model, year_min, year_max, price_min, price_max,
    location_filter, active, created_by, created_at
  ```
  Only listings matching at least one active criteria row get pulled in — this is the first
  and cheapest filter, avoiding ingesting irrelevant volume at all.
- For each matching listing: check if this exact **sale event** is already known (a VIN can
  appear at auction more than once — re-listed, or a different sale). Create an
  `auction_listings` row:
  ```
  auction_listings
    id, vin_record_id (FK, created/linked), source_site, external_listing_id,
    auction_date, opening_bid, current_bid, location, primary_damage, secondary_damage,
    odometer, run_and_drive_status, keys_present, raw_dump_ref, discovered_at, status
  ```
  Note: auction sites like Copart already expose a lot of structured condition data directly
  on the listing (damage type, odometer, run/drive status) — this gets captured here as part
  of Group 1 (scraped) data, and is often enough to power Stage 1 without any paid calls.
- Publishes a job to the pipeline for each new `auction_listings` row.

## 3. Stage 1 — Cheap Pre-Filter (cost control)

**This stage exists specifically because of the thousands-per-day volume.** It runs against
data that costs nothing to obtain (already-scraped auction listing fields + the free NHTSA
decode API) — no commercial VIN-history API call, no AI/vision call, yet.

- A lightweight subset of the rules engine (§5) — **pre-filter rules**: hard limits checkable
  from listing data alone (e.g. mileage ceiling, disqualifying damage types, price sanity
  range, disqualifying title status if visible at this stage).
- Result: `gathering_jobs`-style status on `auction_listings.status`:
  `pending` → `prefilter_passed` / `prefilter_rejected`.
- Only `prefilter_passed` listings trigger Stage 2. This is the primary cost lever — at scale,
  most listings are expected to be rejected here for free.

## 4. Stage 2 — Enrichment

Reuses the **existing Phase 1 Group 1 (scraper workers) / Group 2 (API-integrator workers)**
pipeline unchanged — this is exactly the "gather all possible data for a VIN" flow already
built, just now triggered by auction discovery instead of (or in addition to) manual expert
VIN entry.

- Paid commercial VIN-history API call now happens (cost-tracked and capped per Phase 1 §16)
- Resale comps scraping: destination-region marketplace listings for the same make/model/year,
  used later by the pricing engine (§7) as market reference data
- Standard `vin_records` / `scraped_listings` / `api_data_sources` / `images` population, as
  in Phase 1

## 5. Rules Engine

Configurable, not hardcoded — business rules change over time and should be admin-editable.

```
decision_rules
  id, rule_tier ('prefilter' | 'full'), rule_type ('hard_stop' | 'soft_flag'),
  field, operator, value, weight, active, created_by, updated_at
```

- **`prefilter` tier** — evaluated in Stage 1, against listing-only fields
- **`full` tier** — evaluated in Stage 3, against the complete gathered record (history
  events, decode data, comps, everything)
- `hard_stop` rules produce an immediate reject (e.g. salvage title company policy excludes,
  odometer rollback flag). `soft_flag` rules contribute to a weighted score rather than an
  outright rejection (e.g. "3+ previous owners," "moderate accident history")
- Output per car: `rules_verdict` ('pass' | 'reject'), `triggered_rules[]`, `rules_score`

## 6. AI Decision Layer

Extends the Phase 1 AI Service (same LangChain + swappable-provider pattern, same
Claude API / Ollama / vLLM options from Phase 1 §5). New capabilities added for Phase 2:

- **Vision analysis** — auction photos fed to a vision-capable model (Claude vision, or a
  self-hosted multimodal model behind the same OpenAI-compatible interface used elsewhere) to
  produce structured condition observations: visible damage, rust, panel misalignment,
  interior wear, consistency check against the auction's stated damage fields. Output is
  qualitative/descriptive for this phase (not pixel-level damage localization — that's a
  larger, separate undertaking flagged as a future upgrade, not in Phase 2 scope).
- **Market/price forecast** — uses the resale comps gathered in Stage 2 as reference data to
  estimate destination-region resale value and demand signal (how many similar comps exist,
  price spread).
- **Buy/no-buy recommendation** — combines condition assessment + market forecast into a
  verdict with a confidence score, following the same citation principle as Phase 1: every
  claim ties back to a specific source row (auction listing field, history event, comp
  listing, or a specific photo).

```
ai_decisions
  id, auction_listing_id (FK), generated_at, provider_used,
  ai_verdict ('buy' | 'no_buy'), confidence, condition_summary,
  market_forecast (JSONB), vision_findings (JSONB), citations (JSONB)
```

## 7. Reconciliation & Expert Review

```
decision_reviews
  id, auction_listing_id (FK), rules_verdict, ai_verdict, agreement (bool),
  status ('auto_recommended' | 'pending_review' | 'reviewed'),
  reviewed_by (FK -> users), review_outcome, reviewed_at
```

- `rules_verdict == ai_verdict` → `status = 'auto_recommended'`, surfaces on the buying queue
  as high-confidence
- Disagreement → `status = 'pending_review'`, routed to the same inspection-expert role from
  Phase 1 (extends their existing dashboard/permissions, no new role needed)
- Either way, **no automatic purchase happens** — this only ever produces a recommendation;
  a human executes the actual bid outside the system, same as Phase 1's human-in-the-loop
  principle applied to inspection

## 8. Pricing Engine

New module (Python, could live alongside the AI service or as its own small service) run for
every car that reaches Stage 3 with a non-rejected verdict.

```
pricing_estimates
  id, auction_listing_id (FK), repair_cost_estimate, shipping_cost_estimate,
  predicted_resale_price, target_margin, max_bid_price, currency, calculated_at
```

Formula: `max_bid_price = predicted_resale_price - repair_cost_estimate - shipping_cost_estimate - target_margin - risk_reserve`

- **Repair cost estimate** — looked up via the **Legacy System Connector** (§10) using
  detected damage type(s) (from both the auction's own damage fields and the AI vision
  findings) against the company's existing rate-card data
- **Shipping cost estimate** — looked up the same way; since source country → destination
  region is fixed for Phase 2, this is a simpler lookup by vehicle type/size/method rather
  than a general geospatial calculation
- **Predicted resale price** — from the AI decision layer's market forecast (§6), grounded in
  actual scraped comps
- **Target margin** — company-configured (admin-editable), likely a percentage or fixed value
  per vehicle class
- Currency-aware from the start (single source/destination pair for Phase 2, but every price
  field stores its currency explicitly rather than assuming one, so adding a second source
  country later doesn't require a schema change)

## 9. Risk Reserve (Internal Self-Insurance)

Not an external insurance product — an internal cost buffer, sized by how confident the
overall assessment is.

```
risk_reserves
  id, auction_listing_id (FK), confidence_score, reserve_amount, reserve_basis (JSONB), created_at
```

- `confidence_score` derives from: data completeness (Phase 1 §6 concept, reused — were all
  sources available, or are there gaps), rules/AI agreement (§7 — disagreement lowers
  confidence even if a human ultimately approved it), and vision analysis certainty (how much
  the photos actually showed vs. how much was inferred)
- Lower confidence → larger reserve set aside for that specific purchase
- This reserve is a planning number for the company's own finance tracking — no claims
  process to a third party, no policy terms, since this is internal-only (per business model
  decision)

## 10. Legacy System Connector

- A dedicated **read-only adapter** to the company's existing separate system (co-existing in
  the same company cluster) that holds repair/shipping rate cards and historical purchase
  data
- Explicit design constraint from the business: **no data duplication** — this system stays
  the source of truth for rate cards; the new platform queries it on demand rather than
  importing/copying it wholesale
- Built as an adapter interface (`LegacyDataConnector`) so the concrete implementation (SQL
  query, REST call, file export — whatever the legacy system turns out to expose) can be
  swapped in once its exact technology is confirmed, without changing anything else in the
  pricing engine or outcome tracking that depends on it
- Light, short-TTL caching (not full duplication) recommended purely for performance, given
  thousands/day of pricing lookups shouldn't all round-trip to a second system live —
  cache invalidation on a short interval (e.g. hourly) is enough since rate cards don't
  change minute-to-minute

## 11. Outcome Tracking & Feedback Loop

```
purchases
  id, auction_listing_id (FK), purchase_price, purchase_date,
  predicted_resale_price, predicted_repair_cost, decision_confidence, reserve_amount

arrival_inspections
  id, purchase_id (FK), actual_condition_notes, actual_repair_cost,
  discrepancy_flags (JSONB), inspected_by (FK -> users), inspected_at

reserve_claims
  id, purchase_id (FK), claim_amount, reason, approved_by (FK -> users), claimed_at
```

- When a purchased car arrives, an inspection expert records actual condition — this reuses
  the same Data Dossier / expert workflow from Phase 1, extended with an "arrival inspection"
  action on a purchased vehicle's record
- `discrepancy_flags` captures where prediction and reality diverged (e.g. undisclosed frame
  damage found on arrival) — this is what determines whether the risk reserve gets tapped
  (`reserve_claims`)
- **This is the system's improvement mechanism.** Historical records already exist in the
  legacy system (per earlier answer) — an initial read via the Legacy Connector seeds a
  baseline accuracy picture. Going forward, `purchases` + `arrival_inspections` +
  `reserve_claims` accumulate in the new platform, and periodic review of prediction-vs-actual
  accuracy is what informs rule threshold adjustments (§5) and AI confidence calibration (§9)
  over time. Automating that recalibration (e.g. training a supervised model on this data) is
  a future phase, not Phase 2 — Phase 2 just needs to capture the data faithfully.

## 12. Scale & Cost Considerations (thousands/day)

- **Worker pool scaling** — Auction Discovery, Stage 1 pre-filter, and Stage 2 enrichment
  workers should scale horizontally via k3s (more pods under load) independently of each
  other, since they have very different cost profiles per unit of work
- **RabbitMQ throughput** — queue depth monitoring becomes more important at this volume;
  the dead-letter/retry pattern from Phase 1 (§11) still applies, but with real volume, a
  stuck queue is now a real operational concern worth alerting on (ties into Phase 1's
  observability foundation, §13 — extend it with queue-depth alerting)
- **Cost caps** — Phase 1's spend-cap mechanism (§16) becomes essential rather than a nice
  guardrail at this scale; the whole point of Stage 1's pre-filter is to keep paid-call volume
  a small fraction of raw discovery volume
- **Vision/AI call volume** — same cost-discipline logic applies to AI calls as to paid VIN
  APIs; Stage 3 (where vision analysis runs) should only ever see cars that survived both
  Stage 1 and Stage 2, not raw discovery volume

## 13. Open Items

- **Legacy system's actual technology** — needed to build the concrete Legacy Connector
  implementation (§10); architecture is adapter-based so this doesn't block other Phase 2 work
- **Exact discovery criteria values** — specific makes/models/years/price bands (admin
  UI already designed to hold these, §2)
- **Exact rule thresholds** — concrete hard-stop/soft-flag values for the rules engine (§5)
- **Concrete VIN data sources** — carried over from Phase 1, still open (`ARCHITECTURE.md` §19)
- **GPU hardware** — carried over from Phase 1, still open; vision analysis workload is an
  additional reason to prioritize sourcing GPU hardware sooner rather than later, since
  vision-capable self-hosted models are heavier than the text-only case

# VIN Central — AI decision engine architecture

Supersedes the earlier `AI_STRATEGY.md` draft. This is the reference document for the AI
phase: what it does, how it is built, what it costs, and what remains undecided.

**Contents**

1. [Scope](#1-scope) · 2. [Design principles](#2-design-principles) · 3. [Data foundation](#3-data-foundation)
4. [System architecture](#4-system-architecture) · 5. [The decision pipeline](#5-the-decision-pipeline)
6. [Phase 1 — eligibility](#6-phase-1--guarantee-eligibility) · 7. [Phase 2 — doll](#7-phase-2--doll-კუკლა-detection) · 8. [Phase 3 — damage & repair](#8-phase-3--damage--parts--repair)
9. [Configuration model](#9-configuration-model) · 10. [The decision report](#10-the-decision-report) · 11. [Human in the loop](#11-human-in-the-loop)
12. [Data model](#12-data-model) · 13. [Claude integration](#13-claude-integration) · 14. [Evaluation](#14-evaluation--the-backtest-comes-first)
15. [Rollout](#15-rollout) · 16. [Open questions](#16-open-questions) · 17. [Risks](#17-risks)

---

## 1. Scope

Three capabilities, built in order, each independently useful:

| Phase | Question | Nature |
| --- | --- | --- |
| **1. Guarantee eligibility** | Can we offer a guarantee on this car? | Deterministic rules |
| **2. Doll (კუკლა) detection** | Does it *look* clean but smell wrong? | Signals + judgment + vision |
| **3. Damage → parts → repair** | What is broken, what will it cost? | Vision, genuinely AI |

Phase 1 **decides**. Phase 2 **warns**. Phase 3 **estimates**. Only Phase 1 is allowed to
reject a car automatically.

---

## 2. Design principles

**Rules where rules work. AI where judgment is required. The model never produces a number.**

A guarantee is a financial liability. A rules engine that rejects flood damage is correct
every time, costs nothing, and can be explained to a customer six months later. An LLM asked
the same question is right *almost* always — and its failures are silent.

Claude's role is therefore narrow and deliberate:

- **Normalise** inconsistent vocabulary into a canonical taxonomy
- **Weigh** ambiguous evidence and explain it in Georgian
- **See** what structured data cannot express

Four rules that follow from this and constrain everything below:

1. **Cheapest evidence first.** Every pipeline stage can terminate the run. Most cars resolve
   for free.
2. **Every decision is replayable.** Inputs, ruleset version, prompt version and model are
   recorded. No conversational memory anywhere.
3. **The model drafts; a human approves.** It never activates a ruleset and never finalises a
   doll verdict.
4. **Facts come from the database; only prose comes from the model.**

---

## 3. Data foundation

### What exists today

| Table | Rows | Use |
| --- | --- | --- |
| `vehicles` | 6,937 | Canonical hub |
| `iaai_lots` | 4,000 | Damage, odometer, auction date |
| `copart_lots` | 2,936 | Damage, odometer, sale date, bid |
| `myauto_listings` | 2,212 | Georgian market comparables |
| `apiauctions_records` | **14** | Per-VIN sale history |
| `autohelperbot_records` | **8** | Photos, detail |
| `carfax_reports` | **5** | Ownership chain, damage events |

### Findings that shape the design

**A. The two auction sources do not share a vocabulary.**

```
Copart:  FRONT END 1068 · MINOR DENT/SCRATCHES 371 · REAR END 324 · SIDE 300
         NORMAL WEAR 238 · MECHANICAL 172 · WATER/FLOOD 44 · VANDALISM 23
         BURN 21 · ROLLOVER 20 · BIOHAZARD/CHEMICAL 10
IAAI:    Normal Wear & Tear 2082 · Front End 707 · Rear 206 · Right Side 148
         Left Front 118 · Front & Rear 93 · Unknown 47 · Rollover 35
```

Copart encodes *nature* (`MECHANICAL`), IAAI encodes *position* (`Left Front`). IAAI has no
flood, burn or vandalism code in its top values. **Rules written against raw strings silently
miss one source** — a canonical taxonomy is mandatory.

**B. `Normal Wear` cannot be a hard rejection.** 2,082 IAAI rows plus 238 Copart — roughly
half the inventory. Rejecting it rejects the business. It is almost certainly the *doll*
trigger, not a rejection. See §16.

**C. The rules are finer-grained than the data.** The policy separates engine from
transmission damage; Copart collapses both into `MECHANICAL`. That distinction can only come
from CarFax or photos.

**D. Codes the policy does not mention**: `BIOHAZARD/CHEMICAL`, `ALL OVER`, `UNDERCARRIAGE`,
`TOP/ROOF`, `Unknown`. Under a naive allow-list these pass as eligible.

**E. There is no time depth.** Every Copart row was imported on a single day (2026-07-26).
Zero VINs repeat, and zero appear at both auctions. **Doll criterion #3 — "sold at auction in
other years" — is not computable from current data.** It becomes computable the moment the
2–3 year archive is loaded, at no per-VIN cost.

**F. IAAI dates carry no year.** `"Tue Jul 21, 11:30am CDT"` versus Copart's
`"07/20/2026 06:00 pm GMT+4"`. Every future snapshot inherits this hole — fix in the scraper
before more accumulate.

**G. `sale_date` is the *scheduled* auction date, not a past sale.** Those July 2026 dates are
upcoming listings. Historical sale evidence comes from API Auctions or the archive, not this
column.

**H. Enrichment coverage is negligible.** 5 CarFax reports against 6,937 vehicles. Phase 2
leans on CarFax for two of five criteria, so either the archive supplies that history or it
must be bought per VIN — which is exactly why the pipeline fetches lazily (§5).

---

## 4. System architecture

No new services. Everything extends what runs today.

```
        ┌──────────────────────────────────────────────────────────┐
        │  vinworker  (Python, existing queue worker)               │
        │    • MarkItDown: CarFax PDF → markdown (no vision tokens) │
        │    • photo fetch + downscale to ~1024px                   │
        │    • archive loader (historical snapshots)                │
        └───────────────────────┬──────────────────────────────────┘
                     existing /api/worker-api (X-Worker-Token)
                                │
        ┌───────────────────────▼──────────────────────────────────┐
        │  backend  (NestJS)                                        │
        │  src/ai/                                                  │
        │    taxonomy/   canonical damage codes, versioned          │
        │    rules/      ruleset interpreter + predicates           │
        │    pipeline/   staged orchestration, lazy fetch planner   │
        │    claude/     Anthropic SDK client, versioned prompts    │
        │    report/     assessment → JSON → HTML/PDF               │
        │    pricing/    parts + labour rates (Phase 3)             │
        └───────────────────────┬──────────────────────────────────┘
                                │
     ┌──────────────┬───────────┴────────────┬───────────────────┐
  rulesets      taxonomy            ai_assessments        assessment_reviews
  (versioned)   (versioned)         (immutable audit)     (human feedback)
```

**Why this split.** MarkItDown is a Python library and image downscaling is cheap in Python —
both belong in the worker, which already has a queue, retries and an ingest path. Decision
logic belongs in the backend, which already has the data, provenance, the spend cap and the
audit trail.

**Three existing systems it plugs into rather than replacing:**

- **Job queue** (`scrape_jobs` / gathering) — evaluation is asynchronous; vision takes seconds
  to minutes and must never block a request.
- **Spend cap** (`spend_events`, `assertWithinCap`, `UNIT_COST_CENTS`) — Claude usage is
  metered identically to CarFax and API Auctions. Without this a bulk sweep is an unbounded
  bill.
- **Provenance** — assessments are *opinions*, not facts, so they get their own tables rather
  than polluting `vehicle_attributes`.

---

## 5. The decision pipeline

Evidence is fetched in cost order. Every stage can end the run.

```
Stage 0 — free            stored auction data → taxonomy → Phase 1 rules
                          ├ REJECTED (flood, mileage, …)      STOP   $0.00
                          ├ ELIGIBLE, no doll trigger         STOP   $0.00
                          └ doll candidate → Stage 1

Stage 1 — $0.01           API Auctions: sale history, photo inventory
                          └ doll score < vision_threshold     STOP

Stage 2 — $1.00           CarFax → MarkItDown → structured events
                          └ decisive either way               STOP

Stage 3 — LLM tokens      vision: restoration check on selected photos
                          └ judgment → report → review queue
```

On 4,182 auction vehicles, fetching CarFax for everything is roughly **$4,000**; fetching it
only at Stage 2 is a few hundred. The staging *is* the cost strategy.

**Requirements are derived, not declared.** Each predicate declares its own data dependency in
code:

| Predicate | Needs | Cost |
| --- | --- | --- |
| `damage_in`, `odometer_miles_gte`, `make_in` | stored lots | free |
| `distinct_auction_years_gte` | archive / lots by year | free |
| `sale_history_count_gte` | API Auctions | $0.01 |
| `damage_event_count_gte`, `insurer_in_ownership_chain` | CarFax | $1.00 |
| `visual_restoration_score_gte` | photos + vision | tokens |

The pipeline computes the minimal fetch plan from the **active ruleset**. Add a rule using
`insurer_in_ownership_chain` and CarFax becomes required automatically; remove it and the
system stops paying for CarFax. A dashboard checklist would drift — someone adds the rule,
forgets the checkbox, and the rule silently never fires.

---

## 6. Phase 1 — guarantee eligibility

```
raw damage strings   →   canonical codes   →   ruleset   →   decision + reason code
"WATER/FLOOD"            FLOOD                 rule#1        REJECTED: FLOOD_DAMAGE
"Normal Wear & Tear"     NO_VISIBLE_DAMAGE     rule#7        → Phase 2
"Left Front"             IMPACT_FRONT          default       ELIGIBLE
```

**Taxonomy.** A versioned table mapping every known Copart and IAAI string to a canonical
code. The ~26 observed values cover the overwhelming majority of rows and are written once by
hand and reviewed by the team. Data, not AI.

**LLM normalisation — unknowns only.** An unseen string triggers one Claude call that maps it
to a canonical code or flags it for review, and **the result is written back permanently**.
Cost tends to zero: the long tail is finite and each string is paid for once, ever. This is
the only AI in Phase 1.

**Rules engine.** The ruleset interpreter (§9) over a closed predicate set. Every outcome
carries a reason code and a Georgian message.

---

## 7. Phase 2 — doll (კუკლა) detection

| # | Business criterion | Computed by | AI? |
| --- | --- | --- | --- |
| 1 | Many damage events in history | Count CarFax + API Auctions events | No — SQL |
| 2 | Insurer sold it, dealer bought from insurer | Ownership chain | Needs CarFax extraction |
| 3 | Sold at auction in other years | Repeat-appearance index across snapshots | No — SQL, **needs the archive** |
| 4 | Dealer selling, no damage, at a salvage auction | Seller + damage + auction type | No — rules |
| 5 | Clean history but visually restored | Panel gaps, paint mismatch, overspray | **Yes — vision** |

**Stage A — signals (no AI).** A feature vector per VIN: damage-event count, distinct auction
years, insurer-in-chain flag, dealer-at-salvage flag, title brands, odometer-rollback flag.

**Stage B — CarFax extraction (AI, cheap).** MarkItDown converts the PDF to markdown in the
worker — no vision tokens — then one Claude call with a structured output schema returns typed
events `{date, type, owner_type, damage_severity, odometer}`. Cached per VIN forever; the
report does not change.

**Stage C — visual restoration check (AI, vision).** Only for cars whose history is clean but
whose signals are borderline. Returns structured evidence with per-finding confidence, never a
bare verdict.

**Stage D — judgment.** Claude receives the signal vector plus visual evidence and returns
`{is_doll, confidence, reasons[], reasoning_ka}`. This is where an LLM genuinely earns its
place: the criteria are a human heuristic, not a formula, and the output must be explainable
to a Georgian-speaking team.

**The result is advisory.** It routes to human review; it never auto-rejects.

---

## 8. Phase 3 — damage → parts → repair

```
photos → [vision] → findings → [derivation table] → parts & operations → [pricing] → estimate
          AI                     your domain rules                        your rates
```

**Vision output** uses **fixed enums** for part and damage type — free text makes the output
unusable downstream and names the same part three ways across three calls:

```jsonc
{
  "views_covered": ["front", "left", "rear"],
  "findings": [{
    "part": "FRONT_BUMPER_COVER", "damage": "CRACKED", "severity": "moderate",
    "confidence": 0.82,
    "evidence": "crack running from the left fog lamp to the wheel arch"
  }],
  "hidden_damage_risk": "high",
  "hidden_damage_note": "front impact with airbag deployment — structural inspection advised"
}
```

**Parts derivation (no AI).** A table maps `(part, damage, severity)` → operation
(repair/replace/blend) and implied parts. A cracked bumper implies clips and possibly the
absorber; a deployed airbag implies the module, clock spring and often pretensioners. **This
knowledge belongs in a table your team owns** — it is where domain expertise lives and where
the model would confabulate.

**Pricing (absolutely no AI).** Parts prices and labour hours come from your database. **The
model must never emit a currency figure.** It identifies what is damaged; your pricing table
produces the number. This is the single most important boundary in the system — a hallucinated
price becomes a real financial commitment.

---

## 9. Configuration model

Three versioned artefacts, all editable from the admin dashboard, all referenced by version
from every assessment.

### 9.1 Ruleset

A flat, ordered list. **First match wins.** No nesting, no boolean algebra, one `except`
clause per rule.

```jsonc
{
  "version": 4,
  "status": "active",                 // draft → active → archived; never edited in place
  "activated_by": "anri.dartsmelia@caucasusauto.com",

  "phase1": {
    "reject": [
      { "id": "flood", "when": { "damage_in": ["FLOOD"] },
        "reason_code": "FLOOD_DAMAGE", "message_ka": "ჩაძირული" },

      { "id": "burn",  "when": { "damage_in": ["BURN","BURN_ENGINE","BURN_INTERIOR"] },
        "reason_code": "BURN_DAMAGE",  "message_ka": "დამწვარი" },

      { "id": "mileage", "when": { "odometer_miles_gte": 150000 },
        "except": { "make_in": ["TOYOTA","LEXUS"] },
        "reason_code": "HIGH_MILEAGE", "message_ka": "გარბენი 150,000+ მილი" },

      { "id": "mileage_toyota",
        "when": { "make_in": ["TOYOTA","LEXUS"], "odometer_miles_gte": 200000 },
        "reason_code": "HIGH_MILEAGE", "message_ka": "გარბენი 200,000+ მილი" }
    ],
    "review": [
      { "id": "no_damage_at_salvage", "when": { "damage_in": ["NO_VISIBLE_DAMAGE"] },
        "reason_code": "DOLL_CANDIDATE", "route_to": "phase2" }
    ],
    "default": "eligible"
  },

  "phase2": {
    "signals": [
      { "id": "repeat_auction", "when": { "distinct_auction_years_gte": 2 }, "weight": 30 },
      { "id": "insurer_chain",  "when": { "insurer_in_ownership_chain": true }, "weight": 25 },
      { "id": "many_damages",   "when": { "damage_event_count_gte": 3 }, "weight": 20 }
    ],
    "review_threshold": 40,
    "vision_threshold": 25
  }
}
```

**Why deliberately dumb.** Config-driven rules decay predictably: thresholds, then AND/OR,
then nesting, then arithmetic — and two years later you have an undocumented programming
language with no type checker and no tests. The predicate vocabulary is **closed** and each
predicate is unit-tested TypeScript. If a policy cannot be expressed, that means writing a new
tested predicate, not a richer config language.

### 9.2 Source policy

```jsonc
"sources": {
  "carfax":       { "enabled": true,  "max_age_days": 180, "on_unavailable": "degrade" },
  "apiauctions":  { "enabled": true,  "max_age_days": 30,  "on_unavailable": "degrade" },
  "photos":       { "enabled": true,  "max_images": 8, "downscale_px": 1024 },
  "autohelperbot":{ "enabled": false, "note": "office VPN only" }
},
"budget": { "max_cost_per_vehicle_cents": 150, "stop_on_cap": true }
```

`on_unavailable` is the important field. `degrade` proceeds with lower confidence and records
the gap in the report's data-coverage section; `block` parks the assessment as `needs_data`.
Either way a missing source becomes **visible and actionable** rather than a silent loss of
decision quality.

### 9.3 Lifecycle — and the gate that makes this safe

```
draft ──validate──► dry-run ──review impact──► activate (v+1) ──► previous archived
```

**Validation** catches more than schema errors: every `damage_in` value must exist in the
current taxonomy, every reason code needs a Georgian message, no rule may be unreachable
(easy to create accidentally with first-match-wins), and `vision_threshold ≤ review_threshold`.

**Dry-run** is the point of the whole design. Before activation, execute against the entire
history:

```
Ruleset v4 (draft) vs v3 (active) — 4,182 vehicles
  decisions changed:  312  (7.5%)
    eligible → rejected     284      ← rule "mileage"
    rejected → eligible      11
    eligible → doll review   17
  ⚠ rule "mileage" alone flips 284 vehicles — confirm this is intended
```

Someone typing `1500` instead of `150000` discovers it here. This is what makes rule editing
safe to hand to the business.

Because Phase 1 involves no model calls, the entire back catalogue can be replayed under a new
ruleset **for free**.

### 9.4 AI-drafted rulesets — drafting only

The dashboard may accept plain language — *"reject flood, fire and vandalism; over 150,000
miles except Toyota and Lexus at 200,000"* — and have Claude emit a conforming ruleset via
structured output. It then passes **the same gate as a hand-written one**: validate → dry-run →
human activates. The schema stops it inventing predicates. **The model can never activate a
ruleset.**

---

## 10. The decision report

Produced for every outcome: `REJECTED`, `ELIGIBLE`, `ELIGIBLE — DOLL RISK`.

**Facts are rendered from stored structured data. Only the Georgian narrative is generated.**
The model is never asked to restate a mileage figure or a damage code, because a model that
restates facts eventually restates one wrong — and a report claiming 140,000 miles against a
record of 160,000 destroys trust in the whole system.

```
┌─ VERDICT ─────────────────────────────────────────────┐
│  არ გაიცემა გარანტია · REJECTED                       │
│  reason: FLOOD_DAMAGE                   ruleset v4     │
└───────────────────────────────────────────────────────┘
1  Vehicle          VIN, year/make/model, odometer, canonical damage, sources held
2  Decision path    every rule evaluated, which fired                  deterministic
3  Evidence         signal-by-signal values with provenance            deterministic
4  Doll signals     the five criteria, each with its data              if reached
5  Visual findings  per-photo findings, confidence, thumbnails         if vision ran
6  Data coverage    what was held, what was missing, what that limits  ← trust
7  Reasoning (ქართულად)                                                ← only LLM prose
8  Audit            model, prompt version, ruleset version, cost, overrides
```

Section 6 matters more than it looks: *"no CarFax available; assessment based on auction data
only"* is the difference between a defensible conclusion and a confident guess.

Stored as **structured JSON**, rendered on demand to HTML and PDF. Never store the rendered
output as source of truth — a template change then re-renders the back catalogue with no API
calls.

---

## 11. Human in the loop

```
queued → assessed ─┬─► auto_final                    rules-only rejects
                   └─► awaiting_review ──► reviewed ──► final
                                            ├ confirmed
                                            ├ overridden (reason required)
                                            └ needs_data (re-queue)
```

**What reaches a reviewer** — deliberately not everything, or reviewers stop reading: all doll
risk, confidence below threshold, poor photo coverage, unmapped damage codes, and any
rules-vs-model disagreement. A clean flood rejection needs nobody.

**Three kinds of feedback**, because they teach different things:

1. **Verdict correction** — trains rules and the judgment prompt.
2. **Signal correction** — *"that is a reflection, not overspray"*. Without this, **a right
   answer for the wrong reason is indistinguishable from a right answer**.
3. **Outcome feedback** — *"we guaranteed it and it cost 1,800 GEL"*. The only ground truth,
   arriving weeks later, so it must be capturable against the VIN long after the assessment
   closed.

**Roles** reuse the existing three: expert reviews, admin overrides, superadmin edits rules
and taxonomy. Every review records user, timestamp and prior value.

**Feedback never silently changes behaviour:**

```
overrides + outcomes → golden set → prompt/rule/taxonomy change
                                  → replay golden set → compare → ship as a version
```

That replay step is the difference between improving and drifting.

### Context, memory and learning — three different things

- **Per-decision context** is small: a few thousand tokens plus images, far inside the 1M
  window. The discipline is to send *less*, not more.
- **Conversational memory is deliberately not used.** Each evaluation is a fresh, independent
  request — no session, no memory tool, no compaction. A guarantee decision must be
  reproducible, replayable and identical for identical cars.
- **Learning happens outside the context window**: taxonomy growth, rule refinement, prompt
  iteration, and optionally deterministic retrieved examples (similar past decisions *with
  human verdicts*, selected by a fixed rule and recorded by ID so replay still works).

What to avoid: free-form model notes about past cars. It feels like learning, it is
unauditable, and when a decision is challenged there is no way to say why.

---

## 12. Data model

New tables. Everything else already exists.

| Table | Purpose | Key columns |
| --- | --- | --- |
| `damage_taxonomy` | source string → canonical code | `source, raw_value, canonical_code, version, mapped_by` |
| `rulesets` | versioned decision policy | `version, status, config jsonb, activated_by, activated_at` |
| `ai_assessments` | one immutable row per evaluation | `vin, phase, verdict, reason_code, confidence, signals jsonb, report jsonb, ruleset_version, taxonomy_version, prompt_version, model, cost_cents, created_at` |
| `assessment_reviews` | human feedback | `assessment_id, reviewer_id, action, feedback_type, reason, prior_value, created_at` |
| `vehicle_outcomes` | ground truth, recorded later | `vin, guaranteed_at, outcome, cost_gel, notes` |
| `auction_appearances` | repeat-appearance index from the archive | `vin, source, auction_date, snapshot_date, lot_ref` |
| `parts_catalog` / `labour_rates` | Phase 3 pricing | owned by the business |

`ai_assessments` rows are **never updated** — a re-evaluation writes a new row. That is what
makes "why was this rejected in March?" answerable.

`auction_appearances` is the archive loader's output and the thing that makes doll criterion #3
work (§3-E).

---

## 13. Claude integration

**Direct SDK, not MCP.** MCP exists so a client can *discover* tools it did not know about —
built for open-ended interactive work. This pipeline has fixed, known steps, each a single call
with a schema-constrained output. MCP would add a server and token cost for discovery, and
would cost the determinism and replayable audit trail the decisions require.

MCP would earn its place later as a *different* product: an internal analyst assistant where
the team asks *"which cars did we flag as dolls last month, and how many did we buy anyway?"*
The pipeline decides; MCP would let humans interrogate the decisions.

**Model:** `claude-opus-5` by default — $5 / 1M input, $25 / 1M output.

**Request shape:**

- `output_config: {format: {...}}` — structured outputs on **every** call. No free-text
  parsing anywhere.
- `thinking: {type: "adaptive"}` for Phase 2 judgment and Phase 3 vision.
- `output_config: {effort: "high"}` default; `"max"` for Phase 3 estimates.
- Streaming for Phase 3 (long outputs, avoids HTTP timeouts).

**Token discipline:**

| Lever | Effect |
| --- | --- |
| MarkItDown for CarFax PDFs | text instead of document tokens — large saving |
| Downscale photos to ~1024px | 60–80% of vision tokens |
| Prompt caching (taxonomy + system prompt as stable prefix) | large on repeat calls |
| Batch API for the back-catalogue sweep | **50%**, asynchronous |

Prompt caching and downscaling are free wins — do both regardless. Batch suits the initial
sweep. Dropping to a cheaper model anywhere is a business decision, not a default.

**Metering.** Every call records real token cost into `spend_events` alongside CarFax and API
Auctions, and `assertWithinCap()` runs before it.

---

## 14. Evaluation — the backtest comes first

**2–3 years of historical data exists outside the platform.** It is four datasets with
different value:

| Dataset | Unlocks |
| --- | --- |
| Auction snapshots over time | Repeat-appearance index — doll criterion #3, free |
| Decisions made (guaranteed / not) | Backtest Phase 1 rules against expert judgement |
| **Outcomes (which guarantees cost money)** | **The only ground truth. Sets the doll threshold.** |
| Repair invoices | The only honest measure of Phase 3 estimates |

**Run the backtest before building anything else.** Load the archive, apply the proposed rules,
compare against what the team actually decided:

- Where do rules and experts disagree, and who was right?
- What was the real outcome distribution for `NORMAL WEAR`? **That settles the biggest open
  question with data rather than opinion.**
- How many cars would each doll signal have caught, and how many actually went bad?
- What threshold balances a missed doll (a payout) against a false doll (a lost deal)?

Costs nothing, needs no API key, and either validates this design or corrects it before any
money is spent building.

**Ongoing:** a golden set replayed on every prompt, taxonomy, ruleset or model change. Phase 1
targets 100% agreement (any disagreement is a taxonomy bug). Phase 2 tracks precision and
recall separately — the business decides which error hurts more. Phase 3 reports median
absolute error against real invoices, in GEL.

---

## 15. Rollout

| Milestone | Deliverable | Depends on |
| --- | --- | --- |
| **M0** | Archive loader + `auction_appearances` + **backtest report** | Access to the historical data |
| **M1** | Versioned taxonomy + ruleset schema + interpreter + reason codes. No AI. | M0 findings, team review |
| **M1b** | Rules dashboard: edit, validate, **dry-run impact**, activate | M1 |
| **M1c** | Source policy + derived requirements + staged lazy fetching | M1b, spend metering |
| **M2** | Claude client, prompt versioning, `ai_assessments`, spend metering | M1c, API key in Vault |
| **M3** | MarkItDown CarFax extraction → structured history events | M2, worker job type |
| **M4** | Doll signals + judgment, advisory, surfaced in the UI | M3, golden set from M0 |
| **M4b** | Review queue, override capture, outcome feedback | M4 |
| **M5** | Vision restoration check feeding Phase 2 | M4b, image pipeline |
| **M6** | Phase 3 damage assessment → parts list | M5, parts taxonomy |
| **M7** | Pricing table → full repair estimate | M6, labour rates and parts prices |
| **M8** | *(optional)* MCP server for ad-hoc team queries | M4+ |
| **M9** | *(optional)* Deterministic retrieved examples in judgment | enough reviewed assessments |
| **M10** | *(optional)* Plain-language → ruleset drafting | M1b, a settled schema |

**M0 and M1 involve no AI, no API key and no cost**, and together deliver most of Phase 1's
business value. Run M1 in shadow mode against live decisions before a single token is spent.

The decision report is not a milestone — it is built incrementally from M1, where it already
renders verdict, rule path, evidence and coverage. A rules engine whose output nobody can read
does not get adopted.

---

## 15b. What is built today

Shipped into the platform on 2026-09-07 — the sandbox prototype (`sandbox/vin_lab/`) is
superseded and kept only as a reference. This is a slice of **M2 + M4 + M6** taken ahead of
M0/M1: the rules live in the prompt rather than in a versioned ruleset, and the archive-derived
doll criterion #3 is still uncomputable. Everything below is real code with a real cost.

### Backend — `apps/backend/src/ai/`

| File | Role |
| --- | --- |
| `schemas.ts` | zod structured-output schemas. No price field anywhere. |
| `prompts.ts` | `PROMPT_VERSION`, the guarantee system prompt, the damage system prompt |
| `profile.service.ts` | gathers all seven sources for a VIN, **including the CarFax text**; emits sorted-key JSON so the cache prefix is byte-stable |
| `media.service.ts` | downloads and validates auction photos into base64 image blocks |
| `claude.service.ts` | one `messages.stream(...).finalMessage()` per call, adaptive thinking, `cache_control` on the system prompt, most-specific-first error mapping |
| `assessment.service.ts` | gather → guarantee → photos → damage, detached from the request, live `steps` written to the row |
| `ai.controller.ts` | the five endpoints below |

Streaming is not optional: at `effort: max` with eight photos the SDK refuses a non-streaming
request that could exceed its ten-minute ceiling.

Structured output is retried once. Constrained decoding should make the schema unbreakable, but
a response occasionally fails validation anyway — and with one assessment per VIN, discarding a
run for a transient parse miss is not recoverable. Only schema failures retry; auth errors, rate
limits and refusals do not.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/ai/status` | `{ configured }` — lets the UI hide the trigger when no key is set |
| `POST /api/ai/assess` | creates the row, returns immediately, work continues in the background. **Once per VIN** — see below. |
| `GET /api/ai/assessments?vin=&limit=` | history, newest first |
| `GET /api/ai/assessments/:id` | poll a run, or replay a stored one |
| `GET /api/ai/latest/:vin` | newest completed assessment for a VIN |

**CarFax is read.** `CarfaxService.textFor(vin)` extracts the stored PDF to plain text with
`pdf-parse` and caches it on `carfax_reports.text`, so a report is converted once per VIN rather
than once per assessment (~4k tokens, ~2¢ of input). The text goes into the guarantee prompt as
its own block. This is M3 without MarkItDown: the sandbox used a Python library the NestJS
backend cannot call, and a Node extractor produces the same text.

Without it the model can only answer "unverified" for doll criteria 1 and 2, which are precisely
the CarFax-derived ones — every assessment run before this led its `data_gaps` with exactly that
complaint. Extraction failures degrade rather than fail: the prompt falls back to saying the text
could not be read.

`ai_assessments` exists as described in §12, minus `phase` (one row covers both phases) and
`ruleset_version`/`taxonomy_version` (no ruleset yet). Rows are never updated after they finish.
Each paid call is metered through `SettingsService` — `assertWithinCap('ai_assessment')` before,
`recordSpend` after — so the existing monthly cap governs AI spend too.

A run that fails halfway keeps what completed: a damage-pass failure leaves a valid guarantee
verdict on the row, marked `status: 'error'`, and the UI still renders it.

**A VIN is assessed once.** `POST /assess` resolves three ways:

| Prior state for the VIN | Response |
| --- | --- |
| a run in flight | `200` with that run — a double-click or a reopened drawer rejoins it |
| a `done` run, or an errored run that still reached a verdict | `409` — the decision exists; re-running would re-buy both passes |
| nothing, or only attempts that produced no verdict | a new run starts |

The service checks, and a partial unique index — `ux_ai_assessments_live_vin` on `(vin) WHERE
status = 'running'` — makes it hold under concurrency, since a read-then-write cannot. A losing
insert is caught on `23505` and answered with the winner's row rather than an error.

There is deliberately **no force flag and no override in the UI**. Removing the row is the only
way to re-assess a VIN, which is a superadmin database action and leaves an obvious trace. If
`PROMPT_VERSION` changes and a bulk re-assessment is wanted, that is a migration, not a button.

### Frontend — `apps/frontend/src/features/ai/`

| File | Role |
| --- | --- |
| `labels.ts` | verdict vocabulary EN/KA, tone mapping, formatting |
| `AiPanel.tsx` | the block in the vehicle drawer: trigger, live steps, standing verdict, earlier runs. The trigger disappears once a verdict exists. |
| `AssessmentReport.tsx` | the decision report — same markup on screen and on paper |
| `ReportModal.tsx` | full-bleed reading surface, portalled to `<body>`, "Export PDF" |
| `AiAssessmentsPanel.tsx` | Admin → AI assessments: every run, what it decided, what it cost |

PDF export is the browser's own print-to-PDF against a `@media print` sheet, so no PDF library
enters the bundle. The print sheet forces the light palette — a dark-theme reader would
otherwise export near-white text onto white paper.

A run outlives the drawer: progress is a database row, so closing and reopening picks it back up.

### Not yet built

Sections 9 (ruleset/dashboard), 14 (backtest) and the `damage_taxonomy`, `rulesets`,
`vehicle_outcomes` and `auction_appearances` tables. The guarantee rules currently live in
`prompts.ts` under `PROMPT_VERSION`; moving them into a versioned ruleset is M1 and does not
change the endpoints above.

---

## 15c. Dual language, and reviewer feedback (Phase 1)

Shipped 2026-09-14 as `PROMPT_VERSION = 'v2'`. Two features, one release, because they answer
the same question: *how does what a human knows get back into the model?*

### Georgian: generate English, then translate

v1 asked the assessment model for `reasoning_ka` inline. v2 removes that field and adds a third
pass. The English report is produced first; a separate call renders it into Georgian and stores
the result in **`ai_translations`**, keyed `(assessment_id, lang)`.

Three reasons this is a separate artifact rather than more `_ka` fields:

1. **Cost.** Georgian prose was being generated at assessment prices, on a call already running
   at high effort with eight photos. The translation pass runs at `AI_TRANSLATE_EFFORT` (`low`)
   with no images and no extended thinking, and on its own model.
2. **It can be redone.** A poor translation is re-run for about 13c. Re-running an assessment
   is refused by design (§15b), and it must stay refused — but correcting a *rendering* is not
   revising a *decision*, and the two must not share a row.
3. **Feedback stays attributable.** A reviewer saying "the Georgian is clumsy" and a reviewer
   saying "the finding is wrong" are different claims. Separate artifacts, and a `lang` column
   on every feedback row, keep them apart.

Only the model's own prose is translated. Every closed vocabulary — verdicts, severities,
operations, damage types, the five doll criteria, and all interface chrome — is a static pair in
`apps/frontend/src/features/ai/labels.ts`: free, instant, and identical on every report. Feeding
an enum through a translator only creates a way for two reports to word the same value
differently.

**Array alignment is enforced, not trusted.** Translated arrays are matched to the English by
position, so a translator that merged two findings would attach the wrong Georgian sentence to
the wrong row — and the reader would never know. `translation.service.ts` checks every array's
length against the English, falls back to the English for any element that is short, and records
what it repaired in `ai_translations.warnings`.

`@fontsource/noto-sans-georgian` (Georgian subsets only) now sits in `--font-ui` and
`--font-display`. IBM Plex and Barlow have no Georgian coverage; without it every Georgian glyph
fell through to whatever the operating system happened to have.

### Feedback: correct / incorrect / missing

Not like/dislike. A thumb records satisfaction, and an expert can be dissatisfied with a correct
`REJECTED` verdict or pleased by a confident wrong one — six months later there is no way to
tell which a thumb meant. `correct` / `incorrect` / `missing` (`სწორია / არასწორია / აკლია`) are
claims about the world, and only those are usable later.

**Addressing.** Every mark is stored against an RFC 6901 JSON pointer into the assessment
payload — `/damage/findings/3` — never "the fourth row of the damage table". Index addressing is
safe precisely because assessment rows are immutable. The vocabulary lives in
`ai/report-sections.ts` and is served at `GET /api/ai/feedback/sections`, so the UI never
hard-codes a pointer.

The **client sends an address, never a value.** The server resolves the pointer against the
stored row and freezes the result into `target_value`. That is what makes each row
self-describing years later, and what lets a different addressing scheme be derived from these
rows without a backfill.

**Two granularities.** A section-level "all correct" is one click and expands server-side into
one `origin='affirmed'` row per item; per-item dissent is `origin='explicit'` and wins whichever
order the two were clicked in. Section-only marks are unattributable; item-only marks never get
filled in. The `origin` column keeps the weaker evidence labelled as such.

**Every block renders, including the empty ones.** Previously a section vanished when its array
was empty, which left a reviewer nowhere to say *"it found no restoration signs and this car is
obviously resprayed"* — the single most valuable correction the system can collect. An absent
finding needs a heading as much as a present one.

**Append-only.** Changing your mind writes another row; the current state is the newest row per
`(assessment, target, reviewer)`, resolved with `DISTINCT ON`. Nothing is updated, nothing is
deleted, and `retracted` is a verdict rather than a `DELETE`. Withdrawal fans out over the items
exactly as affirmation does — un-ticking "all correct" retracts the labels it created, minus any
item the reviewer judged themselves. Without that, a reviewer who changed their mind would leave
behind per-item labels they had explicitly taken back, and Phase 2 would train on them.

**Deliberately absent:** adjudication, contested state, conflict resolution. Three people share
an office. Every design that added arbitration also had to exclude disputed items from the
training set — which discards exactly the cases worth learning from. Two reviewers who disagree
get two rows, shown side by side. A comment is never required either: gating the highest-value
sentiment behind writing a sentence between auction lots is how a feedback system ends up
holding nothing but approvals.

| Table | Purpose |
| --- | --- |
| `ai_translations` | one Georgian rendering per assessment, re-runnable |
| `assessment_feedback` | append-only marks, pointer-addressed, value frozen at write time |
| `assessment_reviews` | one envelope per reviewer per assessment: sign-off, overall note, and `corrected_verdict` |

`assessment_reviews.corrected_verdict` is the highest-value column in the schema and the cheapest
to fill: everywhere else a human grades an answer, and there they give one.

**Measured, on a sixteen-finding report (assessment #7):**

| | Opus 5 | Sonnet 5 |
| --- | --- | --- |
| Input / output tokens | 6,844 / 11,539 | 6,844 / 11,987 |
| Cost | 32c | **13c** |
| Wall clock | 7m 55s | 6m 05s |

The token count is what it is: Georgian tokenizes at roughly two to three times English for the
same text, and the report is large. Disabling extended thinking changed the output length by
under 5% — it was never the driver. **The only lever is the model**, so the default is
`claude-sonnet-5`, whose Georgian a reader could not distinguish from Opus's. That is also why
translation is **detached from the assessment run**: six minutes would have roughly doubled a
run the user is watching, to produce a rendering they may not switch to. The row is marked done
first, and the report modal polls for the Georgian and offers a button.

Both models mishandled `UPPER_SNAKE_CASE` part codes in the first cut — Opus handed
`FRONT_BUMPER_COVER` back untranslated, Sonnet rendered the "cover" as ღილაკი (a button). That is
an input problem, not a translation problem: the code is now expanded to "front bumper cover"
before it is sent, and the handful of terms that still came out wrong are pinned in a `GLOSSARY`
constant in `prompts.ts`. **That glossary is where a `bad_translation` mark should land** — one
line, no model change, applies to every report from then on.

### Supporting changes

- **`ai_assessments.prompt_sha`** — a fingerprint of every word sent to the *assessment*,
  wrappers included. `PROMPT_VERSION` is a promise a human has to remember to keep; this is the
  fact. The per-call wrappers moved out of `assessment.service.ts` into `prompts.ts` so the
  fingerprint actually covers them. The translation prompt is fingerprinted **separately**
  (`TRANSLATE_SHA`, stored on `ai_translations.prompt_sha`): folding it in meant that editing the
  Georgian glossary changed the fingerprint of every future assessment, so two runs asked a
  byte-identical question would have looked like they had not been.
- **The doll criteria are an enum** (`DOLL_CRITERIA`). v1 let the model name them freely, so the
  same criterion arrived as "Criterion 4", "Dealer selling at insurance auction" and "no damage
  noted / dealer seller" across three runs. The key is ours, so the Georgian label is a lookup
  rather than a call.
- **`recordSpend` books the measured cost.** It was booking a flat 30c per call regardless: two
  passes on a photo-heavy lot cost more than that and a translation costs a fraction of it, which
  made the monthly cap notional.

### New endpoints

| Endpoint | Purpose |
| --- | --- |
| `GET /api/ai/assessments/:id/translation?lang=ka` | the Georgian rendering, or null |
| `POST /api/ai/assessments/:id/translation` | produce it, or `?force=true` to redo it |
| `GET /api/ai/feedback/sections` | the addressing vocabulary |
| `GET /api/ai/assessments/:id/feedback` | every mark on one report, plus my own review |
| `POST /api/ai/assessments/:id/feedback` | record one mark |
| `POST /api/ai/assessments/:id/review` | overall note, corrected verdict, sign-off |
| `GET /api/ai/feedback/export` | flat rows for a Phase 2 pass (admin) |
| `GET /api/ai/feedback/stats` | collection progress (admin) |

Comments export **verbatim, Georgian included**. The reviewer's own words are the evidence; a
paraphrase would be the thing we then acted on.

### Phase 2 is not built, on purpose

Phase 2 is *using* this data, and at single-digit assessment counts almost nothing works: the
interval on any pass rate spans roughly forty points. What is worth building first needs no
labels at all — a deterministic conformance grader (no price token anywhere in the output, every
`photo_index` in range, all five doll criteria present, `reasoning_ka` actually in Georgian
script). After that, error analysis into a prompt edit, which pays off from the first defect.

Fine-tuning, RLHF and retrieved few-shot are **not worth building at this volume** and are not
planned. Two things do block the loop and should be built before the corpus grows:

1. **`replay(vin, prompt_version)`** writing to a separate table, invisible to `latestFor()` by
   construction. Without it a prompt fix can never be tested against the cars that have feedback.
   Note that `thinking: adaptive` has no seed, so measure the noise floor between two identical
   replays before reading anything into a diff, and compare verdicts and reason codes rather than
   prose.
2. **Photo archiving.** `media.service.ts` keeps only URLs, and the report renders `<img>`
   straight off the auction CDN — so a printed guarantee loses its images once the lot ages off,
   and no replay is possible. Downscaling to 1024px on the way into object storage is worth
   60-80% of the vision tokens as well (§13). Blocked on the Copart/IAAI terms of service.

Most corrections are not prompt bugs, and routing matters more than volume: repeated part
renames belong in `damage_taxonomy` (which works at n=3), verdict corrections on flood/burn/
mileage belong in the M1 ruleset (dry-runnable at zero API cost), and `source_actually_held`
is a collection bug a prompt change would paper over.

---

## 15d. Collection is a precondition, not a suggestion

Shipped 2026-09-14, alongside 15c.

### A VIN search collects every per-VIN source

`collectVin` used to run two sources — API Auctions and NHTSA — leaving CarFax and
AutoHelperBot as buttons somebody had to remember to press. A search now orchestrates all four,
so each gets a `gathering_jobs` row with retries, a dead-letter path and a place in the VIN's
canonical status. Copart, IAAI and myauto are deliberately absent: those arrive by bulk import or
a scheduled scrape, not by asking about one VIN.

Two of the four are not simple API calls, and both needed handling:

- **CarFax** polls for up to ~200 seconds and bills per report, so it runs with `retries: 0` —
  retrying a timeout buys the same report twice. It also **records failed attempts** now (status
  `NotFound` / `Timeout` / `CapReached` / `Error` plus a `message`), because "CarFax has nothing
  for this VIN" and "nobody ever asked" are different facts and the gate below has to tell them
  apart. Every reader that wants an actual report filters on `status = 'Success'` — three call
  sites were changed to do so, or a failed attempt would have masked a report we hold.
- **AutoHelperBot** is scraped by the off-cluster worker fleet, so the task enqueues and then
  **waits** for the worker job to finish (bounded, `AHB_WAIT_MS`). Without the wait the source
  would be marked succeeded the instant the job was *queued*, and a VIN whose worker never ran
  would look fully collected. "No worker online" now surfaces as a failed source and a `partial`
  VIN status.

> **Cost.** A brand-new VIN now costs about **$1.01** to collect (CarFax ~$1.00 + API Auctions
> $0.01) instead of a cent. Against the default $100 monthly cap that is roughly 99 new VINs a
> month, after which `assertWithinCap` starts refusing CarFax and the source is recorded as
> `CapReached`. Already-collected sources are skipped, so re-searching a VIN is free.

### An assessment requires all four

`AiReadinessService` gates `POST /api/ai/assess`, and `GET /api/ai/readiness/:vin` gives the UI
the same answer so the trigger can be disabled with a reason rather than failing on click.

The rule is **"was the source asked"**, not "did it return data":

| State | Meaning | Blocks? |
| --- | --- | --- |
| `collected` | asked, and we hold data | no |
| `attempted` | asked, and the answer was nothing | no |
| `missing` | never asked | **yes** |

That distinction is the whole design. CarFax genuinely has no report for plenty of VINs and
AutoHelperBot fails whenever no worker is on the office VPN; both are answers the report can
state honestly in `data_gaps`, and neither should block a decision forever. Requiring *data*
rather than an *attempt* would have made those VINs permanently unassessable.

Why gate at all: an assessment is bought once per VIN and never re-run (§15b). Spending it on a
VIN somebody only half looked up permanently records a decision made on data we could trivially
have had — and the model has no way to know what it was not shown.

The vehicle drawer renders the four sources as a checklist with each source's actual outcome, so
a blocked assessment says exactly what is missing instead of just being greyed out.

---

## 16. Open questions

1. **Is `NORMAL WEAR` / `Normal Wear & Tear` a rejection or the doll trigger?** It is ~half the
   inventory and the Phase 2 definition describes exactly this pattern. My reading: **not a
   rejection — route to Phase 2.** The M0 backtest should settle it with outcome data.
2. **`MINOR DENT/SCRATCHES`** (371 rows) — reject or eligible?
3. **Unlisted codes** — `BIOHAZARD/CHEMICAL`, `ALL OVER`, `UNDERCARRIAGE`, `TOP/ROOF`,
   `Unknown`. Default-allow seems wrong for at least the first two.
4. **`MECHANICAL` cannot be split** into engine vs transmission from structured data. Reject
   all, or inspect CarFax/photos?
5. **Is 150,000 miles the odometer *reading* or title-verified mileage?** Rollback is common.
6. **Does the Toyota exemption cover Lexus and Scion?**
7. **What form is the historical data in** (CSV, spreadsheets, another database), and which of
   the four datasets in §14 does it include?

Once the ruleset is config with dry-run, questions 1–6 stop being blocking: toggle and measure
the impact across all vehicles before committing.

---

## 17. Risks

| Risk | Mitigation |
| --- | --- |
| Model invents a repair price | Model never emits currency; pricing is a database join |
| Vision confidently misreads a photo | Confidence scores, human review, explicit insufficient-coverage output |
| Cost runs away on a bulk sweep | Staged lazy fetching; existing spend cap extended to Claude; Batch API; per-vehicle ceiling |
| Paying for CarFax on cars rejected for free | Stage 0 terminates most runs at $0.00 |
| A bad rule edit rejects the whole inventory | Dry-run impact report; immutable versioned rulesets; one-click revert |
| The ruleset schema grows into a DSL | Closed predicate vocabulary; new logic means new tested code |
| A source silently unavailable degrades decisions | Explicit `on_unavailable`; gaps recorded in data coverage |
| A prompt change silently degrades quality | Versioned prompts; golden set replayed on every change |
| Decision cannot be justified later | Immutable assessments recording every version; rules replayable |
| Doll detection cannot be measured | M0 backtest against real outcomes before building Phase 2 |
| Georgian output quality | Team review of `reasoning_ka` samples before rollout |

# VIN Central — AI phase strategy

Draft for review. Three capabilities, built in order, each usable on its own:

| Phase | Question it answers | Nature of the problem |
| --- | --- | --- |
| **1. Guarantee eligibility** | Can we offer a guarantee on this car? | Mostly deterministic rules |
| **2. Doll (კუკლა) detection** | Does this car *look* clean but smell wrong? | Pattern matching + judgment + vision |
| **3. Damage → parts → repair** | What is broken, and what will it cost to fix? | Vision, genuinely AI |

---

## 0. The principle that shapes everything

**Use rules where rules work. Use AI where judgment is genuinely required. Never let the
model invent a number.**

A guarantee is a financial liability. A rules engine that rejects `WATER/FLOOD` is correct
100% of the time, costs nothing, runs in a millisecond, and can be explained to a customer.
An LLM asked the same question is slower, costs money, and is right *almost* always — which
is worse, not better, because the failure mode is silent.

So the LLM's job is narrow and deliberate:

- **Normalise** messy vocabulary into a canonical taxonomy (Phase 1)
- **Weigh** ambiguous evidence and explain the reasoning (Phase 2)
- **See** what structured data cannot express (Phases 2 and 3)

Everything else — thresholds, code matching, history counting, pricing — stays in SQL and
TypeScript, where it is testable and auditable.

---

## 1. Data reality check

Before designing anything, here is what is actually in the database today.

**Copart damage codes** (top values, live counts):

```
FRONT END 1068 · MINOR DENT/SCRATCHES 371 · REAR END 324 · SIDE 300
NORMAL WEAR 238 · MECHANICAL 172 · ALL OVER 45 · WATER/FLOOD 44
TOP/ROOF 43 · UNDERCARRIAGE 35 · VANDALISM 23 · BURN 21 · ROLLOVER 20
BIOHAZARD/CHEMICAL 10
```

**IAAI primary damage** — a *different* vocabulary:

```
Normal Wear & Tear 2082 · Front End 707 · Rear 206 · Right Side 148
Left Side 147 · Left Front 118 · Right Front 115 · Front & Rear 93
Left Rear 53 · Unknown 47 · Left & Right Side 41 · Rollover 35
```

Four findings that change the design:

1. **The two sources do not share a vocabulary.** Copart says `WATER/FLOOD`; IAAI has no
   equivalent in its top values. IAAI encodes *position* (`Left Front`), Copart encodes
   *nature* (`MECHANICAL`). Any rule written against raw strings will silently miss one
   source. A canonical taxonomy is not optional.

2. **`Normal Wear` cannot be a hard reject.** It is the single largest IAAI category —
   2,082 rows, roughly half the inventory. Rejecting it outright would reject most of the
   business. See the open question in §9.

3. **The rules are finer-grained than the data.** The Georgian list separates *engine
   damage* from *transmission damage*; Copart collapses both into `MECHANICAL` (172 rows).
   The structured field cannot tell them apart — that distinction has to come from the
   CarFax narrative or the photos.

4. **Codes exist that the rules do not mention**: `BIOHAZARD/CHEMICAL`, `ALL OVER`,
   `UNDERCARRIAGE`, `TOP/ROOF`, `Unknown`. Under a naive allow-list these fall through to
   *eligible*. `BIOHAZARD/CHEMICAL` almost certainly should not.

Other assets already in place: `carfax_reports` (PDFs on disk/Drive), `apiauctions_records`
(sale history with dates and photo URLs), `autohelperbot_records` (photos), `copart_lots` /
`iaai_lots` with `saleDate` / `auctionDate` — which is exactly what repeat-auction detection
needs.

---

## 2. Phase 1 — Guarantee eligibility

### Design

A three-step pipeline, only one of which uses AI.

```
raw damage strings          canonical codes            decision
(per source)         →      (one taxonomy)      →      (rules engine)
  "WATER/FLOOD"             FLOOD                      REJECT: flood
  "Normal Wear & Tear"      NO_VISIBLE_DAMAGE          → Phase 2
  "Left Front"              IMPACT_FRONT               ELIGIBLE
```

**Step 1 — Canonical damage taxonomy.** A hand-written table mapping every known Copart and
IAAI string to a canonical code. The ~26 values above cover the overwhelming majority of
rows and are written once, by hand, reviewed by the team. This is a data file, not AI.

**Step 2 — LLM normalisation, for unknowns only.** When a string arrives that is not in the
table, one Claude call maps it to a canonical code (or flags it for human review), and the
result is **written back into the table permanently**. Cost tends to zero over time: the
long tail is finite, and each string is paid for once, ever. This is the only AI in Phase 1.

**Step 3 — Rules engine.** Pure TypeScript, fully unit-testable:

```
REJECT if canonical damage ∈ {VANDALISM, FLOOD, BURN, ENGINE_DAMAGE,
                              TRANSMISSION_DAMAGE, STRIPPED, ROLLOVER,
                              MECHANICAL_SEVERE, BIOHAZARD}
REJECT if odometer_miles ≥ 150,000        (Toyota: ≥ 200,000)
ROUTE TO PHASE 2 if canonical damage ∈ {NO_VISIBLE_DAMAGE, MINOR_COSMETIC}
ELIGIBLE otherwise
```

Every rejection returns a **reason code**, not just a boolean — the UI shows *why*, in
Georgian, and the reason is stored for audit.

### Why not just ask the model?

Because with 4,000+ vehicles the rules engine costs nothing and never drifts, and because
"why was this rejected?" must have a stable answer six months later when someone disputes a
guarantee.

---

## 3. Phase 2 — Doll (კუკლა) detection

The five criteria from the business, and how each is actually computed:

| # | Criterion | How | AI? |
| --- | --- | --- | --- |
| 1 | Many damage events in history | Count events in CarFax + API Auctions | No — SQL |
| 2 | Sold to insurer, then dealer bought from insurer | Ownership-chain pattern in CarFax | Partly — needs PDF extraction |
| 3 | Sold at auction in other years too | `copart_lots`/`iaai_lots`/`apiauctions` dates, grouped by year | **No — pure SQL, already have the data** |
| 4 | Dealer selling, no damage noted, at an insurance auction | Combination of seller type + damage code + auction type | No — rules |
| 5 | History clean, but visually restored: panel gaps, bad paint | Photo analysis | **Yes — vision** |

So four of five are deterministic **signals**, and one needs vision. The design follows:

**Stage A — Signal extraction (no AI).** Compute a feature vector per VIN: damage-event
count, distinct auction years, insurer-in-ownership-chain flag, dealer-at-salvage-auction
flag, title-brand flags, odometer-rollback flag.

**Stage B — CarFax extraction (AI, cheap).** The PDFs are prose. Convert with **MarkItDown**
(PDF → markdown, no vision tokens), then one Claude call with a **structured output schema**
returning typed events: `{date, type, owner_type, damage_severity, odometer}`. This feeds
Stage A signals 1 and 2, and is cached per VIN forever — the report does not change.

**Stage C — Visual restoration check (AI, vision).** Photos of a car whose history is clean
but whose signals are borderline. The model looks for: inconsistent panel gaps, paint
texture/colour mismatch between adjacent panels, overspray on trim or seals, replaced-part
markers, mismatched fasteners. Output is structured evidence with per-finding confidence —
**never a bare verdict**.

**Stage D — Judgment.** Claude receives the signal vector plus the visual evidence and
returns a doll assessment: `{is_doll: bool, confidence: 0-1, reasons: [...], reasoning_ka: string}`.

Stage D is where an LLM genuinely earns its place: the criteria are a human heuristic, not a
formula, and the output must be explainable to a Georgian-speaking team.

**Important:** the score is **advisory**. It flags for human review; it does not auto-reject.
Phase 1 rejects; Phase 2 warns.

---

## 4. Phase 3 — Damage → parts → repair estimate

The highest value and the highest risk.

```
photos → [vision] → damage findings → [lookup] → parts list → [pricing] → estimate
                     structured JSON              taxonomy IDs           your rates
```

**Step 1 — Vision assessment.** For each photo set, a structured output:

```jsonc
{
  "views_covered": ["front", "left", "rear"],      // detect missing angles
  "findings": [{
    "part": "FRONT_BUMPER_COVER",                  // from a fixed enum
    "damage": "CRACKED",                           // from a fixed enum
    "severity": "moderate",
    "confidence": 0.82,
    "evidence": "visible crack running from the left fog lamp to the wheel arch"
  }],
  "hidden_damage_risk": "high",
  "hidden_damage_note": "front impact with airbag deployment suggests structural inspection"
}
```

The part and damage vocabularies are **fixed enums**, not free text — otherwise the output is
unusable downstream and the same part gets three different names across three calls.

**Step 2 — Parts derivation (no AI).** A rules table maps `(part, damage, severity)` →
required operation (`repair` / `replace` / `blend`) and any implied parts. A cracked bumper
cover implies clips and possibly the absorber; a deployed airbag implies the module, clock
spring and often the seatbelt pretensioners. **This knowledge belongs in a table your team
owns, not in the model's head** — it is where domain expertise lives and where the model
would confabulate.

**Step 3 — Pricing (absolutely no AI).** Parts prices and labour hours come from your own
database. **The model must never produce a currency figure.** It identifies what is damaged;
your pricing table produces the number. This is the single most important boundary in the
whole strategy — a hallucinated price becomes a real financial commitment.

**Output**: itemised estimate with parts, operations, labour hours, subtotal, and an explicit
confidence band plus a note on what the photos could not show.

---

## 4b. The decision report

Every evaluation produces a report, whatever the outcome — `REJECTED`, `ELIGIBLE`, or
`ELIGIBLE — DOLL RISK`. This is the artefact the team reads, the customer may see, and the
one that has to hold up months later if a guarantee is disputed.

### The rule that makes it trustworthy

**Facts come from the database. Only the narrative comes from the model.**

Every number, code, date and count in the report is rendered from stored structured data.
The model writes one thing: the Georgian prose that explains the decision in human terms.
It is never asked to restate a mileage figure or a damage code, because a model that
restates facts eventually restates one wrong — and a report that says 140,000 miles when the
record says 160,000 destroys trust in the whole system.

### Structure

```
┌─ VERDICT ──────────────────────────────────────────────┐
│  არ გაიცემა გარანტია  ·  REJECTED                      │
│  reason: FLOOD_DAMAGE                    confidence: — │   ← rules: no confidence needed
└────────────────────────────────────────────────────────┘

1  Vehicle          VIN, year/make/model, odometer, canonical damage, sources held
2  Decision path    every rule evaluated, which fired, which did not      (deterministic)
3  Evidence         signal-by-signal table with values and provenance     (deterministic)
4  Doll signals     the five criteria, each pass/fail with its data       (only if reached)
5  Visual findings  per-photo findings, confidence, thumbnails            (only if vision ran)
6  Data coverage    what we had, what was missing, what that limits       ← builds trust
7  Reasoning (ქართულად)   narrative explanation                            ← the only LLM prose
8  Audit            model ID, prompt version, taxonomy version, cost, timestamp, overrides
```

Section 6 matters more than it looks. "No CarFax report available; assessment based on
auction data only" is the difference between a defensible conclusion and a confident guess.
The report should always state what it could not see.

### Shape by outcome

- **REJECTED** — short and absolute. Which rule fired, on what value, from which source.
  No confidence score: a rules verdict is not probabilistic. One line of Georgian prose.
- **ELIGIBLE** — the evidence that cleared it, plus explicit "no doll signals found", so a
  clean pass is visibly a *checked* pass rather than an absence of checking.
- **ELIGIBLE — DOLL RISK** — the long one. Every triggered signal with its underlying data,
  visual findings with the photos that support them, a confidence band, and a clear
  recommended action for the human reviewer. This report exists to help a person decide, not
  to decide for them.

### Storage and rendering

Stored as **structured JSON** in `ai_assessments`, rendered on demand to HTML in the app and
to PDF for records. Never store the rendered output as the source of truth — that way a
template improvement re-renders the entire back catalogue with no API calls, and a rules
change can be replayed to show what v3 said versus v4.

Existing pieces this reuses: the `StorageService` abstraction already handles PDFs (Drive or
local), and the VehicleDrawer is the natural place to surface the report in the UI.

---

## 4c. Integration: MCP or direct API?

**Direct SDK integration for the decision pipeline. MCP is the wrong tool for this job —
though there is one place it would genuinely fit, later.**

### Why direct

MCP exists so an LLM *client* can discover and call tools it did not know about at build
time. It is built for open-ended, agentic, interactive work.

Your pipeline is the opposite of that. The steps are fixed and known in advance:

```
fetch data → normalise damage → run rules → (maybe) extract CarFax
           → (maybe) vision → judge → render report
```

Nothing is discovered at runtime. There is no exploration. Each step is a single API call
with a known input and a schema-constrained output. Wrapping that in a protocol layer means
running an MCP server, maintaining a transport, and paying tokens for the model to
*discover* tools you already know it needs — to reach the same call you could have made
directly.

It also costs you the two properties that matter most here: **determinism** (you control
exactly which call happens when, not the model) and **auditability** (a fixed pipeline
produces a fixed, replayable trace).

So: the official Anthropic SDK, one call per step, structured outputs, in `src/ai/`.

### Where tool use *does* fit

Distinct from MCP, and worth using in one place: if the Phase 2 judgment step should be able
to pull extra evidence conditionally — "history looks ambiguous, fetch the CarFax detail" —
that is **Claude API tool use**, with tools you define in your own code. The SDK's tool
runner drives the loop. Still direct integration, no MCP, no server.

I would not start there. Build the fixed pipeline first; add conditional tool use only if
you find the judgment step genuinely needs evidence it was not handed.

### Where MCP *would* earn its place

A different product, and a good one later: an **internal analyst assistant**. Expose the VIN
platform as MCP tools — `search_vehicles`, `get_assessment`, `explain_decision`,
`list_dolls` — and the team can ask questions in Claude Desktop or Claude Code:

> "Which cars did we flag as dolls last month, and how many did we end up buying anyway?"

That is genuinely open-ended, genuinely interactive, and genuinely benefits from tool
discovery. It is also completely separate from the decision pipeline and should not be
confused with it: **the pipeline decides; MCP would let humans interrogate the decisions.**

Sensible sequencing: pipeline first (M1–M7), MCP server only once there are assessments
worth querying.

---

## 5. Architecture — reuse what exists

Nothing here needs a new service.

```
                    ┌──────────────────────────────┐
   photos, CarFax → │  vinworker (Python)          │
                    │  • MarkItDown: PDF → markdown│
                    │  • image fetch + downscale   │
                    └──────────────┬───────────────┘
                       existing worker-api (HTTP)
                                   │
                    ┌──────────────▼───────────────┐
                    │  backend (NestJS)            │
                    │  src/ai/                     │
                    │   ├ taxonomy/  canonical map │
                    │   ├ rules/     Phase 1 + 2A  │
                    │   ├ claude/    SDK client    │
                    │   ├ prompts/   versioned     │
                    │   └ pricing/   Phase 3 rates │
                    └──────────────┬───────────────┘
                                   │
                    ai_assessments (new table, versioned, auditable)
```

**Why this split:** MarkItDown is a Python library and image downscaling is cheap in Python —
both belong in the worker, which already has a job queue, a retry policy and an ingest path.
The decision logic belongs in the backend, which already has the data, the provenance layer,
the spend cap and the audit trail.

**Three existing systems to plug into, not rebuild:**

- **Job queue** — AI evaluation becomes a new source in `scrape_jobs`, or a sibling queue.
  Vision calls take seconds to minutes; they must not block a request.
- **Spend cap** — `spend_events` and `assertWithinCap()` already gate paid calls before they
  happen. Claude usage must be metered the same way, per model, with real token costs.
  Without this, a runaway loop over 4,000 vehicles is an unbounded bill.
- **Provenance** — assessments are opinions, not facts, so they get their **own table**
  rather than polluting `vehicle_attributes`. Each row records: VIN, phase, model ID, prompt
  version, taxonomy version, inputs hash, raw output, decision, confidence, cost, timestamp,
  and any human override.

That last point matters: when the rules change, you must be able to say *"this car was
rejected under ruleset v3, and here is exactly what v3 said"* — and to replay the whole
back catalogue under v4 without re-calling the API.

---

## 6. Models and cost

Default to **Claude Opus 5** (`claude-opus-5`) for every AI step. It is the most capable
model available and these are decisions with money attached. Current rates: **$5 / 1M input,
$25 / 1M output**.

Recommended request shape:

- `thinking: {type: "adaptive"}` for Phase 2 judgment and Phase 3 vision — these are
  genuinely multi-step reasoning tasks
- `output_config: {format: {...}}` — structured outputs on **every** call. No free-text
  parsing anywhere in this system.
- `output_config: {effort: "high"}` default; `"max"` for Phase 3 estimates, where being
  wrong costs real money
- Streaming for Phase 3 (long outputs, avoids HTTP timeouts)

**Cost levers — your decision, not baked in:**

| Lever | Saving | Trade-off |
| --- | --- | --- |
| Batch API for back-catalogue scoring | **50%** | Asynchronous, not for live lookups |
| Prompt caching (taxonomy + system prompt as stable prefix) | large on repeat calls | None — do this regardless |
| Downscale images to ~1024px before sending | 60–80% of vision tokens | Slight loss of fine detail |
| Haiku 4.5 for damage-string normalisation only | $1/$5 vs $5/$25 | A trivial mapping task; low risk |

Prompt caching and image downscaling are free wins. **Batch** is ideal for the initial sweep
of existing vehicles. Dropping to a smaller model anywhere else is a judgment call I would
not make on your behalf.

**Token efficiency — MarkItDown.** A CarFax PDF sent as a document costs far more than the
same content as markdown, and vision tokens are the most expensive thing in this system.
MarkItDown converts in the worker; only text reaches the API. Same principle for photos:
fetch, downscale, and send only the views that add information.

---

## 7. Evaluation — the part that is usually skipped

**Nothing ships without a labelled golden set.** You have history: cars you guaranteed, and
how they turned out. That is the training signal.

- **Phase 1**: target 100% agreement with the rules on a held-out set. Any disagreement is a
  taxonomy bug, and it is fixable.
- **Phase 2**: build a set of ~200 VINs the team has manually classified doll / not-doll.
  Track precision and recall separately — a missed doll costs a payout, a false doll costs a
  lost deal, and the business decides which hurts more. That decision sets the threshold.
- **Phase 3**: compare estimates against **actual repair invoices**. This is the only
  honest measure. Report median absolute error in GEL, not a vibe.

Re-run the golden set on every prompt change, every taxonomy change, and every model change.
Store the results. A prompt edit that improves one case and breaks four is otherwise
invisible.

---

## 8. Rollout

| Milestone | Deliverable | Depends on |
| --- | --- | --- |
| **M1** | Canonical damage taxonomy + rules engine + reason codes. No AI at all. | Team review of the taxonomy |
| **M2** | LLM normalisation for unknown strings; spend metering; `ai_assessments` table | M1, Claude key in Vault |
| **M3** | MarkItDown CarFax extraction → structured history events | M2, worker job type |
| **M4** | Doll signals (SQL) + doll judgment, advisory only, shown in the UI | M3, golden set |
| **M5** | Vision: restoration check feeding Phase 2 | M4, image pipeline |
| **M6** | Phase 3 damage assessment → parts list | M5, parts taxonomy |
| **M7** | Pricing table → full repair estimate | M6, your labour rates and parts prices |
| **M8** | *(optional)* MCP server for ad-hoc team queries over assessments | M4+, assessments worth querying |

The decision report (§4b) is not a milestone of its own — it is built incrementally with
each phase. At M1 it already renders a real report: verdict, rule path, evidence, coverage.
Each later phase adds a section. Build it from the start, because a rules engine whose
output nobody can read will not get adopted.

**M1 alone delivers most of the business value of Phase 1** and involves no AI, no API key
and no cost. I would ship it first and let it run in shadow mode against real decisions
before any model is involved.

---

## 9. Open questions — needed before M1

1. **Is `NORMAL WEAR` / `Normal Wear & Tear` a rejection or a doll signal?** It reads as a
   rejection in the Georgian list, but it is 2,082 of your IAAI rows and the Phase 2
   definition describes exactly this pattern ("dealer selling, no damage noted, at an
   insurance auction"). My reading: **not a hard reject — route to Phase 2.** Please confirm,
   because it inverts the outcome for roughly half the inventory.

2. **Same question for `MINOR DENT/SCRATCHES`** (371 rows) — reject, or eligible?

3. **What should happen to codes not in the list** — `BIOHAZARD/CHEMICAL`, `ALL OVER`,
   `UNDERCARRIAGE`, `TOP/ROOF`, `Unknown`? Default-allow seems wrong for at least the first
   two.

4. **`MECHANICAL` cannot be split** into engine vs transmission from the structured data.
   Reject all `MECHANICAL`, or inspect CarFax/photos to decide?

5. **Is the 150,000-mile threshold on odometer *reading* or on title-verified mileage?**
   Rollback is common; the two differ.

6. **Which makes get the Toyota exemption** — Toyota only, or Lexus and Scion too?

7. **Do you have historical labelled outcomes** — guarantees given, and which ones cost you
   money? Without them Phase 2 cannot be measured, only guessed at.

---

## 10. Risks

| Risk | Mitigation |
| --- | --- |
| Model invents a repair price | Model never emits currency; pricing is a database join |
| Vision confidently misreads a photo | Confidence scores + human review + explicit "insufficient photo coverage" output |
| Cost runs away on a bulk sweep | Existing spend cap, extended to Claude; Batch API; hard per-run ceiling |
| A prompt change silently degrades quality | Versioned prompts + golden set re-run on every change |
| Decision cannot be justified later | Every assessment stores inputs, versions and output; rules are replayable |
| Georgian-language output quality | Team review of `reasoning_ka` samples before rollout |

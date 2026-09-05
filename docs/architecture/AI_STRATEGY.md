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

## 4d. Human in the loop

The system proposes; a person disposes. Every assessment is reviewable, and review is a
first-class part of the data model — not a comment box bolted on afterwards.

### Assessment lifecycle

```
  queued → assessed ─┬─→ auto_final          rules-only rejects; nothing to judge
                     │
                     └─→ awaiting_review ──→ reviewed ──→ final
                                              ├ confirmed
                                              ├ overridden  (+ reason, required)
                                              └ needs_data  (→ re-queue with more evidence)
```

**What lands in the review queue** — not everything, or reviewers stop reading:

| Route | Why |
| --- | --- |
| `ELIGIBLE — DOLL RISK` | Always. This is precisely the judgment call a human should make. |
| Confidence below threshold | The model said so itself. |
| Vision ran but photo coverage was poor | Conclusion rests on incomplete evidence. |
| Damage code unmapped by the taxonomy | A person decides, and the mapping is learned. |
| Rules and model disagree | The interesting cases live here. |

A clean `REJECTED` on `FLOOD` needs no review. A clean `ELIGIBLE` with no doll signals needs
no review. Spend human attention where it changes outcomes.

### What a reviewer can say

Three distinct kinds of feedback, because they teach different things:

1. **Verdict correction** — "this should have been rejected". Trains the rules and the
   judgment prompt.
2. **Signal correction** — "that isn't overspray, it's a reflection", "this auction record
   is a duplicate, not a second sale". Trains the vision prompt and the signal extraction
   independently of the verdict. Without this, a right answer for the wrong reason looks
   identical to a right answer.
3. **Outcome feedback** — recorded much later: *we guaranteed this car and it cost us
   1,800 GEL*, or *it was fine*. This is the only ground truth in the system and by far the
   most valuable label. It arrives weeks after the decision, so it must be capturable
   independently, against the VIN, long after the assessment closed.

Overrides require a reason — free text plus a category. An override with no reason is a lost
training example.

### Roles

Reuse the existing three: **expert** reviews and confirms; **admin** overrides; **superadmin**
edits rules and taxonomy. An override is a business decision with money attached and should
carry a name — every review row stores the user, the timestamp and the prior value.

### Closing the loop

Feedback does **not** silently change model behaviour. It flows through a deliberate cycle:

```
overrides + outcomes  →  golden set  →  prompt / rule / taxonomy change
                                     →  replay whole golden set
                                     →  compare metrics vs previous version
                                     →  ship as a new version, or don't
```

This is the difference between a system that improves and one that drifts. A prompt tweak
that fixes today's complaint and quietly breaks four older cases is invisible without the
replay step.

---

## 4e. Context and memory — three different things

Short answer: **yes to context, no to conversational memory, and learning happens outside
the context window.** These get conflated constantly and the distinction matters here.

### 1. Per-decision context — bounded, and not a problem

Everything one evaluation needs: canonical damage, odometer, title codes, auction history,
extracted CarFax events, computed doll signals, and a handful of photos. That is a few
thousand tokens of structured data plus images — far inside Claude Opus 5's 1M window. There
is no context-pressure problem to engineer around.

The discipline is the opposite one: **send less, not more.** Do not paste raw CarFax PDFs or
twenty full-resolution photos "just in case". Send the extracted, normalised facts and the
views that carry information. It is cheaper, and accuracy improves when the signal is not
buried.

### 2. Conversational memory — deliberately not used

Each evaluation is a **fresh, independent request**. No chat history, no rolling session.

This is a deliberate constraint, because a guarantee decision must be:

- **Reproducible** — the same VIN with the same evidence gives the same verdict today and in
  six months. History-dependent state destroys that.
- **Replayable** — you must be able to re-run the back catalogue under new rules. Impossible
  if decision #400 depended on decisions #1–399.
- **Fair** — two identical cars must get identical answers, regardless of what was evaluated
  before them.

So: no compaction, no memory tool, no long-lived session. Those features exist for
long-horizon agentic work, which this is not.

### 3. Institutional learning — the thing you actually want

Feedback should make the system better. It does that through **four mechanisms, none of
which is the context window**:

| Mechanism | What it is | Auditable? |
| --- | --- | --- |
| **Taxonomy growth** | Unknown damage strings, once mapped, are permanent | Yes — a data table |
| **Rule refinement** | Thresholds and reason codes updated from overrides | Yes — versioned code |
| **Prompt iteration** | Judgment/vision prompts revised against the golden set | Yes — versioned prompts |
| **Retrieved examples** | A few similar past decisions *with human verdicts* included in the judgment prompt as few-shot grounding | Yes — if retrieval is deterministic |

That last one is the closest thing to "the system remembering", and it is worth doing — but
only under one condition: **retrieval must be deterministic.** Same VIN, same evidence, same
examples selected. Select by a fixed rule (nearest neighbours on the signal vector, tie-broken
by VIN) and record which example IDs were used in the assessment row. Then the decision is
still perfectly replayable, and you get the benefit of the team's accumulated judgment.

What to avoid: letting the model accumulate free-form notes about past cars. It feels like
learning, it is unauditable, it drifts, and when a decision is challenged there is no way to
say why the system believed what it believed.

---

## 4f. Dynamic rules — config, not code

Rules change. Thresholds move, new damage codes appear, a make gets an exemption. Every one
of those should be a dashboard edit, not a rebuild and a deploy.

The whole decision policy therefore lives in a **versioned JSON ruleset**, authored in the
admin UI and executed by a small interpreter. But the design has to resist one specific
failure, so start there.

### The trap: don't build a programming language

Config-driven rules almost always decay the same way. You start with thresholds. Then you
need "A **and** B". Then "A and (B **or** C)". Then nesting, then negation, then arithmetic
— and eighteen months later you have an undocumented programming language with no type
checker, no tests, no debugger and no one who fully understands it.

Avoid it by **bounding expressiveness on purpose**:

- **A closed vocabulary of predicates.** Each one is implemented and unit-tested in
  TypeScript. The JSON can only combine predicates that exist — it cannot invent logic.
- **A flat, ordered list of rules. First match wins.** No nesting, no boolean algebra. Need
  an OR? Write two rules. This keeps every decision explainable as "rule #4 fired", which is
  exactly what the report needs to say.
- **One `except` clause per rule**, which covers the Toyota case without opening the door to
  arbitrary nesting.

If a policy genuinely cannot be expressed this way, that is a signal it needs a new
predicate written in code and tested — not a more powerful config language.

### Shape

```jsonc
{
  "version": 4,
  "status": "active",              // draft → active → archived, never edited in place
  "activated_at": "2026-09-03T10:00:00Z",
  "activated_by": "anri.dartsmelia@caucasusauto.com",

  "phase1": {
    "reject": [
      { "id": "flood",   "when": { "damage_in": ["FLOOD"] },
        "reason_code": "FLOOD_DAMAGE",  "message_ka": "ჩაძირული" },

      { "id": "burn",    "when": { "damage_in": ["BURN", "BURN_ENGINE", "BURN_INTERIOR"] },
        "reason_code": "BURN_DAMAGE",   "message_ka": "დამწვარი" },

      { "id": "mileage", "when":   { "odometer_miles_gte": 150000 },
        "except": { "make_in": ["TOYOTA", "LEXUS"] },      // ← handled by the next rule
        "reason_code": "HIGH_MILEAGE",  "message_ka": "გარბენი 150,000+ მილი" },

      { "id": "mileage_toyota", "when": { "make_in": ["TOYOTA", "LEXUS"],
                                          "odometer_miles_gte": 200000 },
        "reason_code": "HIGH_MILEAGE",  "message_ka": "გარბენი 200,000+ მილი" }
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
    "vision_threshold": 25          // below this, don't spend vision tokens
  }
}
```

Every rule carries an `id`, a `reason_code` and a Georgian message — so the decision report
(§4b) writes itself from the ruleset rather than from hardcoded strings.

### Lifecycle — and the feature that makes this safe

```
draft ──validate──► dry-run ──review impact──► activate (v+1) ──► previous archived
```

**The dry-run is the point of the whole design.** Before any ruleset goes live, execute it
against the entire historical database and show what would change:

```
Ruleset v4 (draft) vs v3 (active) — 4,182 vehicles

  decisions changed:   312   (7.5%)
    eligible → rejected      284      ← mostly rule "mileage"
    rejected → eligible       11
    eligible → doll review     17

  sample of 20 changed VINs  [view]
  ⚠ rule "mileage" alone flips 284 vehicles — confirm this is intended
```

Someone typing `1500` instead of `150000` should discover it here, not in production. This
turns rule editing from something only an engineer dares do into something the business can
own.

**Rulesets are immutable once active.** Editing creates a new draft; activating creates a new
version. Every assessment stores the ruleset version that produced it, so "why was this
rejected in March?" always resolves — and the back catalogue can be replayed under v4 without
touching the API, because Phase 1 involves no model calls at all.

### Validation before dry-run

Schema validation is not enough on its own. Also check:

- every `damage_in` value exists in the **current taxonomy** (config referencing config)
- every `reason_code` has a Georgian message
- no rule is unreachable (shadowed by an earlier rule — easy to create with first-match-wins)
- weights and thresholds are in range; `vision_threshold ≤ review_threshold`

Report these as warnings in the dashboard before the dry-run runs.

### Where AI fits — drafting, never activating

The dashboard can accept a plain-language policy and have Claude draft the JSON:

> *"Reject flood, fire and vandalism. Reject over 150,000 miles, but allow Toyota and Lexus
> up to 200,000. Anything with no visible damage at a salvage auction goes to doll review."*

Claude emits a ruleset conforming to the schema (structured output, closed predicate
vocabulary), which then goes through **exactly the same gate as a hand-written one**:
validate → dry-run → human activates.

This is a good use of the model: it turns a paragraph into correct config, the schema stops
it inventing predicates, the dry-run proves the effect, and a person signs off. **The model
can never activate a ruleset** — it only ever produces a draft.

### Storage

A `rulesets` table — `id, version, status, config jsonb, created_by, activated_at, notes` —
rather than `app_settings`, because versions, status and authorship all need to be
first-class and queryable. `app_settings` keeps a pointer to the active version.

The taxonomy (§2) gets the same treatment: versioned, editable in the dashboard, referenced
by version from each assessment.

---

## 4g. Data sources — derived requirements, lazy fetching

A pipeline is a ruleset **plus** the evidence it needs. CarFax costs ~$1 a report and API
Auctions is billed per call (`UNIT_COST_CENTS = {apiauctions: 1, carfax: 100}` already), so
*which* data a run fetches is the single biggest cost lever in the system.

### Requirements are derived, not declared

The obvious design is a checklist in the dashboard: *"this pipeline uses CarFax ☑ API
Auctions ☑ photos ☐"*. Don't do that. Hand-declared requirements drift from the rules that
actually use them — someone adds a rule needing CarFax, forgets the checkbox, and the rule
silently never fires.

Instead **each predicate declares its own dependency, in code**:

| Predicate | Needs | Cost |
| --- | --- | --- |
| `damage_in`, `odometer_miles_gte`, `make_in` | `copart_lots` / `iaai_lots` | free — already stored |
| `distinct_auction_years_gte` | same tables, grouped by date | free |
| `damage_event_count_gte`, `insurer_in_ownership_chain` | CarFax | **$1.00** |
| `sale_history_count_gte`, `photo_count_gte` | API Auctions | $0.01 |
| `visual_restoration_score_gte` | photos + vision call | LLM tokens |

The pipeline then **computes the minimal fetch plan from the active ruleset**. Add a rule
using `insurer_in_ownership_chain`, and CarFax becomes required automatically. Remove it, and
the system stops paying for CarFax with no further action. The dashboard *displays* the
derived requirements — it does not ask you to maintain them.

### Fetch lazily, cheapest evidence first

Requirements say *what could be needed*; the pipeline decides *what is actually needed for
this car*. Evidence is fetched in cost order, and every stage can terminate the run:

```
Stage 0 — free        stored auction data
          → run Phase 1 rules
          → REJECTED (flood, mileage, …)?  STOP.  cost: $0.00     ← most cars end here
          → ELIGIBLE, no doll signals?     STOP.  cost: $0.00

Stage 1 — $0.01       API Auctions: sale history, photo inventory
          → doll score still below vision_threshold?  STOP.

Stage 2 — $1.00       CarFax: ownership chain, damage events
          → decisive either way?                     STOP.

Stage 3 — tokens      vision: restoration check on selected photos
          → judgment + report
```

A car rejected for `WATER/FLOOD` costs nothing to evaluate. Only genuinely ambiguous cars
reach the expensive stages. On your current 4,182 vehicles, the difference between fetching
CarFax for everything and fetching it only at Stage 2 is roughly **$4,000 versus a few
hundred dollars**.

Two cost guards on top: `vision_threshold` in the ruleset (§4f) already gates the most
expensive stage, and the existing `assertWithinCap()` runs before every paid call.

### What the dashboard actually configures

Not requirements — **policy** per source:

```jsonc
"sources": {
  "carfax": {
    "enabled": true,
    "max_age_days": 180,        // reuse a stored report newer than this; else re-fetch
    "on_unavailable": "degrade" // "degrade" = proceed, lower confidence, note it in the report
                                // "block"   = park as needs_data for a human
  },
  "apiauctions": { "enabled": true,  "max_age_days": 30, "on_unavailable": "degrade" },
  "photos":      { "enabled": true,  "max_images": 8, "downscale_px": 1024 },
  "autohelperbot": { "enabled": false, "note": "office VPN only — off for cluster runs" }
},
"budget": {
  "max_cost_per_vehicle_cents": 150,
  "stop_on_cap": true
}
```

`on_unavailable` is the important one. CarFax fails, AutoHelperBot needs the office VPN,
photos 404 — the pipeline must have a declared answer rather than crashing or, worse,
silently concluding from missing evidence. `degrade` proceeds and records the gap in the
report's **data coverage** section (§4b); `block` parks the assessment as `needs_data` in the
review queue (§4d).

That closes a loop: a missing source becomes a visible, actionable state rather than a quiet
downgrade in decision quality.

### Reuse, don't rebuild

Every piece of this already exists in some form: `UNIT_COST_CENTS` and `assertWithinCap()` for
metering, the gathering job queue for orchestration, `collection_runs` for the audit trail,
and per-source tables that already record when each record was fetched — which is exactly
what `max_age_days` needs.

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
| **M1** | Versioned taxonomy + ruleset schema + interpreter + reason codes. No AI at all. | Team review of the taxonomy |
| **M1b** | Rules dashboard: edit, validate, **dry-run impact**, activate | M1 |
| **M1c** | Source policy config + derived requirements + staged lazy fetching | M1b, spend metering |
| **M2** | LLM normalisation for unknown strings; spend metering; `ai_assessments` table | M1, Claude key in Vault |
| **M3** | MarkItDown CarFax extraction → structured history events | M2, worker job type |
| **M4** | Doll signals (SQL) + doll judgment, advisory only, shown in the UI | M3, golden set |
| **M4b** | Review queue + override capture + outcome feedback against a VIN | M4 |
| **M5** | Vision: restoration check feeding Phase 2 | M4, image pipeline |
| **M6** | Phase 3 damage assessment → parts list | M5, parts taxonomy |
| **M7** | Pricing table → full repair estimate | M6, your labour rates and parts prices |
| **M8** | *(optional)* MCP server for ad-hoc team queries over assessments | M4+, assessments worth querying |
| **M9** | *(optional)* Deterministic retrieved examples in the judgment prompt | enough reviewed assessments to retrieve from |
| **M10** | *(optional)* Plain-language → ruleset drafting in the dashboard | M1b, a schema that has settled |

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
| Paying for CarFax on cars rejected for free | Staged lazy fetching — Stage 0 terminates most runs at $0 |
| A source silently unavailable degrades decisions unnoticed | Explicit `on_unavailable` policy; gaps recorded in the report's data-coverage section |
| A prompt change silently degrades quality | Versioned prompts + golden set re-run on every change |
| Decision cannot be justified later | Every assessment stores inputs, versions and output; rules are replayable |
| A bad rule edit rejects the whole inventory | Dry-run impact report before activation; immutable versioned rulesets; one-click revert to the previous version |
| The ruleset schema grows into a DSL | Closed predicate vocabulary, flat first-match-wins list; new logic means new tested code, not richer config |
| Georgian-language output quality | Team review of `reasoning_ka` samples before rollout |

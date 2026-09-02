# Phase 2 — Automated Buying Pipeline: Scope & Roadmap

*Internal automation toolkit for [company]'s auction vehicle sourcing. Extends the Phase 1
platform (VIN data gathering + AI reporting for inspection experts) with automated
discovery, buy/no-buy decisioning, pricing, and risk management.*

## What this system does

Today, evaluating an auction car (e.g. on Copart) and deciding whether it's worth importing
is manual: someone finds a listing, researches the car, estimates repair and shipping cost,
guesses at resale value, and decides. Phase 2 automates most of that funnel, while keeping a
human expert as the final decision-maker on every purchase.

**In one sentence:** the system watches auctions for cars matching what the company actually
imports, automatically researches each one, tells an expert whether it's a good buy and at
what price, and remembers what actually happened after the car arrives — so it gets smarter
over time.

## The pipeline, in plain terms

1. **Watch auctions** — the system continuously scans Copart (and similar sites) for cars
   matching the company's criteria (specific makes/models/years/price ranges), so nobody has
   to manually browse listings.
2. **Cheap first pass** — before spending any money on paid data lookups, the system does a
   free, instant sanity check using just what's visible on the auction listing (price, damage
   type, mileage, location) and eliminates obvious non-matches. At the scale this company
   operates (thousands of listings a day), this step is what keeps costs under control.
3. **Deep research** — for cars that survive the first pass, the system pulls full vehicle
   history (title, accidents, ownership) and researches what similar cars are actually selling
   for in the destination market.
4. **Two independent opinions** — a strict rule-based check (hard limits the company already
   knows it cares about) and an AI assessment (which also looks at the auction photos to judge
   visible condition, and forecasts market price) are run on every car, side by side.
5. **Do they agree?** — if both say yes or both say no, that's a fast, confident
   recommendation. If they disagree, the car gets flagged for a human expert — the same
   inspection experts from Phase 1 — to make the final call.
6. **Price it out** — for anything worth pursuing, the system calculates: estimated repair
   cost, shipping cost to the destination region, a target profit margin, and a forecasted
   resale price — and produces a recommended maximum bid price.
7. **Risk buffer** — the system also estimates how confident it is in the whole assessment. If
   the data is thin or uncertain, it sets aside a bigger internal risk reserve for that
   purchase, in case the car turns out worse than expected after it arrives (during shipping
   or due to something that wasn't visible/knowable at auction time).
8. **A human places the actual bid** — the system never bids or spends money automatically. It
   hands the expert a clear recommendation with a max price; the expert executes the purchase.
9. **Track what actually happened** — once a purchased car arrives, its real condition gets
   recorded and compared against what was predicted. Over time, this history shows where the
   system's predictions were right or wrong, which is what lets the rules and the AI's
   confidence get tuned to be more accurate.

## Why this design

- **Cost discipline at scale.** Thousands of auction listings a day means most of them can't
  justify a paid VIN-history lookup or an AI photo analysis. The pipeline spends money only as
  confidence in a candidate increases — cheap filters first, expensive research later.
- **Two opinions, not one.** A rules engine alone misses nuance (market conditions, subtle
  photo damage); an AI alone can be inconsistent or overconfident. Running both and having them
  check each other means disagreements — the genuinely uncertain cases — are exactly what gets
  routed to a human, instead of a human reviewing everything or nothing.
- **Human authority preserved.** No car is bought without a person approving it. The system's
  job is to do the research and math instantly at a scale no team could do manually, not to
  replace the buying decision itself.
- **The feedback loop is the long-term value.** The first version of this system will make
  decisions using known rules and general judgment. Every purchase outcome recorded after that
  makes the next version's predictions better — this is a system designed to improve itself
  using the company's own results, not just launch once and stay static.
- **Reuses what Phase 1 already built.** Same VIN data-gathering pipeline (scraped + API data),
  same shared data store, same expert dashboard and roles — Phase 2 adds new stages on top
  rather than duplicating infrastructure.

## Roadmap

**Stage A — Discovery & Cost-Controlled Intake**
- Auction discovery service watching Copart (via registered buyer API access) for cars
  matching company-defined criteria
- Cheap pre-filter rules on listing-only data, before any paid lookups happen
- Existing Group 1/Group 2 gathering pipeline (from Phase 1) triggered only for survivors

**Stage B — Decisioning**
- Full rules engine (configurable, admin-editable thresholds)
- AI decision layer: market/price forecasting + photo-based condition analysis
- Reconciliation logic — agreement is fast-tracked, disagreement goes to expert review

**Stage C — Pricing & Risk**
- Repair cost estimation (using the company's existing rate-card data)
- Shipping cost calculation (source auction country → destination region)
- Resale price forecasting (using scraped destination-market comps)
- Max bid price calculation
- Internal risk reserve calculation, scaled to data confidence

**Stage D — Human Review & Execution**
- Buying queue dashboard for experts — ranked candidates, full reasoning, recommended price
- Expert approves/rejects/adjusts; places the actual bid externally

**Stage E — Outcome Tracking & Feedback**
- Arrival inspection recording (predicted vs. actual condition)
- Reserve claim tracking (when a purchase needed its risk buffer)
- Historical accuracy reporting — the foundation for tuning rules and AI confidence over time

## Open items

- **Legacy system integration details** — the company's existing database/system holding
  historical purchase data and repair/shipping rate cards needs a connector once its exact
  technology is confirmed; designed as read-only/no-duplication from the start.
- **Exact discovery criteria** — specific makes/models/years/price bands the company targets
  (admin-configurable, not a code change).
- **Exact rule thresholds** — the concrete hard-stop and soft-flag rules to encode (e.g. max
  mileage, disqualifying title types, damage severity limits).

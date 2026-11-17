# The answer contract: one verdict, one snapshot, one date

Status: DRAFT for the user's review (P1.5). Decisions recorded: D4 (headline max-bid basis),
D13 (show "not validated", hide past-auction lots, show data dates). Consumers: P2.7 (the VIN
router), P2.8 (compute path), P3.1 (library change set), P3.4 (precompute), P3.6 to P3.8 (screens).

Schemas: `schemas/meta.schema.json`, `verdict.schema.json`, `max-bid.schema.json`,
`vin-answer.schema.json`, `freshness.schema.json`. Samples with the same names under `samples/`.

## 0. What this contract promises the reader

1. One page shows **one verdict**. Whichever route answers, the same car with the same `as_of` on the same snapshot set gives the same max bid.
2. **Every number says which snapshot it comes from and which day its data runs to.**
3. A bid whose age we do not know is **never** used to tell the reader to walk away.
4. A deal that rests on something we have not validated says **"not validated"** (the auction target today). The headline max bid does not rest on it.
5. The system never says "cannot value" because it is busy or warming up.

## 1. Which responses are covered

Every response whose route has `answer: "number"` in `route-policy.json`: all of `/m/vin/*`, the
number routes under `/m/lab/*`, and `/m/ops/outcomes`. Catalog routes (`/m/models*`, `/m/glossary`)
carry `ETag` and no snapshot facts. Status routes (`answer: "status"`) carry their own state.

## 2. Two carriers for the same facts

The Lab routes are mounted unchanged (no handler edited, so no fit is re-keyed), and the baseline
requires their bodies to match byte for byte. Their bodies therefore cannot gain a `meta` block
before P3.1. So the facts travel in two places, and both are defined once:

| Carrier | Where it is required |
| --- | --- |
| **Response headers**, added by a platform layer in front of the unchanged handler (Python middleware; the gateway for old upstreams) | **Every** number-bearing response, from day one, including the Lab routes |
| **`meta` in the body** (`schemas/meta.schema.json`) | Responses from **new code**: `/m/vin/*`, `/m/ops/*`, `/m/freshness`, precomputed readers, and every `/m/lab` number route after P3.1 (a parity delta, listed for approval) |

Headers:

| Header | Value |
| --- | --- |
| `X-Snapshot-Set-Id` | `models.snapshot_set.id` the numbers were computed on; `legacy` while the day-1 gateway points at the old services |
| `X-Snapshot` | the derived snapshot name, for example `2026-10-11T09-07Z` |
| `X-Data-As-Of` | last day of sales data behind the numbers, `YYYY-MM-DD` |
| `X-As-Of` | the date the price is for, `YYYY-MM-DD` |
| `X-Served-From` | `computed`, `cache`, `precomputed` or `legacy_upstream` |
| `X-Request-Id` | the request id (on every response, not only numbers) |

The kit's `Num` and number sheet read these headers, so every number on a screen can say "from
snapshot set 1, data to 2026-09-30" without each page wiring it.

`meta` fields (body form):

| Field | Meaning |
| --- | --- |
| `contract` | `answer/v1` |
| `currency` | `USD`. All money in the platform is US dollars, JSON numbers, whole dollars unless a field says otherwise |
| `snapshot_set_id` | integer; null only when `served_from` is `legacy_upstream` |
| `snapshot` | derived snapshot name |
| `as_of` | the pricing date (section 3) |
| `data_as_of` | last day of sales data (the old Oracle field `asof`) |
| `data_dates` | per source: `sales_through`, `central_as_of`, `copart_import`, `iaai_import`, `myauto_import` |
| `freshness` | `{status, age_days}` (section 5) |
| `computed_at`, `served_from`, `rid` | volatile; removed in parity comparisons |

Legacy fields kept for one release so the port is mechanical: `asof` equals `meta.data_as_of`;
`snapshot` equals `meta.snapshot`; `verdict.snapshot` equals both.

## 3. `as_of`

| Rule | Decision |
| --- | --- |
| Format | `YYYY-MM-DD`, a UTC calendar day |
| Accepted on | every route with `as_of` in `route-policy.json`. The library spells it `asof` on 8 routes and `as_of` on 2; the gateway and Python accept `as_of` everywhere and map it. The old spelling is accepted for one release. |
| Absent means | route-specific and written on the route: `today` (UTC) for `/m/vin/*` and `/m/lab/vinprice*`, the serving snapshot's own as-of date for the other Lab routes (they have always done that). Never "whatever is convenient". |
| Echoed | in `meta.as_of` and `X-As-Of`, always, so a reader can see which default applied |
| Not a date | `422 as_of_invalid` |
| Inside the data | `422 as_of_before_data`, `params.earliest` is the first allowed day. A date inside the data would train every model on fewer rows, a fit no cache holds (665 s measured cold); answering for a past date is the backtest's job. |
| Future | accepted; no upper bound exists in the library today. P3.1 may add one; it will be written here when it does. |
| Determinism | the same request on the same snapshot set and the same `as_of` gives the same body once the volatile fields (`meta.rid`, `computed_at`, `served_from`, the `timing_s` block) are removed. The baseline and every parity run pass `as_of` explicitly. |
| Cache | `as_of` is part of the cache key (jobs-202.md section 3) |

## 4. The verdict: one contract

Shape: `schemas/verdict.schema.json`. The legacy key names of the Oracle's `Verdict.to_dict()` are
kept; two blocks are new (`live_bid`, `validation`).

`call` is `bid`, `no-bid` or `unknown`; `headline_code` is a closed vocabulary and each call allows
only some of them:

| `call` | `headline_code` | Meaning | Needs |
| --- | --- | --- | --- |
| `bid` | `bid_up_to` | Bid up to `max_bid`; no bid in use | `max_bid` |
| `bid` | `bid_above_current` | Bid up to `max_bid`, `headroom` above the current bid | a **used** bid |
| `no-bid` | `stop_at_limit` | Bidding has reached our limit (headroom 0) | a **used** bid |
| `no-bid` | `walk_away` | Bidding is above our limit | a **used** bid |
| `no-bid` | `no_bid` | The car cannot make money at any price | resale, repair known |
| `unknown` | `need_repair` | We need the repair cost; never guessed | |
| `unknown` | `cannot_value` | A stable reason about the car (no unit, no sales, engine refuses and no champion) | `reason_codes` says why |
| `unknown` | `not_a_car` | Not a vehicle we forecast | |

`warming` is **not** a headline any more. A warming system answers 202 (jobs-202.md). The schema
rejects it.

Sentences: `headline`, `reasons[].text` and `risks[].text` are English with `text_lang: "en"`;
`lang` records what the reader asked for. The client composes the reader's language from
`headline_code` and `headline_vars`, `reason_codes[]` and `risks[]` (each with `code` and `vars`).
A code the client does not know falls back to the English text, marked English. Server-composed
Georgian sentences are removed in P3.1 (the ფსონი strings in `phrases.py`, `dealers/lots.py`,
`estimate.py`).

Codes in use (open lists; the client keeps one template per code):

| Kind | Codes |
| --- | --- |
| reasons | `resale`, `months_to_sell`, `segment_rising`, `before_repair`, `server` |
| risks | `damage_severe`, `damage`, `title_branded`, `high_mileage`, `segment_falling`, `rule_change`, `outside_coverage`, `thin_whole_few`, `thin_whole`, `thin_few`, `rough`, **new:** `bid_stale`, `bid_age_unknown`, `unvalidated_target`, `data_stale`, `lot_past` |

Consistency rules (the check script enforces them on the samples):

- `headroom == max_bid - current_bid`, and `headroom` is null whenever `current_bid` is null.
- `headline_vars` equals `(max_bid, current_bid, headroom)` for the four bid headlines.
- `verdict.max_bid` is the same number as `max_bid.data.max_bid` of the answer (one function), and `verdict.validation` equals `max_bid.data.validation`.
- Money is a whole number of dollars, rounded half away from zero by the producer, never a string.

## 5. Freshness and data dates (D13)

Each number carries its dates (section 2). The freshness report (`GET /api/m/freshness`) lists one
row per source with its own age, and the banner code the shell shows:

| Status | Rule (days between `as_of` and the source's date) | Config |
| --- | --- | --- |
| `fresh` | at most 2 | `FRESHNESS_FRESH_DAYS` (default 2; the nightly DAG's target is a snapshot under 2 days old) |
| `aging` | 3 to 7 | `FRESHNESS_AGING_DAYS` (default 7) |
| `stale` | more than 7 | |
| `unknown` | no date | |

The thresholds are a proposal; they are config, not code, and the numbers are the user's to change.
Today the lot imports are 43 (Copart), 86 (IAAI) and 48 (myauto) days old and the sales data runs
about three weeks behind, so every page shows the stale banner until the scrapers are switched on
again (P6.4). That is the intended honest state, not a defect.

Banner codes: `ok`, `data_aging`, `data_stale`, `lots_stale`, `no_upcoming_lots`,
`not_validated_target`. `upcoming_lots` is 0 when no open lot has an auction date of today or later;
the Dealers pages then say so and **hide past-auction lot recommendations by default** (a toggle
shows them), so a dealer is never pointed at a finished auction.

## 6. "Not validated" (D13)

D13 says: show "not validated" on any **deal** that rests on the auction target. So the flag sits
on the number that rests on it, and on no other. What each number rests on was read from the
library, not assumed:

| Number | Built from | `rests_on` | Today |
| --- | --- | --- | --- |
| headline max bid (`max_bid`, `verdict`) | the resale champion at the expected sale date, landed cost, repair, margin, risk buffer (`vinprice/estimate.py` `_max_bid`; the payload's `max_bid.components`) | `["resale"]` | `validated` |
| the deal inside `prices`: expected profit, chance of profit, expected auction price, bid floor | the resale target **and** the auction target | `["resale", "auction"]` | `not_validated` |
| dealer lot recommendations (expected auction price, max bid before repair) | the same two targets | `["resale", "auction"]` | `not_validated` |
| Market pages: price, series, forecasts | the one target each page names | that target | per target |

Shape (`max-bid.schema.json#/$defs/validation`), carried by `max_bid.data.validation`,
`verdict.validation`, the answer's `deal_validation`, and every dealer lots response (P3.5):

```
"deal_validation": { "status": "not_validated", "rests_on": ["resale", "auction"],
                     "unvalidated": [ { "target": "auction", "reason_code": "no_valid_split",
                                        "n_truth": 92, "n_splits": 0 } ] }
```

How it is computed, from fields the library already returns in `targets.<t>` of every price
answer (nothing is typed by hand, so the flag clears by itself the day a valid test exists):

| Field read | Rule |
| --- | --- |
| `champion` missing | reason `no_champion` |
| `backtest.provisional` is set | reason `no_valid_split`; `n_splits` is **0**, because the splits counted in `backtest.splits` are not valid ones |
| a minimum number of truth rows | reserved. The library defines no minimum today, so `too_few_truth_rows` is never emitted until P3.1 sets one and writes it here |
| no `backtest` at all | status `not_tested` |
| otherwise | `validated`; `n_truth` is `backtest.rows`, `n_splits` is `backtest.splits` |

`status` is `validated` only if every target in `rests_on` is validated; otherwise `not_validated`,
or `not_tested` when a target has no test at all.

**What the captured payloads show (P0.7, 100 VINs, `as_of` 2026-10-20).** In every successful answer the
resale target has `backtest.provisional` null and 17 splits (`blend`), the new-price target 3 splits
(`blend_hedonic_gbm`), and the auction target 92 rows, 1 split and a provisional note: "No valid test block:
every truth lot sold in one sale slot". Its champion is `gbm_noretail`, but the library labels it "the leader
of the provisional backtest (no valid test yet)". So the auction target **has a champion label and no valid
test**, which is why the reason is `no_valid_split` and not `no_champion` (the plan's shorthand "no champion,
0 splits" is the same fact). The screen must never call that champion a winner.

- The flag is a risk, not a refusal: the number is still shown, with "Not validated" beside it and the reason in the number sheet.
- Risk code `unvalidated_target` appears on a **verdict** only when the verdict's own headline rests on an unvalidated target. Today it does not.
- Banner code `not_validated_target` (section 5) shows while a deal block on screen is `not_validated`.
- `check/validate.py` rejects a max-bid block or verdict whose `rests_on` contains `auction` or `new`, and an answer with `prices` and no `deal_validation`.

## 7. Max bid: one function (D4)

`/m/vin/{vin}`, `/m/lab/vinprice` and `/m/lab/maxbid` return the **same** `max_bid` block, because
after P3.1 they call one function.

- **Headline** = the vinprice champion basis (`basis: "vinprice_champion"`). This is what both live Car pages show today, so demo numbers do not move.
- **Reference** = the price-engine figure beside it, labelled (`reference.label_code: "price_engine_reference"`, shown as "Price-engine formula (reference)"), with `delta_pct`. For the sample Camry the champion gives about $1,628 and the engine chain about $1,401: +16.2 %.
- The screen never ranks the two. The blend's advantage over the engine is not clear of chance, so no wording may say one is "more accurate".
- When the engine refuses the car (`invalid_input`, `thin_data`, `map_needs_update`) `reference.issued` is false, `reference.max_bid` and `delta_pct` are null, `coverage` says why, and the champion still prices the car.
- Before P3.1 the three routes are separate code. Until then `/m/vin` computes the block itself (P2.7) and the two Lab routes pass through unchanged; the enumerated parity delta is "max-bid labelling".

D4 is recorded as decided (headline = champion, engine beside it, one function). The economics
owner's sign-off on the **figure** is still the user's to obtain; this contract changes labels and
placement only, not a number.

**What the P0.7 baseline shows for D4 (measured, 2026-10-20).** In the 25 captured answers where the
price engine issued a figure, its resale central (at its own six-month horizon) and the champion's
resale at the expected sale date differ by a median of +2.4 % (champion higher), from -2.5 % to +17.8 %,
and the champion is the higher figure in 21 of the 25. The dates differ, so this is not a like-for-like
comparison and it is resale, not max bid. The +16.2 % in the sample above is the plan's own figure for the
sample Camry and sits at the top of that range. The economics owner should see real pairs before signing
off the headline; the contract changes labels and placement, not a number.
## 8. Bid age (the live-bid decision)

The Oracle shows `current_bid` with no age. A bid read days ago can make the page say "Walk away"
about a lot that is now cheap. The fix is part of the contract: the decision carries when the bid
was seen, and a bid it cannot trust is shown but not used.

`verdict.live_bid` (all fields required):

| Field | Meaning |
| --- | --- |
| `present` | any bid value is recorded for this VIN |
| `kind` | `live` (before the hammer), `final` (read after the sale: the price), `unknown` (source does not say), `none` |
| `amount_seen_usd` | what the source recorded, whether or not the decision used it |
| `source` | `copart`, `iaai`, `apiauctions`, `autohelperbot` (the trust order of the profile view) or null |
| `observed_at` | when **our system** last saw this bid: the lot row's import time or the attribute's `observed_at` from `v_vehicle_profile_v1`. Not when the auction house posted it. |
| `age_s` | seconds from `observed_at` to the moment the answer was composed |
| `age_state` | `fresh`, `stale`, `unknown`, `closed`, `none` |
| `max_age_h` | N, the limit applied (`BID_MAX_AGE_HOURS`, proposed default 6) |
| `auction_at`, `auction_state` | the lot's auction day and `upcoming`, `today`, `past`, `unknown` |
| `decision_use` | `used`, `ignored_stale`, `ignored_unknown_age`, `final_price`, `none` |

Decision table:

| Situation | `age_state` | `decision_use` | `current_bid`, `headroom` | Headline | Risk code |
| --- | --- | --- | --- | --- | --- |
| No bid recorded | `none` | `none` | null, null | `bid_up_to` | none |
| Bid seen at most N hours ago, auction not past | `fresh` | `used` | amount, difference | `bid_above_current`, `stop_at_limit` or `walk_away` | none |
| Bid older than N hours | `stale` | `ignored_stale` | null, null | `bid_up_to` | `bid_stale` |
| Auction day has begun and the bid was seen before that day | `stale` | `ignored_stale` | null, null | `bid_up_to` | `bid_stale` |
| A bid exists, no `observed_at` | `unknown` | `ignored_unknown_age` | null, null | `bid_up_to` | `bid_age_unknown` |
| Auction past, the bid is the final price, and the auction day is at most `BID_FINAL_MAX_AGE_DAYS` (default 7) behind | `closed` | `final_price` | amount, difference | as for `used` | `lot_past` |
| Auction past, the bid is the final price, but the auction day is more than `BID_FINAL_MAX_AGE_DAYS` behind (Phase 2 review) | `stale` (`kind` stays `final`) | `ignored_stale` | null, null | `bid_up_to` | `bid_stale`, `lot_past` |

Rules that follow, enforced by the schema and the check script:

- A bid that is not used can never produce `walk_away`, `stop_at_limit` or `bid_above_current`, and never a headroom. The answer still shows the amount seen and its age so a person can judge it.
- An ignored bid is also removed from the car handed to the pricing library, so it cannot floor the auction draws of the deal (jobs-202.md section 3).
- `max_age_h` (N) is a proposal of 6 hours. It is the economics owner's number to confirm; it is config, and the value used is always echoed in the answer.
- Right now no bid can be fresh: the scrapers are off and the newest lot import is 43 days old, so every Car page will show `bid_stale`. That is correct. Today's library answer carries no age at all: 42 of the 96 answered baseline payloads carry a bid on the lot and none has an `observed_at`, so until the view supplies it (P1.2) every one of them is `bid_age_unknown`, never used.
- The old Oracle on :8110 knows nothing of this. While the day-1 gateway points at it, `meta.served_from` is `legacy_upstream`, `live_bid` is absent from its body, and the page must not draw a bid-age line (the kit checks for the field).

## 9. Units

Money USD; distances: the Lab's `/price` and `/maxbid` take **miles** (`mileage`), every other route
takes **kilometres** (`mileage_km`). That inconsistency is the library's and is documented on the
parameters; new routes use kilometres only.

## 10. What changes against today (for the parity list)

| Change | Why | Parity delta to approve |
| --- | --- | --- |
| `meta`, `live_bid`, `validation`, `max_bid.basis` and `reference` are added | this contract | additive fields; "max-bid labelling" |
| a stale or ageless bid no longer produces a bid-based headline | bid-age guard | "bid age" |
| `warming` is no longer a headline | 202 instead | "bid age / states" |
| Oracle's unit match is fixed | match disagreed with the price card | "unit-match fix" |
| Georgian strings change to the binding terms | `docs/ka-terms-binding.md` | "terminology" |

## 11. Open points for the user and the package owners

1. N, the bid age limit (proposal 6 h), and the freshness thresholds (2 and 7 days): the user's or the economics owner's numbers.
2. The cache key adds `as_of`, the policy and the used bid to the plan's list (jobs-202.md): P2.8 to confirm.
3. The library routes `analyst/break` and `narrate` are among the 31 Lab routes but are not mounted (plan rule 15). The P0.7 capture shows the live demo answers **200** with `{"available": false, "reason": "no ANTHROPIC_API_KEY ..."}` for both, not 404. Not mounted they answer `404 not_found`, which is a parity delta ("language-model routes") for the user to approve. The alternative, answering the same `available: false` body, keeps parity and exposes no model call; it is the user's choice. This contract treats them as not exposed.
4. `GET /m/freshness` is new; its data comes from P3.2's freshness report.
4a. **Final price of a closed lot (Phase 2 review; the user decides).** The contract used a final price as the bid with no age limit, so the golden Camry (auction 2026-07-20, $1,100) read "Bidding is already at $1,100, above this limit" three months later, and 30 of the 94 found baseline cars were in that state. Until the user decides, the build USES a final price only for `BID_FINAL_MAX_AGE_DAYS` (default 7) days after the auction day and shows it, without using it, after that (section 8 table). The open question is whether a final price should drive the headline at all: setting `BID_FINAL_MAX_AGE_DAYS=0` ends that.
5. **Validation is read from the library's own fields** (section 6), and the auction target's champion is a provisional one: `gbm_noretail` is "the leader of the provisional backtest (no valid test yet)". The plan's phrase "no champion" is read as "no valid test"; the reason code is `no_valid_split`. P3.1 sets the minimum number of truth rows that would make `too_few_truth_rows` possible; until then it is never emitted.
6. **What the headline max bid rests on** (section 6): the resale champion only. The auction flag therefore sits on the deal block (`deal_validation`) and on dealer lots, not on the headline. The plan's wording of D13 ("deals resting on the auction target") is followed; an earlier draft of this contract put the flag on the headline and that was wrong.
7. **No repair figure, no headline.** In all 96 answered baseline payloads (94 of the 100 VIN lookups plus the two fixed route captures) the library's `max_bid` is null with `usable: false`, because vin-central holds no repair figure for any of them. A bare VIN lookup therefore ends in `unknown / need_repair` unless the reader enters a repair cost. That is today's behaviour and the contract keeps it ("we need the repair cost; never guessed"); the user should expect to see it often in the demo.

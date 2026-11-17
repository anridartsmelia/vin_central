# /m/vin: the VIN Oracle, folded into the merged Python app

Stage only. The old Oracle (`~/vin-oracle`, port 8110) is untouched and is never asked anything by this code. Everything below is read from the files in this directory; the
contract it implements is `docs/contracts/answer-contract.md` (sections 2 to 8), `jobs-202.md` and `error-and-states.md`.

## What exists

| Route | Class | Answers |
| --- | --- | --- |
| `GET /m/vin/{vin}` | heavy | the one VIN answer: `profile`, `match`, `forecasts`, `price_path`, `max_bid`, `verdict`, `prices`, `deal_validation`, `meta` (`schemas/vin-answer.schema.json`) |
| `GET /m/vin/{vin}/profile` | light | `{profile, meta}`: the resolved profile alone; what the library's resolver asks in-process |
| `GET /m/vin/{vin}/prices` | heavy | the `prices` member (+ `meta`, `deal_validation`) |

Query of the first and third: `repair` (USD), `mileage_km`, `year`, `as_of` (YYYY-MM-DD, default today UTC; the library's own rule: a date, not inside the data), `lang` (en|ka, first only;
recorded on the verdict, the sentences stay English and carry codes).

States: 200 (a verdict, `unknown` only for `need_repair`, `cannot_value` with a stable reason about the car, or `not_a_car`), 202 `warming` (a fit the cache does not hold) or `pending` (a job),
404 `vin_not_found`, 422 `validation_failed` / `as_of_invalid` / `as_of_before_data`, 429 `route_class_full`, 503 `busy` / `models_unavailable` / `db_unavailable`, 500 `internal_error`
without its cause. Facts headers (X-Snapshot-Set-Id, X-Snapshot, X-Data-As-Of, X-As-Of, X-Served-From) ride on 200s through `platform_gate`.

## Modules

| File | Job |
| --- | --- |
| `routes.py` | the three routes, request parsing, the 202 body |
| `resolver.py` | the profile: ONE query on `public.v_vehicle_profile_v1 WHERE vin = $1` (+ `public.v_lots` for the auction time), every claim per field, the trust order of `public.v_source_trust_v1` (order `oracle`) |
| `bid.py` | the live-bid decision table (below) and `strip_bid` |
| `verdict.py` | one verdict, listing risks, codes for the client |
| `maxbid.py` | the max-bid block: the champion's figure, the engine's beside it (`demandlab.maxbid.compute` on the engine's resale), what it rests on |
| `validation.py` | "not validated" read from the library's `targets.<t>.champion/backtest` |
| `forecasts.py` | duration, outlook, volume from the store the process already holds (the library's own `_duration` and `forward`) |
| `pricing.py` | the library's estimate off the request thread; **the seam for the compute path** |
| `facts.py`, `answer.py`, `normalize.py`, `db.py`, `config.py` | `meta`; assembling; make/model/odometer vocabulary; a read-only pool; env keys |
| `../../compat/__init__.py` | `install()`: the library resolves a VIN through `_ask_in_process` instead of an HTTP call to an Oracle |

## The bid decision (answer-contract.md section 8)

`observed_at` is the picked claim's `observed_at` of `public.v_vehicle_profile_v1` (the time the attribute row last CHANGED; only ever older than the truth). First row that fits wins:

| Situation | `age_state` / `decision_use` | Headline |
| --- | --- | --- |
| no bid value | none / none | `bid_up_to` |
| a bid, no usable time | unknown / ignored_unknown_age | `bid_up_to`, risk `bid_age_unknown` |
| auction past, bid first seen on a LATER UTC day | closed / final_price | as for a used bid, risk `lot_past` |
| auction past, otherwise | stale / ignored_stale | `bid_up_to`, `bid_stale`, `lot_past` |
| auction day begun, bid seen before that day | stale / ignored_stale | `bid_up_to`, `bid_stale` |
| older than `BID_MAX_AGE_HOURS` (6) | stale / ignored_stale | `bid_up_to`, `bid_stale` |
| otherwise | fresh / used | `bid_above_current`, `stop_at_limit` or `walk_away` |

An ignored bid is removed from the profile handed to the library (`strip_bid`), so it cannot floor the auction draws of the deal.

## For the compute path: the one seam

`pricing.set_pricer(p)`; `p.price(car, repair=..., as_of=<pandas Timestamp>) -> pricing.Priced`. Return `Priced("ok", car=car, estimate=<the library's dict>)` for a hit, `Priced("pending", car=car,
job_id="j123", kind="price.estimate", queue="estimate", eta_s=7, queue_position=1)` for a job (the router builds the 202), `Priced("warming", reason_code="fits_loading", retry_after_s=3)`,
`Priced("busy", retry_after_s=3)` (503), `Priced("refused", why=...)` (the library refuses the CAR: a verdict) or `Priced("error", why=...)` (500, the cause only in the log). The car is built
by `pricing.build_car(profile_dict, overrides)` and already has the ignored bid removed; the cache key of jobs-202.md section 3 is computed from that car.

## For the library change set

* `compat/__init__.py` goes away when `estimate.resolve` calls `platform_models.server.vin.resolver.resolve(vin)` directly (it returns a `Profile`; `.to_dict()` is what the Oracle returned).
* One max-bid function: `maxbid.part(est, ...)` is the contract's block; `bid.strip_bid` is the guard `/m/lab/vinprice` must call too (it still hands the library the stale bid, parity with the baseline).
* `validation.derive(targets, rests_on)` is the single place "not validated" is computed.

## Env keys (names only; deploy/CONFIG.md)

`BID_MAX_AGE_HOURS` 6, `FRESHNESS_FRESH_DAYS` 2, `FRESHNESS_AGING_DAYS` 7, `VIN_TRUST_ORDER` oracle|vin-central, `VIN_DB_POOL_SIZE` 4, `VIN_DB_POOL_WAIT_S` 3, `VIN_PRICE_TIMEOUT_S` 30,
`VIN_PRICE_WORKERS` 2, `VIN_PRICE_MAX_PENDING` 4, `VIN_FACTS_TTL_S` 300; and the existing `DATABASE_URL_MODELS` (role vin_models).

## Known differences from the old Oracle (all deliberate or recorded)

1. `is_car` / `not_a_car_reason`: the library's `CAR_MAKES` decides; 136 makes the Oracle priced as cars (snowmobiles, jet skis, trailers) are refused, as the library already refused them.
2. A VIN with attributes and no `vehicles` row (one: 1HGCM82633A004352) is not found: the view is one row per vehicle (the foreign keys planned for cutover resolve it).
3. Every claim carries `observed_at`; the bid carries its age; `warming` is a 202, not a verdict.
4. The numbers of the price card are the library's; the engine's max bid is new beside the headline; `snapshot_set_id` and the data dates are on every answer.

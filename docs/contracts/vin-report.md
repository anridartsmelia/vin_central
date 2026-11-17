# The VIN report: one VIN, ticked modules, one server-side run, one document

Status: BINDING contract (design task of 2026-10-21, Phase 3). Consumers: the Nest `reports`
module (new), `features/report` in apps/frontend-next (new), the route policy
(`route-policy.json` native rows, regenerated access files), migration
`apps/backend/src/platform-db/sql/ops/0200_vin_report.sql`.

The user's ask: "a page where I give a VIN code, tick what I want to run about this car, and at
the end get a full report using all module functionalities, like VIN Central, Oracle and dealer
IMDb". This document fixes the module list, the run order, the HTTP API, the stored row, the
report document and the UI. Anything not written here is not part of the feature.

Read against: `answer-contract.md` (verdict, D13 validation, live bid, snapshot), `access-matrix.md`
and `route-policy.json` (roles, audit, spend), `error-and-states.md` (one error body, page
states), `jobs-202.md` (polling), PLATFORM-UNIFIED.md section 6 (D21 branding) and the
decisions D7 (dealer PII) and D13 (unvalidated data).

Nothing in this feature adds a new data source, a new paid provider or a new model. It composes
existing services and existing gateway routes.

---

## 1. Module checklist

Every module has a fixed `id`. The request names modules by id; the stored row and the report use
the same ids. Roles: `expert < admin < superadmin`. "All" in the route policy = `expert` minimum.
Today every route a module uses is open to every role (route-policy.json native/gateway rows), so
every module's minimum role is `expert`; the `needs_role` state exists so that a later tightening
of any source route is enforced by the report without a contract change (the runner checks the
source route's role set from `route-policy.json` at run time, not a copy).

Default: "default on" means the box is ticked when the page opens. Paid modules are ticked in
REUSE mode by default, which never spends (section 1.2).

### 1.1 The table

| id | group | label (EN) | paid | min role | depends on | source calls (in-process unless marked gateway) | default on |
|---|---|---|---|---|---|---|---|
| `facts.vehicle` | A Facts we have (free) | Vehicle record and attributes | no | expert | - | `VehiclesService.getByVin(vin)` (= GET /api/vehicles/:vin); gateway GET /m/vin/{vin}/profile (resolved profile, gives `unit_key`, segment) | yes (always; cannot be unticked, every other module needs it) |
| `facts.history` | A | Auction history and photos | no | expert | facts.vehicle; after B if B ran | `VehiclesService.getByVin(vin)` history/photos/auction links + per-vehicle runs (vehicles.runs) | yes |
| `facts.nhtsa` | A | NHTSA decode | no | expert | - | stored NHTSA row; if none, the free NHTSA decode via `CollectionService.collectSources(vin, ['nhtsa'])` (new narrow method, section 2.4) | yes |
| `collect.apiauctions` | B Paid data collection | APIAuctions lookup | yes (~$0.01 per request, `UNIT_COST_CENTS.apiauctions`) | expert | - | REUSE: stored apiauctions row; PAID: `CollectionService.collectSources(vin, ['apiauctions'], force)` | yes (reuse mode) |
| `collect.carfax` | B | CarFax report | yes (~$1.00 per report, `UNIT_COST_CENTS.carfax`) | expert | - | REUSE: newest `Success` carfax row (+ GET /api/carfax/:vin/pdf link); PAID: `CarfaxService.collect(vin, force, email)` | yes (reuse mode) |
| `collect.autohelperbot` | B | AutoHelperBot (office VPN) | no (scrape) | expert | - | `collectStatus()` (read-only import of common/demo-paid-off.ts); on this instance always `not_configured` | no (shown, disabled, reason "office VPN only") |
| `price.verdict` | C Price and bid (Oracle) | Verdict (buy / no-bid / need repair), with live-bid rules D13 | no | expert | facts.vehicle; after B | gateway GET /m/vin/{vin}?as_of=&repair=&lang= (vin.answer: `verdict`, `max_bid`, `live_bid`, `validation`, `deal_validation`, `meta`) | yes |
| `price.bid_limit` | C | Bid limit (max bid) with repair estimate | no | expert | facts.vehicle | same call as price.verdict (`max_bid`, `max_bid.components`); needs `repair_usd`, else `unknown / need_repair` (answer-contract section 7) | yes |
| `price.resale` | C | Resale when it sells (Georgia) | no | expert | facts.vehicle | gateway GET /m/lab/vinprice?vin=&repair=&as_of=&lang= (one call shared by all price.* below) | yes |
| `price.new` | C | New price in Georgia | no | expert | facts.vehicle | same vinprice call (new-price block; "thin" coverage flag shown) | yes |
| `price.auction` | C | Expected auction price | no | expert | facts.vehicle | same vinprice call (auction block) - labelled `not_validated` (D13) | yes |
| `price.time_to_sell` | C | Time to sell | no | expert | facts.vehicle | same vinprice call (time-to-sell months); duration curve gateway GET /m/lab/duration for the unit | yes |
| `price.profit` | C | Expected profit and chance of profit | no | expert | price.resale, price.auction | same vinprice call (deal block) - `not_validated` (D13: rests on resale + auction) | yes |
| `price.methods` | C | Method comparison | no | expert | facts.vehicle | gateway GET /m/lab/vinprice/leaderboard?target=resale and target=auction; GET /m/models (cards) | no |
| `market.forward` | D Market (Demand Lab) | Where this model / segment is heading (next 4 months) | no | expert | facts.vehicle (unit_key, segment) | gateway GET /m/lab/forward?grain=unit&key=<unit_key>; if the unit has no forecast, grain=segment&key=<segment> (the answer says which) | yes |
| `market.trend` | D | Demand trend | no | expert | facts.vehicle | gateway GET /m/lab/series (unit, else segment), GET /m/lab/gauge, GET /m/lab/pressure (same queries features/unit and features/market use) | yes |
| `market.signals` | D | Signals and emerging trends for its segment | no | expert | facts.vehicle | gateway GET /m/lab/emerging?include_all=true filtered to the segment/unit, GET /m/lab/events, GET /m/lab/regime | yes |
| `market.listings` | D | Comparable myauto.ge listings | no | expert | facts.vehicle | `MyautoService.list("<make> <model>", 1, 25)` filtered by year +/-2; VAT split (dealer prices carry 18% VAT, private do not) applied before any median | yes |
| `dealers.buyers` | E Dealers (IMDb) | Top Georgian dealers likely to buy this car | no | expert | facts.vehicle (unit_key) | `DealersService.unit(unit_key)` (= GET /api/dealers/units/:unit) + new `DealersService.buyersForUnit(unit_key, limit 10, user)` (section 2.4): `dealer_recommendations` rows `WHERE unit = $1` joined to `dealer_profiles` (score, rating, buys_90d/buys_365d, last_buy, city, status, segment); D7 masking | yes |
| `dealers.lots` | E | Matching dealer lots | no | expert | facts.vehicle | `dealer_lot_recommendations` rows for this VIN (or its lot ids) via new `DealersService.lotsForVin(vin, user)`; past-auction lots hidden (D13); `not_validated` | yes |
| `ai.guarantee` | F AI guarantee decision | AI guarantee decision (Anthropic) | yes (est. $0.30, metered; `UNIT_COST_CENTS.ai_assessment`) | expert | everything ticked in A and B finished; `AiReadinessService.forVin(vin)` says ready | REUSE: `AiAssessmentService.latestFor(vin)`; PAID: `AiAssessmentService.start(vin, email)` then poll the row until done | yes (reuse mode) |

The labels have KA counterparts in `features/report/i18n/ka.ts`; the ids never change.

### 1.2 Reuse versus paid run (groups B and F)

Each paid module has two settings in the request:

- the tick (`modules[]` contains the id) = include this section, REUSE data already held;
- `refresh.<source> = true` = the explicit "Refresh (paid)" tick: make the paid call now.

| source key in `refresh` | module | reuse window (default `reuse_days`) | when ticked but not refreshed and nothing usable is held |
|---|---|---|---|
| `apiauctions` | collect.apiauctions | 30 days (`apiauctions.fetched_at`) | `skipped`, reason `no_recent_data` ("Not collected in the last 30 days. Tick Refresh (paid) to collect.") |
| `carfax` | collect.carfax | 90 days (newest `Success` row) | `skipped`, reason `no_recent_data` |
| `ai_guarantee` | ai.guarantee | 30 days, and only if no fact used by it (apiauctions, carfax, nhtsa, autohelperbot rows) is newer than the assessment | `skipped`, reason `no_recent_data` |

Data older than the window is still shown, with its date and the label "older than N days"
(state `done`, `stale: true`); it is never silently refreshed. `reuse_days` per source may be
overridden in the request within 1 to 365.

A request with any `refresh.* = true` MUST carry `confirm_spend: true`, else 400
`confirm_required`. The confirm is per request; the UI shows the estimated cost before Run
(sum of the cost hints of the refreshed sources) and the user's remaining monthly spend
(GET /api/settings/spend is admin only, so the report page reads a new field
`spend_remaining_usd` returned by POST /api/reports/estimate, section 3.5).

Spend rules are the existing ones, applied per paid call, in this order:
1. `collectStatus()` / `AiAssessmentService.isConfigured()` false -> module `not_configured`
   (stage: always, keys blank; demo: AutoHelperBot always).
2. Role check against the source route's role set -> `needs_role`.
3. `SettingsService.assertWithinCap(source, email)` (global and per-user monthly cap) -> on
   ForbiddenException the module is `failed`, reason `spend_cap`, no call made.
4. The existing service makes the call and books the real cost with `recordSpend` (the report
   never books spend itself, so nothing is counted twice). The report stores the booked cents
   it can attribute (`spend_events` rows for this VIN and user between module start and end).

### 1.3 Run order and dependencies

```
stage 0  validate, access, idempotency      (synchronous, inside POST)
stage 1  facts.vehicle (+ /m/vin/{vin}/profile -> unit_key, segment, make, model, year)
stage 2  collect.apiauctions | collect.carfax | facts.nhtsa | collect.autohelperbot   (parallel)
stage 3  facts.history (re-read after stage 2)
         price.* (one /m/vin call + one /m/lab/vinprice call, shared)
         market.* | dealers.*                                         (parallel, gateway heavy
                                                                       class: max 2 at once per report)
stage 4  ai.guarantee (last: it reads what stages 2-3 stored)
stage 5  summary (composed from stored results; no new calls)
```

- If `facts.vehicle` cannot resolve a profile (unknown VIN, no make/model), stages 3 C/D/E
  modules end `skipped`, reason `no_profile`; group A/B still run (collection may create the
  profile, so stage 1 is re-tried once after stage 2 before giving up).
- A module whose dependency failed or was skipped ends `skipped`, reason `dependency:<id>`.
- `price.*` share calls: the runner makes each distinct upstream call once per report.
- Every gateway call in one report pins `as_of` = the report's `as_of` (UTC date at create, or the
  request's `as_of`) so one report rests on one snapshot set (section 4).

---

## 2. Architecture

### 2.1 Where it runs

Server-side, in Nest, so closing the browser does not stop it. A new module
`apps/backend/src/reports/` (`reports.module.ts`, `reports.controller.ts`, `reports.service.ts`,
`report-runner.ts`, `report-modules/*.ts` one file per group, `report-summary.ts`,
`test/`). The runner is an in-process queue (same pattern as the gathering queue): at most 2
reports run at once per process, at most 3 queued or running per user (429 `too_many_reports`).
Each module call has the timeout of its source class (light 8 s, heavy 40 s; AI assessment polled
up to 6 min; a 202 from Python polled per jobs-202.md up to 120 s, then `failed`, reason
`upstream_timeout`).

Restart recovery (as `assessment-recovery.service.ts` does for AI): on boot, every report in
`queued` or `running` is set to `failed` modules `interrupted` for modules not `done`, report
status `partial` (or `failed` if nothing finished). Paid data collected before the restart is in
the database and is picked up by REUSE on a re-run; the UI offers "Run again (reuse only)".

### 2.2 vin-central modules: in-process services

The runner injects `VehiclesService`, `CollectionService`, `CarfaxService`, `AiAssessmentService`,
`AiReadinessService`, `DealersService`, `MyautoService`, `SettingsService`. It never calls its own
HTTP routes. The acting user (id, email, role) is passed to every service exactly as the
controllers do, so masking (D7) and spend attribution are the creator's.

### 2.3 Oracle and Demand Lab: the signed gateway

Python is reached only through the gateway's identity assertion (ES256, identity-assertion.md),
with the creator as subject and role, so Python's own scope checks and VIN audit apply. Today
`GatewayService` exposes only `handle(req, res)` (a streaming proxy). The report adds ONE method
to it, `call(routeId, params, actor): Promise<{status, body, meta}>`, which reuses
`identity-signer.ts`, `upstream.ts`, the class semaphores in `limiter.ts` and the route table
`gateway.routes.json` (only route ids present there may be called; no new upstream path). A 202
is followed through its `status_url` (jobs-202.md). Upstream failures map per
`upstream-errors.ts` to module `failed` with that code.

### 2.4 New narrow service methods (and why)

| method | why it is needed |
|---|---|
| `CollectionService.collectSources(vin, sources[], force, user)` | `collectVin()` collects EVERY source it does not hold, including CarFax (paid). The report must collect only what was ticked. The method reuses the same per-source code paths, dedup and gathering bookkeeping. |
| `DealersService.buyersForUnit(unit, limit, user)` | `GET /dealers/units/:unit` returns counts only, never names. The report lists the top dealers: `dealer_recommendations WHERE unit = $1`, best rank/score first, joined to `dealer_profiles`; passed through `stripManagers` for roles below admin (D7); audited as `dealers.unit_buyers`. |
| `DealersService.lotsForVin(vin, user)` | matching lots for this car from `dealer_lot_recommendations`; past lots dropped (D13), `deal_validation` attached. |
| `GatewayService.call(...)` | section 2.3. |

The report MUST NOT edit `apps/backend/src/common/demo-paid-off.ts` or the collect files that
the demo-golive-prep work owns; it imports `collectStatus()` read-only.

### 2.5 Persistence: one additive table

Migration `apps/backend/src/platform-db/sql/ops/0200_vin_report.sql` (first number of the Phase 3
range 0200-0299; `platform-db/db/expected.json` updated in the same change):

```sql
CREATE TABLE ops.vin_report (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vin             text        NOT NULL CHECK (vin ~ '^[A-Z0-9]{6,17}$'),
  created_by_id   integer     NOT NULL,          -- users.id
  created_by      text        NOT NULL,          -- email (audit, list)
  created_role    text        NOT NULL CHECK (created_role IN ('expert','admin','superadmin')),
  modules         text[]      NOT NULL,          -- ids from section 1, sorted
  params          jsonb       NOT NULL,          -- {repair_usd, refresh{}, reuse_days{}, as_of, lang, confirm_spend}
  idem_key        text        NOT NULL,          -- sha256(created_by_id|vin|modules|params minus lang)
  status          text        NOT NULL DEFAULT 'queued'
                  CHECK (status IN ('queued','running','done','partial','failed','cancelled')),
  module_state    jsonb       NOT NULL DEFAULT '{}'::jsonb,   -- per module, section 3.2
  results         jsonb       NOT NULL DEFAULT '{}'::jsonb,   -- per module payload, masked at creator's role
  summary         jsonb,                                      -- section 4.1
  as_of           date        NOT NULL,
  snapshot_set_id text,
  spend_cents     integer     NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  started_at      timestamptz,
  finished_at     timestamptz,
  cancel_requested_at timestamptz,
  expires_at      timestamptz NOT NULL DEFAULT now() + interval '90 days'
);
CREATE INDEX vin_report_owner_idx  ON ops.vin_report (created_by_id, created_at DESC);
CREATE INDEX vin_report_idem_idx   ON ops.vin_report (idem_key, created_at DESC);
CREATE INDEX vin_report_vin_idx    ON ops.vin_report (vin, created_at DESC);
CREATE INDEX vin_report_expiry_idx ON ops.vin_report (expires_at);
```

Grants follow `ops/0006_legacy_table_grants.sql` (the Nest role reads and writes; the Python
role has no access). `results` is capped at 2 MB per report (photos by URL, never bytes; the
CarFax PDF by link to GET /api/carfax/:vin/pdf). Retention: a daily scheduler job
(`ops/0100_jobs_scheduler.sql` pattern, kind `reports.purge`) deletes rows with
`expires_at < now()`; nothing else deletes reports (no user delete in this version).

### 2.6 Access, audit, idempotency

- A report is visible to its creator and to admin/superadmin. Anyone else gets 404
  `not_found` (not 403), so ids cannot be probed.
- Results are stored masked at the CREATOR's role (D7) and served as stored: an admin opening an
  expert's report sees no staff logins; an expert never sees an admin report (not visible).
- Audit (audit.service.ts, action = route id): `reports.create` (resource vin, detail: modules,
  refresh flags, estimated cents), `reports.get` (resource vin, report id), `reports.list`,
  `reports.cancel`, `reports.estimate`. The underlying per-module reads also audit as their own
  route ids (vin, dealer) with `detail.report_id`.
- Idempotency: a POST whose `idem_key` matches a report of the same creator created within the
  last 10 minutes with status `queued`, `running` or `done` returns 200 with that report's id
  and `reused: true`; no new run, no new spend. Across users, paid calls for the same VIN and
  source are single-flighted in process (the second report waits for the first call's result
  instead of paying again), and the gathering queue's own "already running" dedup still applies.

Route policy rows to add (native section; then regenerate access files with the existing generator):

| id | method | path | roles | audit | spend | csrf |
|---|---|---|---|---|---|---|
| reports.create | POST | /reports | all | vin | true | yes |
| reports.estimate | POST | /reports/estimate | all | vin | false | yes |
| reports.list | GET | /reports | all (owner; admin_up may pass mine=0) | none (row written, `audit: list`) | false | no |
| reports.get | GET | /reports/:id | all (owner or admin_up) | vin | false | no |
| reports.cancel | POST | /reports/:id/cancel | all (owner or admin_up) | vin | false | yes |

---

## 3. HTTP API (Nest, cookie session, CSRF header `X-VC-Csrf` on POST)

### 3.1 POST /api/reports -> 202

Request:
```json
{
  "vin": "4T1BF1FK2EU336816",
  "modules": ["facts.vehicle","facts.history","facts.nhtsa","collect.apiauctions","collect.carfax",
              "price.verdict","price.bid_limit","price.resale","price.new","price.auction",
              "price.time_to_sell","price.profit","market.forward","market.trend","market.signals",
              "market.listings","dealers.buyers","dealers.lots","ai.guarantee"],
  "repair_usd": 1500,
  "refresh": { "apiauctions": false, "carfax": false, "ai_guarantee": false },
  "reuse_days": { "apiauctions": 30, "carfax": 90, "ai_guarantee": 30 },
  "confirm_spend": false,
  "as_of": null,
  "lang": "en"
}
```
Rules: `vin` 6-17 alphanumeric, upper-cased; `modules` non-empty subset of section 1 ids
(`facts.vehicle` is added if missing; unknown id -> 400 `invalid_module`); `repair_usd` optional
number 0-100000; `refresh` keys only `apiauctions | carfax | ai_guarantee`; any true requires
`confirm_spend: true` (else 400 `confirm_required`); `as_of` optional ISO date, default today
UTC; `lang` `en | ka`. Body limit as route-policy defaults.

Response 202:
```json
{ "id": "6c1f...uuid", "status": "queued", "reused": false,
  "status_url": "/api/reports/6c1f...uuid", "estimate_cents": 0 }
```
Response 200 (idempotent hit): same shape with `"reused": true` and the existing status.
Errors (error-and-states.md single body): 400 `invalid_vin`, `invalid_module`,
`confirm_required`; 401; 403 `forbidden` (no session role); 429 `too_many_reports`.
Each of these is the body's `code` (in the closed set since 2026-10-21) and is repeated in
`params.reason` (and `details[0].issue` for the 400s) for clients written before that.
Spend-cap and `needs_role` are per-module states, not request errors, so the free part of a
report still runs.

### 3.2 GET /api/reports/:id -> 200

```json
{
  "id": "uuid", "vin": "4T1BF1FK2EU336816", "status": "running",
  "created_at": "...", "started_at": "...", "finished_at": null,
  "created_by": "user@...", "as_of": "2026-10-21", "snapshot_set_id": "ss_...",
  "snapshot_mixed": false, "params": { "repair_usd": 1500, "refresh": {}, "lang": "en" },
  "spend_cents": 0,
  "modules": {
    "price.resale": {
      "status": "done", "reason": null,
      "started_at": "...", "finished_at": "...", "ms": 812,
      "source": "Demand Lab vinprice (resale champion)", "route_id": "lab.vinprice",
      "data_date": "2026-09-30", "stale": false,
      "validation": "validated",
      "reused": null, "cost_cents": 0
    },
    "collect.carfax": { "status": "done", "reused": true, "data_date": "2026-08-14", "...": "..." },
    "collect.autohelperbot": { "status": "not_configured", "reason": "office_vpn_only" }
  },
  "results": { "price.resale": { "...": "payload of the source, trimmed to the fields section 4 shows" } },
  "summary": null
}
```
Module `status` values (exactly these): `queued | running | done | skipped | failed | needs_role |
not_configured`. `reason` codes: `no_recent_data`, `no_profile`, `dependency:<id>`, `cancelled`,
`spend_cap`, `upstream_timeout`, `upstream_error`, `interrupted`, `office_vpn_only`,
`ai_not_configured`, `paid_off`, `need_repair`, plus the upstream error code when one exists.
Report `status`: `queued | running | done` (all ticked modules done) `| partial` (finished, at
least one not done) `| failed` (nothing done) `| cancelled`. `summary` is filled when the report
leaves `running`. Polling: the UI polls every 2 s for 30 s, then every 5 s; the run continues
server-side regardless (error-and-states.md section 5 wording after 90 s).

### 3.3 GET /api/reports?mine=1 -> 200

Query: `mine=1` (default; admin_up may pass `mine=0` for all), `vin=` filter, `page` (1-based),
`size` (default 25, max 100). Response:
```json
{ "items": [ { "id": "uuid", "vin": "...", "status": "done", "created_at": "...",
               "finished_at": "...", "modules": ["..."], "verdict": "buy",
               "spend_cents": 0, "created_by": "..." } ],
  "total": 12, "page": 1, "size": 25 }
```

### 3.4 POST /api/reports/:id/cancel -> 202

Sets `cancel_requested_at`; modules not yet started end `skipped`, reason `cancelled`; a call
already in flight finishes (a paid call that has started is not aborted, it is booked and stored)
and the report ends `cancelled`. Cancelling a finished report -> 409 `already_finished`.
Response: `{ "id": "uuid", "status": "cancelled" | "running" }`.

### 3.5 POST /api/reports/estimate -> 200 (helper for the Run button)

Same body as 3.1 without side effects. Response:
```json
{ "vin": "...", "estimate_cents": 101, "spend_remaining_usd": 48.2,
  "modules": { "collect.carfax": { "will": "reuse" | "paid_call" | "skip_no_recent_data" | "not_configured" | "needs_role",
                                     "held_date": "2026-08-14", "cost_hint_cents": 100 } } }
```
`spend_remaining_usd` is the smaller of the global and the caller's per-user remaining cap (a
number only; no other users' figures).

---

## 4. The report document

### 4.1 Fixed section order

0. **Executive summary** (one paragraph, composed client-side from the `summary` JSON so EN and KA
   render from the same numbers):
   `summary = { verdict:{code,label_key,reasons[],risks[]}, bid_limit:{usd|null,usable,need_repair},
   resale:{p50,p10,p90,currency,expected_sale_date}, time_to_sell:{months}, top_dealers:[{dealer_id,name,city,score}] (max 3),
   ai:{decision,confidence,assessment_id,date}|null, validation:{deal:"validated"|"not_validated"}, data_dates:{...} }`.
   Template (EN): "Verdict: {verdict}. Bid at most {bid_limit} (repair {repair_usd} included).
   Expected resale {resale} when it sells, in about {months} months. Most likely buyers: {d1},
   {d2}, {d3}. AI guarantee decision: {ai}." Missing parts are omitted, never guessed; no repair
   figure -> "Enter a repair estimate to get a bid limit" (answer-contract section 7).
1. Vehicle (A: record, attributes, NHTSA decode)
2. Auction history and photos (A)
3. Collected reports (B: APIAuctions, CarFax with PDF link, AutoHelperBot state)
4. Price and bid (C: verdict with live-bid line only when `live_bid` exists, bid limit and its
   components, resale, new price, auction price, time to sell, profit, method comparison)
5. Market (D: forward, trend, signals/emerging, comparable listings with VAT split)
6. Dealers (E: top buyers, unit rating, matching lots)
7. AI guarantee decision (F)
8. Sources and dates (every module: source, route id, data date, snapshot set, reused or paid,
   cost booked)

Only ticked modules render; a section with no ticked module is omitted. A module not `done`
renders its state line (kit page states, error-and-states.md section 4) in place of the numbers.

### 4.2 Rules per section

- Every number shows its data date and source (D13) from `modules.<id>.data_date/source`.
- "Not validated" label (D13, answer-contract section 6) on: price.auction, price.profit (deal
  block), dealers.lots, and on the verdict when `verdict.validation.status = not_validated`.
  The headline bid limit rests on resale only and is labelled `validated` per the contract.
- Live bid (D13): draw the bid-age line only when `verdict.live_bid` is present
  (`meta.served_from = legacy_upstream` has none); risks `bid_stale`, `bid_age_unknown`,
  `lot_past` shown as in the Car page.
- Past-auction lots hidden (D13), no toggle in the report.
- D7: dealer names, cities, scores shown to every role; `manager_login` never below admin.
- myauto: dealer and private prices are not compared until VAT is split (18%).
- Explanations: every metric heading carries the kit `InfoTip` bound to its `/m/glossary` key
  (the same keys features/car and features/vinprice use); model names link to `/m/models` cards.
- Snapshot: if two gateway answers carry different `meta.snapshot`, `snapshot_mixed: true` and a
  banner "Numbers come from two data snapshots" is shown.

### 4.3 Print and link

- Permanent link `#/report/<id>` (works for the creator and admins while the row exists, 90 days).
- Print stylesheet (`@media print`, `@page { size: A4; margin: 14mm }`): nav, buttons, tours and
  polling UI hidden; each top-level section starts on a new page when it would split a table;
  charts render static; light theme forced; footer with VIN, report id, as_of, printed-at.
- D7 on the demo: dealer names are not part of demo exports, so on an instance with
  the demo `VIN_PLATFORM_ROLE` (exact value taken from ~/platform/env/demo-*.env at build time;
  not verified in this design) the print view replaces dealer names with "Dealer #rank (city)".
- Languages: EN and KA (Noto Sans Georgian in every stack, D21). Server stores numbers and codes;
  all words come from `features/report/i18n/{en,ka}.ts`; the AI decision text uses the existing
  translation when one exists (GET /ai/assessments/:id/translation); the report never triggers
  the paid translation POST.

---

## 5. UI (apps/frontend-next, `src/features/report/`, self-registered via the glob registry)

| route | screen |
|---|---|
| `#/report` (optional `?vin=`) | VIN box (with the vehicles typeahead GET /api/vehicles?q=), repair estimate input, the checklist grouped A-F with group toggles, each paid row showing cost hint, held data date (from /api/reports/estimate) and a separate "Refresh (paid)" tick; unavailable rows disabled with their reason; Run button. If any Refresh is ticked, Run opens a confirm dialog ("This will spend about $X. Remaining this month $Y.") and sends `confirm_spend: true`. |
| `#/report/<id>` | live progress (module list with states and timings, grouped as the checklist, Cancel button) that turns into the report document when the run leaves `running`; Print button; "Run again (reuse only)". |
| `#/report/list` | my reports (admins: toggle "all"), VIN filter, status, verdict, date, spend. |

Entry points: a "Full report" button on the Car page (`features/car/CarPage.tsx`, opens
`#/report?vin=<vin>&repair=<repair>`) and in the All cars drawer
(`features/vehicles/VehicleDrawer.tsx`); a menu entry "Full report" for all roles. Branding: D21
Deep Field tokens; status colours only for states (good/warn/bad/live).

---

## 6. Tests and the no-spend rule

- Unit tests stub every provider at the client boundary (APIAuctions, CarFax, Anthropic,
  GatewayService.call); assert: no paid call without `refresh.<source>` and `confirm_spend`;
  idempotency returns the same id within 10 min; cancel; restart recovery; D7 masking stored at
  creator's role; 404 for a non-owner expert.
- Stage (keys blank): paid modules end `not_configured`; the free path runs end to end.
- Demo smoke: reuse only (all `refresh` false) on the golden Camry 4T1BF1FK2EU336816 and VINs that
  already hold AI assessments or CarFax files; assert `spend_cents = 0` and no new spend_events row.
- `tools/stage/live-untouched.sh` stays OK; route-policy check (`docs/contracts/check`) passes with
  the new rows.

---

## 7. Module ids (normative list)

`facts.vehicle, facts.history, facts.nhtsa, collect.apiauctions, collect.carfax,
collect.autohelperbot, price.verdict, price.bid_limit, price.resale, price.new, price.auction,
price.time_to_sell, price.profit, price.methods, market.forward, market.trend, market.signals,
market.listings, dealers.buyers, dealers.lots, ai.guarantee`

# Access matrix: who may call what

Status: DRAFT for the user's review (P1.5). Decisions recorded: D7 (experts see dealer names but not
staff logins; every read audited; no read-only viewer role yet), D6 (cookie session plus Bearer).

**The source is `route-policy.json`.** The three tables in section 3 are generated from it by
`check/validate.py --emit-matrix` and the check fails when they differ, so this page cannot drift
from the file the gateway (`apps/backend/src/gateway/access.ts`, P2.1), the generated frontend
file (`access.generated.ts`) and the Python per-router checks (P2.6) are built from. Edit the JSON,
regenerate, and write prose here; never edit the generated section by hand.

```
  one policy file  ->  gateway table in Nest      (authoritative: Nest authorises first)
                  ->  access.generated.ts          (drives the menu; drift check in CI)
                  ->  Python per-router checks     (defence in depth; same roles, same scopes)
```

## 1. Roles and scopes

There are three roles and no others (a read-only `viewer` for demos is deferred, D7).

| Role | Scopes in the signed assertion | In words |
| --- | --- | --- |
| `expert` | `models:read`, `vin:read` | looks up cars, reads markets, learns, collects a VIN, reads dealers (without staff logins) |
| `admin` | the above and `ops:read` | everything an expert does, plus users, settings, workers, discovery, layout, scrape, import, ops read, dealer staff logins |
| `superadmin` | the above and `ops:run` | everything an admin does, plus ops run (backtest, GPU job, promote the serving pointer) and every DELETE |

Every gateway route names the one scope it needs; a route's scope and its role set always agree
(the check enforces it). Nest authorises first, then signs the assertion; Python checks the same
scope again (`identity-assertion.md`).

## 2. By feature (the plan's role matrix)

| Feature | Expert | Admin | Superadmin |
| --- | --- | --- | --- |
| Car, Market, Signals, Learn | yes | yes | yes |
| Collect a VIN (spends money, spend-capped) | yes | yes | yes |
| Dealers: list, profile, recommendations, lots, brief | yes, **names only** | yes | yes |
| Dealers: staff logins (`manager`, `sale`, `expert_login`) and the manager filter | no | yes | yes |
| Admin area: users, settings, workers, discovery, layout, scrape, import, activity | no | yes | yes |
| Ops read: training, outcomes, queue, snapshots, jobs | no | yes | yes |
| Ops run: backtest, GPU job, promote or roll back the pointer | no | no | yes |
| Any DELETE | no | no | yes |

The backend is authoritative. The menu mirrors the table so a person is not shown a link that
answers 403, but hiding a link is never the control.

## 3. The routes (generated)

Roles are shown per route. `Class` sets the timeout and the Python semaphore (light 8 s, heavy 40 s,
ops 8 s). `Compute` says how an answer is produced (`jobs-202.md`). `Audit` says what is written to
`ops.audit_log` for every call. `Change` marks the Nest routes whose role set is **narrower** than
today's code.

<!-- BEGIN GENERATED (check/validate.py --emit-matrix) -->
#### Gateway routes (under /api, forwarded to Python)

| Route | Method and path | Expert | Admin | Superadmin | Class | Compute | Audit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| lab.meta | GET /api/m/lab/meta | yes | yes | yes | light | sync | none |
| lab.series | GET /api/m/lab/series | yes | yes | yes | light | sync | none |
| lab.replay | GET /api/m/lab/replay | yes | yes | yes | light | sync | none |
| lab.ai_evidence | GET /api/m/lab/ai/evidence | yes | yes | yes | light | sync | none |
| lab.leaderboard | GET /api/m/lab/leaderboard | yes | yes | yes | light | sync | none |
| lab.horizon | GET /api/m/lab/horizon | yes | yes | yes | light | sync | none |
| lab.regime | GET /api/m/lab/regime | yes | yes | yes | light | sync | none |
| lab.targets | GET /api/m/lab/targets | yes | yes | yes | light | sync | none |
| lab.price_units | GET /api/m/lab/price/units | yes | yes | yes | light | sync | none |
| lab.price | GET /api/m/lab/price | yes | yes | yes | light | sync | none |
| lab.explain | GET /api/m/lab/explain | yes | yes | yes | light | sync | none |
| lab.duration | GET /api/m/lab/duration | yes | yes | yes | light | precomputed | none |
| lab.maxbid | GET /api/m/lab/maxbid | yes | yes | yes | light | sync | none |
| lab.gauge | GET /api/m/lab/gauge | yes | yes | yes | light | sync | none |
| lab.pressure | GET /api/m/lab/pressure | yes | yes | yes | light | precomputed | none |
| lab.events | GET /api/m/lab/events | yes | yes | yes | light | sync | none |
| lab.emerging | GET /api/m/lab/emerging | yes | yes | yes | light | precomputed | none |
| lab.emerging_matrix | GET /api/m/lab/emerging/matrix | yes | yes | yes | light | precomputed | none |
| lab.forward | GET /api/m/lab/forward | yes | yes | yes | light | precomputed | none |
| lab.policy | GET /api/m/lab/policy | yes | yes | yes | light | sync | none |
| lab.pricetime | GET /api/m/lab/pricetime | yes | yes | yes | light | sync | none |
| lab.health | GET /api/m/lab/health | yes | yes | yes | light | none | none |
| lab.vinprice | GET /api/m/lab/vinprice | yes | yes | yes | heavy | per_car | vin |
| lab.vinprice_estimate | GET /api/m/lab/vinprice/estimate | yes | yes | yes | heavy | per_car | none |
| lab.vinprice_leaderboard | GET /api/m/lab/vinprice/leaderboard | yes | yes | yes | light | sync | none |
| lab.vinprice_meta | GET /api/m/lab/vinprice/meta | yes | yes | yes | light | sync | none |
| models.list | GET /api/m/models | yes | yes | yes | light | none | none |
| models.card | GET /api/m/models/{card_id} | yes | yes | yes | light | none | none |
| models.glossary | GET /api/m/glossary | yes | yes | yes | light | none | none |
| models.freshness | GET /api/m/freshness | yes | yes | yes | light | none | none |
| vin.answer | GET /api/m/vin/{vin} | yes | yes | yes | heavy | per_car | vin |
| vin.profile | GET /api/m/vin/{vin}/profile | yes | yes | yes | light | sync | vin |
| vin.prices | GET /api/m/vin/{vin}/prices | yes | yes | yes | heavy | per_car | vin |
| ops.monitor | GET /api/m/ops/monitor | - | yes | yes | ops | sync | none |
| ops.training | GET /api/m/ops/training | - | yes | yes | ops | sync | none |
| ops.outcomes_tags | GET /api/m/ops/outcomes/tags | - | yes | yes | ops | sync | none |
| ops.outcomes | GET /api/m/ops/outcomes | - | yes | yes | ops | precomputed | none |
| ops.policy | GET /api/m/ops/policy | - | yes | yes | ops | sync | none |
| ops.snapshots | GET /api/m/ops/snapshots | - | yes | yes | ops | sync | none |
| ops.runs | GET /api/m/ops/runs | - | yes | yes | ops | sync | none |
| ops.run | GET /api/m/ops/runs/{run_id} | - | yes | yes | ops | sync | none |
| ops.legacy_monitor | GET /api/m/ops/legacy/ | - | yes | yes | ops | none | none |
| ops.legacy_outcomes | GET /api/m/ops/legacy/outcomes | - | yes | yes | ops | none | none |
| ops.enqueue | POST /api/m/ops/jobs | - | - | yes | ops | none | none |
| ops.promote | POST /api/m/ops/promote | - | - | yes | ops | none | admin_write |
| ops.rollback | POST /api/m/ops/rollback | - | - | yes | ops | none | admin_write |

#### Not exposed at the gateway

| Method and path | Why |
| --- | --- |
| GET /m/lab/analyst/break | Old language-model route, not mounted: the role-aware assistant (assistant.*) replaces it (plan rule 15, amended 2026-11-02). |
| GET /m/lab/narrate | Old language-model route, not mounted: the role-aware assistant (assistant.*) replaces it (plan rule 15, amended 2026-11-02). |
| GET /m/lab/models | Served by /m/models, which has the ETag and the stale-on-error cache. One path per resource. |
| GET /m/lab/models/{card_id} | Served by /m/models/{card_id}. |
| GET /m/lab/glossary | Served by /m/glossary. |
| GET /m/search | The old Oracle VIN typeahead. Retired: the typeahead is GET /api/vehicles?q= on Nest (vehicles.list), which masks and audits by role. Listed so that no route of the old Oracle is silently missing (Phase 1 review). |
| GET /m/myauto | Open decision, default NOT exposed: the old Oracle route serves a fixture sample (the live myauto.ge feed answers server clients with a Cloudflare 403 and masks VINs), so it would put sample numbers beside real ones. The VAT split it demonstrates moves into the library as a function in P3.1; real listings are the Nest /api/myauto/* routes. The owner decides before P2.1 whether to expose it. |
| GET /m/price-path | Open decision, default NOT exposed: the dated price curve for a model rather than a VIN. The VIN answer already carries the path (/m/vin/{vin}/prices) and the model outlook comes from the forward and unit routes under /m/lab. The owner decides before P2.1 whether the Car page needs the model-level curve as its own route. |
| GET /m/jobs/{job_id} | Browsers poll /api/jobs/{id} on Nest, which keeps answering when Python is down and applies the owner-or-admin rule. No second URL for the same job. |
| GET /livez | Probe, answered by Python directly on the pod network; the gateway never routes it. |
| GET /readyz | Probe, as /livez. Status only, never data. |

#### Nest's own routes (under /api)

| Route | Method and path | Today | Target | Change | Audit | Spends money |
| --- | --- | --- | --- | --- | --- | --- |
| auth.login | POST /api/auth/login | public | public |  | login | - |
| auth.logout | POST /api/auth/logout | (new) | all roles | new | login | - |
| auth.me | GET /api/auth/me | all roles | all roles |  | none | - |
| users.list | GET /api/users | admin and above | admin and above |  | none | - |
| users.create | POST /api/users | admin and above | admin and above |  | admin_write | - |
| users.update | PATCH /api/users/:id | admin and above | admin and above |  | admin_write | - |
| users.delete | DELETE /api/users/:id | superadmin only | superadmin only |  | admin_write | - |
| settings.get | GET /api/settings | admin and above | admin and above |  | none | - |
| settings.spend | GET /api/settings/spend | admin and above | admin and above |  | none | - |
| settings.spend_cap | PATCH /api/settings/spend-cap | admin and above | admin and above |  | admin_write | - |
| settings.sourcing | PATCH /api/settings/sourcing-criteria | admin and above | admin and above |  | admin_write | - |
| layout.get | GET /api/layout | all roles | all roles |  | none | - |
| layout.patch | PATCH /api/layout | admin and above | admin and above |  | admin_write | - |
| admin.overview | GET /api/admin/overview | admin and above | admin and above |  | none | - |
| admin.lookups | GET /api/admin/lookups | admin and above | admin and above |  | none | - |
| vehicles.list | GET /api/vehicles | all roles | all roles |  | none | - |
| vehicles.get | GET /api/vehicles/:vin | all roles | all roles |  | vin | - |
| vehicles.runs | GET /api/vehicles/:vin/runs | (new) | all roles | new | vin | - |
| gathering.vocabulary | GET /api/gathering/status-vocabulary | all roles | all roles |  | none | - |
| gathering.queue | GET /api/gathering/queue | all roles | all roles |  | none | - |
| gathering.vin_status | GET /api/vehicles/:vin/status | all roles | all roles |  | vin | - |
| gathering.my_lookups | GET /api/my/lookups | all roles | all roles |  | none | - |
| gathering.dead_letters | GET /api/gathering/dead-letters | admin and above | admin and above |  | none | - |
| gathering.retry | POST /api/gathering/dead-letters/:id/retry | admin and above | admin and above |  | admin_write | - |
| collect.submit | POST /api/collect/submit | all roles | all roles |  | vin | yes |
| collect.vin | POST /api/collect/vin | all roles | all roles |  | vin | yes |
| collect.status | GET /api/collect/status | (new) | all roles | new | none | - |
| carfax.collect | POST /api/carfax/collect | all roles | all roles |  | vin | yes |
| carfax.pdf | GET /api/carfax/:vin/pdf | all roles | all roles |  | vin | - |
| autohelperbot.collect | POST /api/autohelperbot/collect | all roles | all roles |  | vin | - |
| myauto.stats | GET /api/myauto/stats | all roles | all roles |  | none | - |
| myauto.listings | GET /api/myauto/listings | all roles | all roles |  | none | - |
| myauto.listing | GET /api/myauto/listings/:carId | all roles | all roles |  | none | - |
| myauto.analytics | GET /api/myauto/analytics | all roles | all roles |  | none | - |
| myauto.sync | POST /api/myauto/sync | admin and above | admin and above |  | admin_write | - |
| myauto.ingest | POST /api/myauto/ingest | admin and above | admin and above |  | admin_write | - |
| myauto.collect | POST /api/myauto/collect | admin and above | admin and above |  | vin | - |
| ai.status | GET /api/ai/status | all roles | all roles |  | none | - |
| ai.assess | POST /api/ai/assess | all roles | all roles |  | vin | yes |
| ai.assessments | GET /api/ai/assessments | all roles | all roles |  | vin | - |
| ai.assessment | GET /api/ai/assessments/:id | all roles | all roles |  | vin | - |
| ai.translation_get | GET /api/ai/assessments/:id/translation | all roles | all roles |  | none | - |
| ai.translation_post | POST /api/ai/assessments/:id/translation | all roles | all roles |  | none | yes |
| ai.feedback_get | GET /api/ai/assessments/:id/feedback | all roles | all roles |  | none | - |
| ai.feedback_post | POST /api/ai/assessments/:id/feedback | all roles | all roles |  | none | - |
| ai.review | POST /api/ai/assessments/:id/review | all roles | all roles |  | admin_write | - |
| ai.feedback_sections | GET /api/ai/feedback/sections | all roles | all roles |  | none | - |
| ai.feedback_stats | GET /api/ai/feedback/stats | admin and above | admin and above |  | none | - |
| ai.feedback_export | GET /api/ai/feedback/export | admin and above | admin and above |  | none | - |
| ai.readiness | GET /api/ai/readiness/:vin | all roles | all roles |  | vin | - |
| ai.latest | GET /api/ai/latest/:vin | all roles | all roles |  | vin | - |
| dealers.list | GET /api/dealers | all roles | all roles |  | dealer | - |
| dealers.meta | GET /api/dealers/meta | all roles | all roles |  | none | - |
| dealers.segments | GET /api/dealers/segments | all roles | all roles |  | none | - |
| dealers.eval | GET /api/dealers/eval | all roles | all roles |  | none | - |
| dealers.unit | GET /api/dealers/units/:unit | all roles | all roles |  | none | - |
| dealers.get | GET /api/dealers/:id | all roles | all roles |  | dealer | - |
| dealers.recommendations | GET /api/dealers/:id/recommendations | all roles | all roles |  | dealer | - |
| dealers.lots | GET /api/dealers/:id/lots | all roles | all roles |  | dealer | - |
| dealers.brief | GET /api/dealers/:id/brief | all roles | all roles |  | dealer | - |
| workers.jobs_list | GET /api/workers/jobs | all roles | admin and above | TIGHTENS | none | - |
| workers.jobs_enqueue | POST /api/workers/jobs | all roles | admin and above | TIGHTENS | admin_write | - |
| workers.jobs_cancel | POST /api/workers/jobs/:id/cancel | all roles | admin and above | TIGHTENS | admin_write | - |
| workers.stats | GET /api/workers/stats | all roles | admin and above | TIGHTENS | none | - |
| workers.schedules_get | GET /api/workers/schedules | all roles | admin and above | TIGHTENS | none | - |
| workers.schedules_patch | PATCH /api/workers/schedules/:source | admin and above | admin and above |  | admin_write | - |
| discovery.candidates | GET /api/discovery/candidates | all roles | admin and above | TIGHTENS | none | - |
| discovery.stats | GET /api/discovery/stats | all roles | admin and above | TIGHTENS | none | - |
| discovery.scan | POST /api/discovery/scan | admin and above | admin and above |  | admin_write | - |
| discovery.candidate_patch | PATCH /api/discovery/candidates/:id | all roles | admin and above | TIGHTENS | admin_write | - |
| scrape.trigger | POST /api/scrape/:source | all roles | admin and above | TIGHTENS | admin_write | yes |
| import.source | POST /api/import/:source | all roles | admin and above | TIGHTENS | admin_write | - |
| runs.list | GET /api/runs | all roles | admin and above | TIGHTENS | none | - |
| workerapi.enqueue | POST /api/worker-api/enqueue | service token | service token (worker:claim) | scoped token | none | - |
| workerapi.jobs | GET /api/worker-api/jobs | service token | service token (worker:claim) | scoped token | none | - |
| workerapi.known_myauto | GET /api/worker-api/known/myauto | service token | service token (worker:claim) | scoped token | none | - |
| workerapi.claim | POST /api/worker-api/claim | service token | service token (worker:claim) | scoped token | none | - |
| workerapi.running | POST /api/worker-api/jobs/:id/running | service token | service token (worker:claim) | scoped token | none | - |
| workerapi.complete | POST /api/worker-api/jobs/:id/complete | service token | service token (worker:claim) | scoped token | none | - |
| internal.spend | POST /api/internal/spend | (new) | service token (internal:spend) | new | none | - |
| internal.profile | GET /api/internal/profile/:vin | (new) | service token (internal:profile) | new | none | - |
| jobs.list | GET /api/jobs | (new) | admin and above | new | none | - |
| jobs.get | GET /api/jobs/:id | (new) | price jobs: all roles; other kinds: admin and above, or the requester | new | none | - |
| jobs.cancel | POST /api/jobs/:id/cancel | (new) | admin and above | new | admin_write | - |
| ops.overview | GET /api/ops/overview | (new) | admin and above | new | none | - |
| health.live | GET /api/health/live | public | public |  | none | - |
| health.ready | GET /api/health/ready | public | public |  | none | - |
| health.platform | GET /api/health/platform | (new) | admin and above | new | none | - |
| metrics.scrape | GET /api/metrics | (new) | internal port only | new | none | - |
| reports.create | POST /api/reports | (new) | all roles | new | vin | yes |
| reports.estimate | POST /api/reports/estimate | (new) | all roles | new | vin | - |
| reports.list | GET /api/reports | (new) | all roles | new | none | - |
| reports.get | GET /api/reports/:id | (new) | all roles | new | vin | - |
| reports.cancel | POST /api/reports/:id/cancel | (new) | all roles | new | vin | - |
| assistant.status | GET /api/assistant/status | (new) | all roles | new | none | - |
| assistant.conversations | GET /api/assistant/conversations | (new) | all roles | new | none | - |
| assistant.conversation | GET /api/assistant/conversations/:id | (new) | all roles | new | none | - |
| assistant.chat | POST /api/assistant/chat | (new) | all roles | new | none | - |
| assistant.usage | GET /api/assistant/usage | (new) | admin and above | new | none | - |
| assistant.conversation_delete | DELETE /api/assistant/conversations/:id | (new) | superadmin only | new | none | - |
| assistant.action_confirm | POST /api/assistant/actions/:id/confirm | (new) | all roles | new | none | yes |
| assistant.action_cancel | POST /api/assistant/actions/:id/cancel | (new) | all roles | new | none | - |
<!-- END GENERATED -->

## 4. Tightenings and the screens they touch

`TIGHTENS` in the table means today's code lets every signed-in user call the route and the target
does not. The plan puts these in the admin area, but the **old web app calls some of them from
screens every role can reach**, so each is listed with what has to move. This is the part of the
matrix that changes behaviour for existing users and is the user's to approve.

| Route | Called today by | What the port does |
| --- | --- | --- |
| `workers.jobs_list` | `waitForWorkerJob` in the vehicle drawer (AutoHelperBot collect) and the myauto page (myauto collect), both open to every role | those two polls move to `GET /api/jobs/:id`, which the requester may read (`jobs-202.md` section 5). P3.6 and P3.10. |
| `runs.list` | the Activity drawer in the header (every role) and the vehicle drawer's per-VIN history | Activity moves under Admin (P3.9). The per-VIN history moves to the new `vehicles.runs` route, which stays open to every role. |
| `workers.jobs_enqueue`, `scrape.trigger`, `import.source` | the Tools drawer in the header (every role) | Tools moves under Admin, as "collect" (P3.9) |
| `workers.jobs_cancel`, `workers.schedules_get`, `discovery.candidates`, `discovery.stats`, `discovery.candidate_patch` | the Workers and Discovery panels, which sit inside the Admin tab (admin and above) | nothing: no role loses a screen |
| `workers.stats` | nothing in the web app | nothing |

**Order of release.** A tightening must ship in the same release as the screen change that stops
using the old route, or the old screen answers 403 for an expert. On stage the new web app is the
only consumer, so this holds. It does **not** hold for a Kubernetes deploy of the new backend next
to the old `apps/frontend` image, which is what DevOps's CI builds until P6.2: until the new web
app is deployed with it, an expert's AutoHelperBot collect, myauto collect and per-vehicle history
would answer 403. The DevOps request (P1.6) says so; the safe rule is to deploy backend and web
together.

## 5. Dealer masking (D7)

Dealer data never leaves the company's system and every read is audited. Masking is done in
Nest's service layer by role, never in the browser:

| Field | Expert | Admin, superadmin |
| --- | --- | --- |
| dealer name, city, group, status, profile, recommendations, lots, brief | shown | shown |
| `manager`, `sale`, `expert_login` (staff logins) | **removed from the response** | shown |
| the `manager` filter on the list, and the managers list in `dealers.meta` | refused or removed | available |

A test (P3.5) proves an expert response lacks the three fields and an admin response has them. The
audit row for a dealer read carries the dealer id, the route and the request id, never the masked
fields.

## 6. Audit classes

| `Audit` | Written when | Row carries |
| --- | --- | --- |
| `vin` | any read or action on one VIN | user id, role, VIN, route, request id |
| `dealer` | any read of a dealer or a dealer list | user id, role, dealer id or the list filter, route, request id |
| `login` | a login, a failed login, a logout | email, outcome, IP, request id |
| `admin_write` | an admin change (users, settings, layout, schedules, discovery, scrape, import, review) | user id, route, the changed keys (not secret values), request id |
| `none` | not recorded individually | the JSON request log only |

## 7. Routes that can spend money

These carry `spend: true` in the policy, are capped by the spend ledger, and are the routes the
security suite (P4.1) exercises for the cap: `collect.submit`, `collect.vin`, `carfax.collect`,
`ai.assess`, `ai.translation_post`, `scrape.trigger`. On stage the paid keys are blank, so each
answers with its "not configured" state and spends nothing.

## 8. Rules that hold for every route

1. A route that is not in `route-policy.json` is not reachable through the gateway (default deny).
2. Every non-GET request authenticated by cookie needs the header `X-VC-Csrf`; a Bearer request does
   not (`identity-assertion.md` section 1). The `csrf` column of the JSON records which gateway
   routes are state-changing.
3. Any DELETE needs `superadmin`, whatever the route's other roles are.
4. A service token (`X-Service-Token`) opens only the routes marked `service`, with the scope named
   there. It never opens a browser route.
5. `/livez` and `/readyz` on Python answer status only, to any caller on the pod or host network;
   the gateway never routes them.
6. 403 is for a role that is too low. 401 is for no session. A job or a VIN the caller may not read
   is 404, so identifiers cannot be probed (`error-and-states.md`).

## 9. Open points for the user

1. The eleven tightenings in section 4, and the release-order rule beside them.
2. Whether `collect.submit`, `collect.vin`, `carfax.collect` and the other spend routes stay open to
   `expert` (as today and as the plan's matrix says) or move to admin. The spend cap is the only
   brake an expert meets.
3. Whether `GET /api/vehicles` (the VIN typeahead and the 7,931-car list) stays open to every role.
   It does today and the plan keeps it.
4. `internal.spend` and `internal.profile` carry provisional paths; P2.2 and P2.4 fix them and this
   file changes with them.

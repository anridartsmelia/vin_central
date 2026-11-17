# audit: ops.audit_log writer

Writes the append-only `ops.audit_log` (migration `ops/0003`, guarded by `ops/0009`): who read or changed what, one row per event,
carrying the request id (`X-Request-Id`) that the JSON request log and job rows share. Registration:
`import { AuditModule } from './audit/audit.module';` (see `src/health/README.md`). The module is global and exports `AuditService`.

## What is audited

Exactly the routes of `docs/contracts/route-policy.json` whose `audit` is not `none` (`audit-rules.ts` is a copy, because the backend
image contains `apps/backend` only; `test/policy.test.js` compares the two in both directions and runs in `tools/ci/P2.3.sh`):

| Class | Routes | Row |
| --- | --- | --- |
| `vin` | a read or action on one VIN: `/vehicles/:vin*`, `/collect/*`, `/carfax/*`, `/ai/*`, gateway `/m/vin/{vin}*` and `/m/lab/vinprice` | one row per VIN: `resource_type vin`, `resource_id` the VIN (upper case), user, role, route, rid |
| `dealer` | `/dealers`, `/dealers/:id`, `.../recommendations`, `.../lots`, `.../brief` | the dealer id, or for a list the filter names; the values of `manager`, `sale`, `expert_login` are stored as `[used]`; never a masked field |
| `login` | `POST /auth/login`, `POST /auth/logout` | the email typed (or the account that signed in), outcome, IP, code (`invalid_credentials`, `login_throttled`, `validation_failed`) |
| `admin_write` | users, settings, layout, workers, discovery, scrape, import, ai review, jobs cancel, gateway `/m/ops/promote|rollback|jobs` | the KEYS that were sent (`detail.keys`), never their values |

Never stored: a request body value, a token, a cookie, a password, a response. `AuditService.record` runs every `detail` through a
scrubber (keys that look like secrets are replaced, strings cut at 300 characters, 4 levels, 8 kB).

`outcome`: `ok`, `denied` (401, 403, 429) or `error` (any other status at or above 400); `detail.status` and `detail.code` hold the
real answer. Refusals a guard makes before any interceptor runs (403 `forbidden_role`, `csrf_required`, `delete_requires_superadmin`) are
recorded by an end-of-response middleware as `denied`. A 401 on any route other than login is not recorded (no session, no user to name).

## Behaviour that matters

* **The row is written before the answer leaves.** When a client has its answer, the row exists.
* **A VIN or dealer read whose row cannot be written is refused** (`500 internal_error`, nothing returned) unless
  `AUDIT_FAIL_CLOSED=false`. A write (POST, PATCH, DELETE) has already happened when its row is written, so a failure there is logged,
  counted (`vc_audit_rows_total{result="failed"}`) and shown as a critical item in `/api/ops/overview`, not turned into an error.
* **Locked logins are coalesced**: anyone can make the API answer `login_throttled` as often as they like, so only the first such answer
  per address and email per minute is stored; the next row says how many were left out (`detail.suppressed`).
* **Logout is a public route**, so no guard names the user: the row takes the email and role from the token WITHOUT verifying it and
  says so (`detail.identity = unverified_token`). The same marking applies to a refusal made by the CSRF guard, which runs before the
  JWT guard.
* **The typed e-mail of a failed login is stored only when it is shaped like an address**; anything else (a password pasted into the e-mail box
  fails the check with a 422) is stored as `[not an e-mail address]`. The table is append-only, so nothing free-form may go in.
* **HEAD is audited as the GET** it is (Express routes it to the GET handler and the gateway proxies it to the same upstream route).
* **Not audited, on purpose (a review decision, recorded here because route-policy.json is the contract's file):** `GET /api/jobs/:id` (it no longer carries a
  VIN to anyone but the requester and admins; see workers/README.md), and `GET /api/gathering/queue` and `GET /api/gathering/dead-letters`, which list VINs
  of the gathering queue and have no audit rule in route-policy.json. If the user wants those reads audited they need a `vin` or `admin_read` rule added there first
  (the drift test allows exactly one rule that is not in the policy).
* Rows are append-only (UPDATE and TRUNCATE revoked, DELETE refused by trigger except `ops.audit_log_prune`, two-year floor). The
  owner of the table is still `vin_core`, so a holder of that role can drop the triggers (known limit, fixed by the ownership change at cutover).

## For other modules

**A handler that streams its answer (the gateway's proxy)**: the interceptor runs when the handler returns, which for a streaming
handler can be after the first byte, so it cannot refuse a read it failed to record. Such a handler injects `AuditRecorder` and calls
`const stored = await recorder.record(req, { outcome: 'ok' })` before it writes anything; `null` means the route is not audited,
`false` means the row was not stored and the handler answers `apiError(500, 'internal_error', ...)` instead of streaming. The
interceptor then finds `req.auditDone` and writes nothing more. A handler that returns a value (not a stream) needs nothing.

Any module: inject `AuditService` and call `record({rid, actor, actorRole, action, resourceType, resourceId, outcome, ip, detail})` or
`recordMany([...])`; it never throws and returns `false` when the row was not stored. The gateway needs nothing for the routes above:
the interceptor matches `/api/m/...` URLs against the rule table. A new audited route is added to `route-policy.json` and to
`audit-rules.ts` in the same change (the drift test fails otherwise).

## Environment keys (names only)

`AUDIT_FAIL_CLOSED` (default true), `COOKIE_NAME` (read to find the cookie of a logout request).

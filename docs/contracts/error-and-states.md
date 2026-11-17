# Errors and page states: 401, 403, 429, 503 busy, 202 pending and warming

Status: DRAFT for the user's review (P1.5). Written so the frontend kit (`http.ts`, P2.9) and the
Nest and Python error layers (P2.2, P2.6) can be built in parallel against one table.

The rule behind everything here: **the page never pretends**. Load, a warm-up, a restart or a
timeout is shown as what it is. It is never turned into "we cannot value this car", a zero, an
empty list or a blank page.

## 1. One error body

Every non-2xx answer under `/api` has this body (schema `schemas/error.schema.json`):

```
{
  "statusCode": 403,                       // the HTTP status, as NestJS writes it
  "error": "Forbidden",                    // the HTTP reason phrase, as NestJS writes it
  "message": "Requires role: superadmin or admin. You are expert.",   // English, safe to show
  "code": "forbidden_role",                // stable, snake_case: what clients switch on
  "rid": "7b1f6c2e-...",                   // the request id; quote it to support
  "retry_after_s": 8,                      // only on 429 and on 503 busy; equals the Retry-After header
  "params": { },                           // values to write the sentence in the reader's language
  "details": [ { "field": "as_of", "issue": "as_of_before_data" } ]   // validation only
}
```

- It is a superset of the NestJS default, so every reader that looks at `statusCode`, `message` or
  `error` keeps working. New readers switch on `code`.
- One Nest exception filter (P2.2, `common/`) renders it for every route, including old ones. The
  `message` of a validation error is one joined sentence; the original list goes to `details`.
- Python renders FastAPI's `{"detail": ...}` and its own exceptions into the same body (P2.6).
- `message` is English and is a fallback. The web app writes the reader's language from `code` and
  `params` (the English sentence is the `t()` key, section 4). A code it does not know falls back
  to `message` and marks it as English; it never shows English as if it were Georgian.
- `message` never contains a stack trace, a path, SQL, a token, a VIN the user did not send, or
  another user's data.
- Every response, error or not, carries `X-Request-Id`. 429 and 503 busy also carry `Retry-After`.

## 2. Code catalogue

| Status | `code` | Meaning | Emitted by | The user sees |
| --- | --- | --- | --- | --- |
| 400 | `bad_request` | Malformed request | Nest, Python | form-level message |
| 400 | `ai_not_configured` | AI assessment has no key (always on stage) | Nest | the existing "not configured" note |
| 401 | `auth_required` | No cookie and no Bearer | Nest | sign-in page, return to the same route |
| 401 | `session_expired` | Token past its life | Nest | sign-in page, "Your session has expired" |
| 401 | `account_disabled` | User deactivated (re-check within 10 s) | Nest | sign-in page, "This account is no longer active" |
| 401 | `invalid_credentials` | Wrong email or password (same text either way) | Nest | login form message |
| 401 | `service_token_invalid` | Service token unknown, expired or revoked | Nest | never a browser |
| 403 | `forbidden_role` | Role too low for the route | Nest, Python (drift) | "not available for your role" state |
| 403 | `csrf_required` | Cookie auth, state-changing request, no `X-VC-Csrf` | Nest | reload once; if it persists, error state |
| 403 | `service_scope` | Service token lacks the scope | Nest | never a browser |
| 403 | `delete_requires_superadmin` | Any DELETE by a lower role | Nest | the same 403 state |
| 404 | `not_found` | Unknown route or id | Nest, Python | not-found state |
| 404 | `vin_not_found` | The VIN is not in vin-central | Python | "We do not have this VIN yet" with a Collect button for roles that may collect |
| 404 | `job_not_found` | No such job, or someone else's (not 403, so ids cannot be probed) | Nest | not-found state |
| (job) | `promote_gate_failed` | A golden, freshness, integrity or row-count gate failed in the promote job (`POST /m/ops/promote` answers 202 and the gates run in a batch worker). It is the job's `error.code` (jobs-202.md section 5), with the failed assertions in `error.message`; it is not an immediate 409 | Python (job), Nest (status) | the list, in Ops |
| 413 | `payload_too_large` | Body over 1 MB (50 MB on worker complete) | Nest | error state |
| 422 | `validation_failed` | A field is wrong; `details` has them | Nest, Python | inline field messages |
| 422 | `as_of_invalid` | `as_of` is not a date | Python | inline |
| 422 | `as_of_before_data` | `as_of` is inside the data; `params.earliest` is the first allowed date | Python | inline, with the date |
| 429 | `login_throttled` | 5 attempts per minute per IP and email, then lockout | Nest | login form: "Too many attempts. Try again in {n} s" |
| 429 | `rate_limited` | 120 requests per minute per user on `/api/m` | Nest | busy state with a countdown |
| 429 | `concurrency_limited` | 3 requests already in flight for this user | Nest | busy state, retry on its own |
| 429 | `route_class_full` | The Python semaphore for this class is full (instead of queueing behind the GIL) | Python | busy state |
| 500 | `internal_error` | A bug | Nest, Python | error state with `rid` |
| 502 | `upstream_error` | Python answered 5xx or an unreadable body | Nest | unavailable state |
| 502 | `upstream_auth_failed` | Python refused the platform's own assertion (key set, clock) | Nest | unavailable state; operators are paged |
| 503 | `provider_not_configured` | A paid source has no key or login on this instance, or scraping is switched off on it (the demo) | Nest | "This source is not configured on this server" |
| 503 | `busy` | The system is saturated (estimate queue full, pool full). Always has `retry_after_s` | Nest, Python | busy state, retries on its own |
| 503 | `models_unavailable` | Python is down or not ready (connection refused, `/readyz` false) | Nest | unavailable state; Nest-native pages still work |
| 503 | `db_unavailable` | Postgres is down | Nest, Python | unavailable state, not a 500 trace |
| 400 | `invalid_vin` | Full VIN report: not a VIN (17 letters and digits without I, O, Q; a shorter one only when auction data is held for it). `params.reason` repeats the code | Nest | inline field message |
| 400 | `invalid_module` | Full VIN report: no module ticked, or an unknown module id. `params.reason` repeats the code | Nest | form-level message |
| 400 | `confirm_required` | Full VIN report: a paid refresh is ticked without `confirm_spend: true`. `params.reason` repeats the code | Nest | the confirm dialog |
| 429 | `too_many_reports` | Full VIN report: 3 reports already queued or running for this user, or 30 new starts in the last hour (`params.limit`, `params.window_s`, `retry_after_s`). `params.reason` repeats the code | Nest | busy state with the sentence; My reports link |
| 409 | `already_finished` | Full VIN report: cancel of a report that is no longer queued or running (`params.status`). `params.reason` repeats the code | Nest | "nothing to stop" note |
| 504 | `upstream_timeout` | Python did not answer inside the class timeout (light 8 s, heavy 40 s) | Nest | unavailable state; for per-car routes the gateway first tries to turn this into a 202 |

429 versus 503 busy: 429 is about **this user's own** rate or concurrency (and the login throttle),
which the user fixes by slowing down. 503 busy is the **system** being full, which nobody on the
page can fix and which clears by itself. They never swap.

## 3. Two translations the gateway always makes

1. A Python 401 becomes `502 upstream_auth_failed`. A 401 from Python means the platform's own
   assertion was refused, not that the user's session is bad. Passing it through would log the user
   out of a working session and send them to the sign-in page in a loop. Python's own codes
   `assertion_missing`, `assertion_invalid` and `assertion_expired` (identity-assertion.md section 2.2)
   exist only between Python and Nest and are never shown to a browser.
2. A timeout or a refused connection to Python never becomes a verdict. Per-car routes first try
   the 202 path (jobs-202.md); everything else is `504 upstream_timeout` or
   `503 models_unavailable`, and the stale-on-error cache answers the catalog routes (`/m/models*`,
   `/m/glossary`) from the last good copy with `X-Served-From: cache` and `Warning: 110 - "stale"`.

## 4. The page states the kit implements

`http.ts` classifies every answer into one `kind`. The frontend switches on `kind`, never on raw
status numbers. The English sentences are the `t()` keys; the Georgian goes through the binding
terms in `docs/ka-terms-binding.md`. Each state is a text block with an icon and `role="status"`
(`role="alert"` for `error`), never colour alone, and is reachable by keyboard.

| `kind` | Trigger | What the page shows (English key) | What the kit does on its own |
| --- | --- | --- | --- |
| `auth` | 401 `auth_required`, `session_expired`, `account_disabled` | Sign-in page. After `session_expired`: "Your session has expired. Sign in again." | Remembers the current hash route; after login returns to it (including `#/car/vin/<VIN>`). No retry. A 401 on `/api/auth/login` is a form error, not this state. |
| `forbidden` | 403 `forbidden_role` | "This page is for {role} accounts. You are signed in as {yourRole}." | No retry. Never redirects to sign-in. `RequireRole` normally stops this before the request; the state is the backend's veto. |
| `forbidden` | 403 `csrf_required` | (none on first occurrence) | Reloads the session once (`GET /api/auth/me`) and repeats the request once. A second failure becomes `error`. |
| `pending` | 202 `status: pending` | "Preparing the price" with a bar when `progress` is known, "about {eta} s" when `eta_s` is known, "{n} ahead of you" when `queue_position` > 0 | Polls (section 5). Result arrives into the same component. |
| `warming` | 202 `status: warming` | "The price models are warming up. This can take a few minutes after an update." plus the date of the last data | Polls at `retry_after_s`. **Never** renders a verdict or "cannot value". |
| `busy` | 503 `busy`, 429 `rate_limited`, `concurrency_limited`, `route_class_full` | "The system is busy. Trying again in {n} s." | Waits `retry_after_s` (min 1, max 60), retries a GET up to 3 times with the server's number, then shows a "Try again" button. Never retries a POST. |
| `unavailable` | 502, 503 `models_unavailable`, 503 `db_unavailable`, 504 | "The price service is not reachable right now. Pages that do not need it still work." with a "Try again" button and the `rid` in small text | One retry of a GET after 2 s. No loop. |
| `notfound` | 404 | "We could not find that." (`vin_not_found` has its own sentence) | none |
| `invalid` | 400, 422 | field messages from `details` | none |
| `error` | 500, anything unclassified | "Something went wrong on our side." and the `rid` | none |

Not errors, and not to be shown as errors:

- A 200 with `available: false` and a `reason` (the Dealers pages). It is a "not computed yet" state with that reason.
- A verdict with `call: "unknown"` and `headline_code` `need_repair`, `cannot_value` or `not_a_car`. These are answers about the car. `cannot_value` is allowed only for a stable reason about the car (no unit match, no sales, the engine refuses and no champion exists), never for load, a timeout or a warm-up.
- A freshness banner (answer-contract.md section 5). It rides on a normal 200.

## 5. Polling a 202

Defined once here, used by every compute route (jobs-202.md has the server side).

1. First poll after `poll_after_ms` (server hint, 1500 for estimates).
2. Poll `status_url` with `GET`. Intervals grow from 1.5 s by a factor of 1.5 up to 5 s.
3. When `status` is `succeeded`, repeat the **original request** (`result_url`). It answers 200 from the cache, in the one answer shape. The poll body itself carries no numbers.
4. When `status` is `failed`, show `error.message` in the `error` state with a retry button only if `error.retryable`.
5. Cap at 90 s of polling. At the cap show "Still working. You can leave this page; the result will be ready when you come back." and a "Check again" button. The job continues on the server.
6. Stop polling when the tab is hidden or the route changes; resume on return. At most one poll loop per job id, however many components ask.
7. A 401 while polling is the `auth` state, like any other request.

## 6. Who implements what

| Piece | Package |
| --- | --- |
| Exception filter, throttler responses, CSRF guard, `X-Request-Id` | P2.2 |
| Gateway translations in section 3, stale-on-error cache | P2.1 |
| Python exception handlers, `busy` and `route_class_full` | P2.6, P2.8 |
| `kind` classification, polling, state components, copy keys | P2.9 (kit), P3.6 (Car) |
| Security suite checks that each code appears with the right status | P4.1 |

# Identity: the browser session, the signed assertion, the service token

Status: DRAFT for the user's review (P1.5). Decided here once; P2.1 (signer), P2.2 (sessions,
service tokens) and P2.6 (verifier) implement it and do not reopen it.

```
  Browser ---- cookie or Bearer ---->  NEST  ---- X-Platform-Identity (ES256, 60 s) ---->  PYTHON
                                        |                                                  (verifies only)
  Python / workers --- X-Service-Token ---> NEST  (rare: spend, profile, worker claim)
```

Nest is the only door. Python can never mint a user, because it holds no private key and no
`JWT_SECRET`. Nest authorises first (role, 10 s database re-check) and then signs a fresh assertion
for every proxied request, so disabling a user or changing a role takes effect within 10 seconds
inside Python as well.

## 1. Browser to Nest

| Item | Decision |
| --- | --- |
| Carrier | Cookie session (HttpOnly) or `Authorization: Bearer <JWT>`. Both carry the same HS256 JWT Nest issues today (12 h). If both are present, Bearer wins. |
| Login | `POST /api/auth/login` still returns `{accessToken, user}` and now also sets the cookie. Bearer clients (scripts, rollback, tools) keep working unchanged. |
| Logout | `POST /api/auth/logout` (new) clears the cookie. It needs the CSRF header. A Bearer token cannot be revoked; it ends at expiry or when the user is deactivated (10 s). |
| Cookie attributes | `HttpOnly; SameSite=Lax; Path=/; Max-Age` equal to `JWT_EXPIRES_IN`; `Secure` when `COOKIE_SECURE=true`. Over HTTPS in Kubernetes the name carries the `__Host-` prefix, which forces `Secure`, `Path=/` and no `Domain`. |
| CSRF | Every request that is not GET, HEAD or OPTIONS and is authenticated by cookie must send header `X-VC-Csrf` with any non-empty value (by convention `1`). Missing: `403 csrf_required`. Bearer requests are exempt, because a browser never attaches a Bearer token by itself. |
| Why header-only is enough | A custom header forces a CORS preflight. Nest's CORS allow-list is the exact list of the platform's own origins (`FRONTEND_ORIGIN`), never "any localhost port", and its `Access-Control-Allow-Headers` includes `X-VC-Csrf`. SameSite=Lax treats the old unauthenticated Vite apps on other localhost ports as same-site, so the header plus the allow-list is the real protection; those apps are retired at cutover. This is the accepted design (D6), not an oversight. |
| Cookie name per environment | See the table below and `deploy/CONFIG.md`. Each environment also has its own `JWT_SECRET`, so a cookie that leaks across ports is ignored by name and would fail verification anyway. |
| Cookie vs Bearer in the frontend | The web app uses the cookie and never reads the token from storage. The old `localStorage` token and the `reqBlob` workaround for images and PDFs go away. |
| Throttling | Login: 5 per minute per IP and per email, then lockout (`429 login_throttled`). `/api/m`: 120 per minute per user, 3 requests in flight per user (`429 rate_limited`, `429 concurrency_limited`). |
| Body limit | 1 MB everywhere (`413 payload_too_large`), except `POST /api/worker-api/jobs/:id/complete` (50 MB). |

### Cookie names (distinct per environment)

| Environment | Where | Cookie name | JWT secret |
| --- | --- | --- | --- |
| live platform on the host | `http://localhost:3001` through the tunnel | `vc_session` | its own |
| stage | `http://localhost:3101` (and 3102) | `vc_session_stage` | its own |
| cutover rehearsal | `http://localhost:3201` | `vc_session_rehearsal` | its own |
| Kubernetes test | `https://vin-central-test.caucasusauto.com` | `__Host-vc_session_test` | its own |
| Kubernetes production | `https://vin-central.caucasusauto.com` | `__Host-vc_session` | its own |

Browsers scope cookies by host, not by port, so `localhost:3001` and `localhost:3101` share a jar.
Distinct names mean the two never overwrite each other, and each server reads only its own
`COOKIE_NAME`.

## 2. Nest to Python: the assertion

Header on every proxied call: `X-Platform-Identity: <compact JWS>`.

### 2.1 Format

JOSE header (all three fields required, no others):

```
{ "alg": "ES256", "typ": "JWT", "kid": "<key id>" }
```

Claims (all required; schema `schemas/assertion.schema.json`):

| Claim | Value |
| --- | --- |
| `iss` | `"vin-nest"` |
| `aud` | `"vin-models"` |
| `sub` | the user's id from `users`, as a decimal string |
| `email` | the user's email |
| `role` | `superadmin`, `admin` or `expert` (nothing else; the read-only viewer role is deferred, D7) |
| `scopes` | exactly the scope set of the role (table below) |
| `rid` | the request id minted at the gateway; equals the `X-Request-Id` header |
| `iat` | seconds since the epoch at signing |
| `exp` | `iat + 60`, exactly |
| `kid` | a mirror of the header `kid`; the two must be equal |

The key id is read from the header, because it has to be known before the signature can be checked.
The claim is a mirror that the verifier compares, so a token cannot be re-labelled.

Scope sets:

| Role | Scopes |
| --- | --- |
| `expert` | `models:read`, `vin:read` |
| `admin` | `models:read`, `vin:read`, `ops:read` |
| `superadmin` | `models:read`, `vin:read`, `ops:read`, `ops:run` |

Every route in `route-policy.json` names the one scope it needs.

Signature: ES256 is ECDSA over P-256 with SHA-256, in the JWS encoding, which is the raw
64-byte `R || S`, not DER. Nest's existing `jsonwebtoken` signs it with no new dependency
(it has no EdDSA). Anyone using Node's `crypto` directly must pass `dsaEncoding: 'ieee-p1363'`.
The Python lock adds `pyjwt` and `cryptography` on purpose (the only additions to the lock).
There is no HS256 fallback: one algorithm, one code path.

Signing is per request. An assertion is never cached or reused, because `rid` differs. Cost is
well under a millisecond.

### 2.2 What the verifier does, in this order

1. Header present, one value. Missing: `401 assertion_missing`.
2. Parse the JOSE header. Reject (`401 assertion_invalid`) if `alg` is not exactly `ES256` (this
   includes `none` and every `HS*`), if `typ` is not `JWT`, if `kid` is missing or not in the
   trusted set, or if any of `crit`, `jku`, `jwk`, `x5u`, `x5c` is present.
3. Verify the signature with the public key for that `kid`.
4. `iss == "vin-nest"` and `aud == "vin-models"`. Otherwise `assertion_invalid`.
5. `exp` is in the future with 5 s of leeway, and `iat` is not more than 5 s in the future, and
   `exp - iat == 60`. A lifetime over 60 s is refused even when the signature is good. Expired:
   `401 assertion_expired`; the rest `assertion_invalid`.
6. Claim `kid` equals header `kid`; `role` is one of the three; `scopes` is a subset of the role's scope set.
7. `rid` equals the `X-Request-Id` header of the request.
8. The route's required scope is in `scopes` and the role is allowed by the router. A mismatch here
   cannot happen unless Nest and Python policy have drifted, so it answers `403 forbidden_role`
   and logs at WARN `policy_drift`.
9. The user is attached to the request. Cookies and `Authorization` headers are stripped and ignored.

All failures return the error envelope. `assertion_invalid` never says which check failed (the
reason goes to the log with the `rid`). The body never echoes the token.

Python 401 is never a user's 401. The gateway turns every 401 that comes from Python into
`502 upstream_auth_failed`, because the user's session is fine and logging them out would be wrong
(error-and-states.md). A Python 403 `forbidden_role` (policy drift, step 8) is passed on as a 403.

`/livez` and `/readyz` are the only paths Python answers without an assertion. They answer any caller
on the pod or host network (kubelet probes arrive on the pod IP, not on loopback), return status
only and never data, and the gateway never routes to them.

### 2.3 Keys and their format (decided; matches what P0.0 generated on the host)

| Name | Holder | Format |
| --- | --- | --- |
| `ASSERTION_PRIVATE_KEY` | Nest only | base64, one line, of a PKCS8 PEM EC P-256 private key (the `.env` parsers here are not multi-line safe) |
| `ASSERTION_KID` | Nest only | the key id Nest signs with |
| `PYTHON_TRUSTED_KEYS` | Python only | one or more `kid:base64(SPKI PEM public key)` pairs separated by commas. Base64 never contains `:` or `,`, so the split is unambiguous. |

A key id matches `^[a-z0-9][a-z0-9._-]{2,31}$`. Convention: `vin-nest-YYYYMM`, with `-2`, `-3` for
a second key in the same month. Python refuses to start with more than two pairs and logs a
warning at two.

Generating a key pair is done on the host with `openssl ecparam -name prime256v1 -genkey` followed
by `openssl pkcs8 -topk8 -nocrypt`, redirected straight into a mode-600 file, and the public half
derived with `openssl pkey -pubout`. No value is ever printed or put in a repository; documents
name keys, never values.

### 2.4 Rotation (two kids are accepted in between)

On the host:

1. Generate the new pair (kid B). Python's trusted set becomes `A,B`. Restart Python. Nothing changes for users.
2. Nest's `ASSERTION_PRIVATE_KEY` and `ASSERTION_KID` become B. Restart Nest. New assertions carry B; assertions already in flight carry A and stay valid for at most 65 s.
3. After at least 2 minutes remove A from `PYTHON_TRUSTED_KEYS`. Restart Python.

Emergency revocation of A is step 3 on its own: every assertion signed by A is dead within 65 s
anyway.

In Kubernetes the Vault file is baked into the image at build time, so a rotation means rebuilding
and redeploying both images, in the same order (Python with both keys, then Nest with the new key,
then Python with one). The private key lives only in the Nest image; the models image holds the
public set, its service token and its database role password. This is stated in the request to DevOps.

### 2.5 What this does not do, on purpose

- No replay store. Within its 60 s life an assertion can be replayed by someone who can already
  reach Python's port and has captured one. Python listens on loopback (host) or has a ClusterIP
  behind a NetworkPolicy that admits only the api pods (Kubernetes; workers never call the Python
  API, section 3), so that position is already inside the trust boundary. The security suite (P4.1) therefore asserts rejection after
  expiry, not one-time use.
- No `nbf`, no `jti`: `rid` identifies the request in logs and `exp - iat == 60` bounds the window.
- No user data beyond what a router needs. Python never receives the user's password hash, the
  JWT, or the cookie.

## 3. Python and workers to Nest: the service token (rare)

Header: `X-Service-Token: <opaque secret>`.

| Item | Decision |
| --- | --- |
| Client classes | `models-api`, `worker-batch`, `worker-gpu`, `worker-scrape`. The class is the row's `name`. |
| Scopes | `worker:claim` (claim, heartbeat, complete, enqueue, known ids), `internal:spend`, `internal:profile`. Colon spelling everywhere (`serviceScope` in `schemas/common.schema.json`); `ops.service_client.scopes` is a `text[]` of exactly these values. |
| Storage | `ops.service_client` as migrated by `ops/0003_audit_service.sql`: `id`, `name` (unique, the class), `token_sha256` (64 hex characters, unique), `scopes text[]`, `capabilities text[]` and `queues text[]` (what a class may claim or enqueue through the HTTP worker API; the database roles of workers that connect to Postgres directly are limited by `ops.queue_grant` instead), `is_active`, `expires_at`, `last_used_at`, `created_by`, `notes`, `created_at`, `rotated_at`, `updated_at`. Only the SHA-256 of the token is stored. There is no `revoked_at`: a token is revoked by `is_active = false` (or by an `expires_at` in the past). |
| Token | At least 32 random bytes, hex or base64url, generated on the host with `openssl rand` straight into a mode-600 file. Opaque to every reader. High entropy is why a fast hash is enough and no password hash is needed. |
| Check | Nest hashes the presented value, looks up a row that is `is_active` and not expired by that hash, compares the digests with `timingSafeEqual`, and checks the route's scope. No row: `401 service_token_invalid`. Wrong scope: `403 service_scope`. |
| Rotation | Two active rows per class during rotation (the two rows need different `name` values, for example `worker-batch` and `worker-batch-2`, because `name` is unique); set `is_active = false` on the old one after every client has restarted. |
| Old shared token | `X-Worker-Token` / `WORKER_TOKEN` is accepted on `/api/worker-api/*` only while `WORKER_TOKEN_LEGACY=true`, for the old scrapers, with a timing-safe compare. The flag is removed when the scrapers are retired. |
| Never | Workers never call the Python API. They import the library and write files and Postgres. A service token never reaches a browser route. |

## 4. Failure modes and what each side shows

| Situation | Gateway answer to the browser |
| --- | --- |
| No cookie, no Bearer | `401 auth_required` |
| Token expired | `401 session_expired` |
| User deactivated (within 10 s) | `401 account_disabled` |
| Wrong role | `403 forbidden_role` |
| Cookie auth without `X-VC-Csrf` | `403 csrf_required` |
| Python rejects the assertion (clock skew, bad key set) | `502 upstream_auth_failed`; operators fix the key set, users are not logged out |
| Python down | `503 models_unavailable`; Nest-native pages still work |

Clock skew: stage and live run on one host. In Kubernetes the pods rely on node NTP; the 5 s
leeway is the budget, and `/api/health/platform` reports the skew Python measured on the last
assertion.

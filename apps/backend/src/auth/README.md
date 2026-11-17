# auth, sessions and platform hardening

How a request is authenticated and what it may do. The decisions are in `docs/contracts/identity-assertion.md`
and `docs/contracts/error-and-states.md`; this file says where each one is implemented.

## The path of a request

```
 express middleware (common/configure-app.ts, in this order)
   request id         common/request-id.ts      always minted here; a client-sent X-Request-Id is ignored
   CORS               exact origins of FRONTEND_ORIGIN, credentials on, X-VC-Csrf allowed; "*" refused at boot
   cookie-parser      the session cookie (req.cookies)
   body parsers       common/body-limits.ts     1 MB; 50 MB only for POST /api/worker-api/jobs/:id/complete; failures answered in the error body
 Nest global guards (app.module.ts, in this order)
   CsrfGuard          csrf.guard.ts             cookie-authenticated POST/PUT/PATCH/DELETE needs X-VC-Csrf; Bearer and login are exempt
   JwtAuthGuard       guards.ts                 Bearer first, else the cookie COOKIE_NAME; 401 auth_required | session_expired | account_disabled
   RolesGuard         guards.ts                 @Roles(), and DELETE needs superadmin; 403 forbidden_role | delete_requires_superadmin
   GatewayRateLimitGuard  common/rate-limit.ts  120 per minute per user on /api/m only; 429 rate_limited
 route
   ServiceAuth('scope')  service-token.guard.ts for the worker API: X-Service-Token (hashed, ops.service_client), never a user JWT
 exception filter       common/exception.filter.ts   one error body for every route (code, rid, retry_after_s, params, details)
```

## Browser session

* `POST /api/auth/login` answers `{accessToken, user}` as before and sets the HttpOnly `COOKIE_NAME` cookie
  (`SameSite=Lax; Path=/`, `Max-Age` read from the token's own iat and exp, `Secure` when `COOKIE_SECURE=true`).
* `POST /api/auth/logout` clears it AND ends the session on the server: every token carries a random `jti`, logout lists it in
  `ops.session_revocation` (migration ops/0101) and the strategy refuses a listed token (at once on this replica, within 5 s on others).
  Only that one session ends, so people sharing a demo login do not sign each other out. Answer `{ok, revoked}`.
  `GET /api/auth/me` says who the token or cookie is.
* The JWT is HS256 only (`algorithms: ['HS256']`), signed with `JWT_SECRET` (the one place it is read: `requireJwtSecret`).
* The user is re-read from the database at most every 5 s per replica (`SESSION_CACHE_MS`), and at once on the replica where an
  admin disables, re-roles or deletes the user. The contract promises 10 s.
* Login throttle (`login-throttle.service.ts`): counts FAILED logins only. Per (IP, email) 5 per minute then 5 minutes of LOCK; per IP
  20 per minute then 5 minutes of lock, except for an (IP, email) pair that signed in successfully in the last 30 days; per email 20 per
  minute only SLOWS the attempt (250 ms per failure over the limit, at most 3 s), it never locks (a lock anyone can trigger is a denial of
  service on that account). A locked key is answered 429 `login_throttled` before the password is checked. State is in memory per replica.
* Behind a proxy set `TRUST_PROXY` (number of proxies in front, or their exact address/subnet list). Unset = trust nothing (X-Forwarded-For is
  ignored; every user behind a proxy shares the proxy's address). `true` is accepted but warned about (any client could pick its address).
  A production process (`NODE_ENV=production`, not stage) that has no `TRUST_PROXY` logs a warning at boot. Not in deploy/CONFIG.md yet: DevOps needs the hop count.
* The login audit row stores the typed e-mail only when it is an existing account; any other address is stored as
  `unknown-account:sha256:<16 hex>`, and text that is not an address as `[not an e-mail address]`.
* `COOKIE_SECURE` must be set in production (`NODE_ENV=production` and not stage): unset refuses to boot, an explicit `false` is allowed and warned about.
* Tokens carry `pv`, a fingerprint of the stored password hash: a token issued before a password change is refused (401 `session_expired`) once
  the replica re-reads the user (5 s; at once on the replica that made the change). Tokens of older builds have no `pv` and stay valid until they expire.
  Logout revokes the token's own `jti` (see above); tokens of older builds have no `jti` and end at their expiry.
* `JWT_ISSUER` (optional, stage sets `vin-central-stage`): tokens carry it as `iss` and a token without it or with another is refused, so a token of one
  environment is no session on another even if a signing secret were shared by mistake. The live demo leaves it unset (no claim, no check).
* Only a superadmin may create a superadmin, change one (any field, including the password) or promote someone to superadmin (`users.service.ts`).
* The body of the one 50 MB route (`POST /api/worker-api/jobs/:id/complete`) is parsed at that size only for a caller with a valid service token; everybody else gets the 1 MB limit.
* `X-Content-Type-Options: nosniff` on every answer; the web app's `index.html` also carries a CSP of `frame-ancestors 'self'; object-src 'none'; base-uri 'self';
  form-action 'self'` (no script restriction: the page sets its theme with an inline script) and `X-Frame-Options: SAMEORIGIN`. nginx.conf (DevOps) has none of these.

## Service tokens

* `ops.service_client` holds the SHA-256 of each token, its scopes, granted capabilities and queues, `is_active`, `expires_at`.
* `X-Service-Token` is hashed, looked up (active, not expired), compared with `timingSafeEqual`, and the route's scope is checked:
  unknown or revoked 401 `service_token_invalid`, wrong scope 403 `service_scope`. Results are reused for 5 s.
* The old shared `WORKER_TOKEN` (`X-Worker-Token`) is accepted only when `WORKER_TOKEN_LEGACY=true`, with scope `worker:claim` only.
* A ServiceAuth handler can take the caller with `@ServiceClient()` (name, scopes, capabilities, queues, `legacy`). The job queue bounds the claim by it.
* Manage the table with `npm run service-clients -- <list|seed-from-env|create|revoke|activate>` (`service-clients.cli.ts`). The tokens never
  appear in its output; `create` writes the new token to a mode-600 file.

## Tests

`npm run test:auth` builds, then runs `src/auth/test/{unit,app,static}.test.js` (no database). `src/auth/test/stage-e2e.js` runs against the
stage API and database; the whole set runs on the host as `tools/ci-host.sh P2.2` (`tools/ci/P2.2.sh`).

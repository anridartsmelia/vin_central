# The gateway

`/api/m/**` is the one door to everything Python (and, on day 1, to the old Python services). The browser
calls `/api/m/<path>`; this module authorises the request, picks the upstream from a route table, and streams
the answer back. It adds no database use and no npm package (only `node:http`, `node:crypto`, `@nestjs/common`,
`@nestjs/config`).

```
 browser --cookie or Bearer--> [guards: CSRF, JWT, roles, 120/min per user] --> GatewayController (/api/m/*)
                                                                                    |
     1 path -> route (access table, generated from docs/contracts/route-policy.json)        404 not_found
     2 role of the route                                                                    403 forbidden_role
     3 as_of -> the upstream's spelling; a bad date                                         422 as_of_invalid
     4 route table -> upstream (legacy or platform)                                         503 models_unavailable
     5 3 in flight per user, N per old service (a short wait, then)                         429 concurrency_limited / 503 busy
     6 per-car route, platform upstream still building its store                            202 warming
     7 upstream call: allow-listed headers, class timeout (light 8 s, heavy 40 s, ops 8 s)  504 upstream_timeout
     8 answer streamed back; an error answer rewritten to the one error body               502 upstream_error / upstream_auth_failed
```

## Files

| File | What it is |
| --- | --- |
| `access.table.generated.ts` | the policy table (46 routes): GENERATED, never edited. |
| `access.ts` | matching a path to a route (no normalisation: `..`, `//`, encoded slashes are 404), filling templates, role check. |
| `gateway.routes.json` | the route table: which upstream answers which family. The one-line flip file. |
| `gateway.config.ts` | validates and hot-reloads the route table. |
| `identity-signer.ts` | the ES256 assertion for Python (`identity-assertion.md` section 2). |
| `gateway.service.ts` | the request flow above. |
| `limiter.ts`, `stale-cache.ts`, `upstream.ts`, `upstream-errors.ts`, `readiness.ts` | its parts. |
| `audit.port.ts` | the seam to the audit writer (`GATEWAY_AUDIT_SINK`). |
| `gateway.module.ts` | `GatewayModule`, self-registering. |
| `test/` | unit, wiring and flow tests (`node --test`), the stage e2e, the echo upstream, `stage-main.js`. |
| `../../scripts/gen-access.js` | the generator and its drift check. |

## The route table (`gateway.routes.json`)

```json
"upstreams": {
  "lab-legacy":     { "kind": "legacy",   "url": "http://127.0.0.1:8099", "max_in_flight": 3 },
  "oracle-legacy":  { "kind": "legacy",   "url": "http://127.0.0.1:8110", "max_in_flight": 3 },
  "monitor-legacy": { "kind": "legacy",   "url": "http://127.0.0.1:8600", "max_in_flight": 2 },
  "models":         { "kind": "platform", "url": "http://127.0.0.1:8199", "url_env": "MODELS_URL" }
},
"rules": [
  { "match": "/m/vin/*", "to": "oracle-legacy" },
  { "match": "/m/ops/*", "to": "monitor-legacy" },
  { "match": "/m/*",     "to": "lab-legacy" }
]
```

First matching rule wins; the last rule must be `/m/*`.

* **legacy** (day 1): the public path is translated to the old path from the policy's `legacy` field (`/m/lab/X` ->
  `/api/X`, `/m/vin/{vin}` -> `/api/vin/{vin}`, `/m/models/{id}` -> `/api/models/{id}`, `/m/ops/training` ->
  `/api/training` on the monitor). **Only GET and HEAD are ever sent**, no identity header goes along (the old
  services have no concept of one), and a legacy upstream must be on loopback. A route the old services do not
  have (freshness, snapshots, runs, the POST routes, the legacy ops pages) answers `503 models_unavailable`.
* **platform** (the merged app): the public path is sent unchanged with `X-Platform-Identity` and `X-Request-Id`.
* **To flip a family to the merged app change one word**: the `to` of its rule to `"models"`. The gateway re-reads
  the file when it changes (at most once a second); no restart. A file that does not validate is not applied: the
  table in force stays and the error is reported by `status().table.error`. The first load must succeed or the
  process refuses to start. `GATEWAY_ROUTES_FILE` names a different file; otherwise the copy next to the compiled
  module (`dist/gateway/gateway.routes.json`, emitted by `nest build`) is read, and the copy compiled into the
  code is the last fallback.
* At the final cutover (the new Python app on `:8099`) the one rule is `{ "match": "/m/*", "to": "models" }` with
  `MODELS_URL=http://127.0.0.1:8099`.
* `max_in_flight` protects an upstream: requests beyond it wait up to `GATEWAY_QUEUE_WAIT_MS`, then `503 busy`.

## What the browser is guaranteed

* One error body for every refusal (`error-and-states.md`), always with this request's `rid`; an upstream's own
  text (a trace, a path, SQL, a VIN it echoes) never reaches the browser.
* A Python 401 is **never** a user's 401: it is `502 upstream_auth_failed`. A Python 403 `forbidden_role` (policy
  drift) is passed on. A Python 5xx is `502 upstream_error` except `busy`, `models_unavailable`, `db_unavailable`.
* A redirect from an upstream is `502` (its `Location` would be an upstream address). The one `Location` that passes
  is a 202's `/api/jobs/<id>`.
* A per-car route (`compute: per_car`) to a platform upstream whose `/readyz` says `store_loading` is a `202 warming`
  (`reason_code: store_loading`, `Retry-After: 2`); never a verdict. Unreachable is `503 models_unavailable`.
* Catalog routes (`/m/models*`, `/m/glossary`): the last good 200 is kept (32 MB LRU, 72 h) and served when the
  upstream fails (5xx, timeout, refused, or 401 from Python) with `X-Served-From: cache` and
  `Warning: 110 - "stale"`. A 404 or 422 is an answer and is not replaced by a copy. Nothing else is cached.
* Facts headers (`X-Snapshot-Set-Id`, `X-Snapshot`, `X-Data-As-Of`, `X-As-Of`, `X-Served-From`) pass through from
  Python. On a legacy upstream the gateway adds `X-Served-From: legacy_upstream` and, on number routes,
  `X-Snapshot-Set-Id: legacy`, and echoes a valid `as_of` in `X-As-Of`.
* `as_of` is accepted as `as_of` everywhere and sent in the upstream's spelling (the library spells it `asof` on
  eight routes; the old spelling is still accepted where the route spells it `as_of`; both present: `as_of` wins);
  a value that is not a real `YYYY-MM-DD` day is `422 as_of_invalid`, never echoed. The rest of the query string is
  forwarded byte for byte.

## What goes upstream, and what never does

An allow-list: `Accept`, `If-None-Match` / `If-Modified-Since` (GET), `Idempotency-Key` (POST, `^[A-Za-z0-9._:-]{1,128}$`),
plus `X-Request-Id` (always the id minted by the API, never the client's), `User-Agent: vin-central-gateway` and, for a
platform upstream, `X-Platform-Identity`. **Never** `Authorization`, `Cookie`, `X-VC-Csrf`, `X-Service-Token`,
`X-Worker-Token`, a client's own `X-Platform-Identity`, `X-Forwarded-*`, `Origin`, `Referer`. From the answer, never
`Set-Cookie`, `Access-Control-*`, the upstream's `X-Request-Id`, `Server`, `Location` (but see above), hop-by-hop headers.
A POST body is the parsed JSON re-serialised (1 MB cap, set by `configureApp`); anything but JSON with content is `415`.

## The identity assertion

`X-Platform-Identity`: a compact JWS, header exactly `{alg: ES256, typ: JWT, kid}`, claims exactly
`{iss: vin-nest, aud: vin-models, sub, email, role, scopes, rid, iat, exp = iat + 60, kid}`, signed with
`ASSERTION_PRIVATE_KEY` (base64 of a PKCS8 PEM, P-256) and `ASSERTION_KID`, raw 64-byte R||S signature. One per request,
never cached; `rid` equals `X-Request-Id`. A table that sends traffic to a platform upstream refuses to start without the
key. A key set but malformed refuses to start and names the key, never the value. A table flipped to a platform upstream
while no key is configured answers `502 upstream_auth_failed` (and logs once), it does not crash.

## Configuration (key names only)

| Key | Meaning |
| --- | --- |
| `ASSERTION_PRIVATE_KEY`, `ASSERTION_KID` | the signer (needed once any rule points at a platform upstream). |
| `MODELS_URL` | the `models` upstream's URL (`url_env`). |
| `GATEWAY_ROUTES_FILE` | a route table other than the one next to the module. |
| `GATEWAY_QUEUE_WAIT_MS` (1500), `GATEWAY_QUEUE_MAX` (6), `GATEWAY_UPSTREAM_QUEUE_MAX` (32) | how long and how many wait for a free place. |
| `GATEWAY_STALE_CACHE_MB` (32), `GATEWAY_STALE_ENTRY_MB` (4), `GATEWAY_STALE_MAX_AGE_H` (72) | the stale-on-error cache. |
| `GATEWAY_TIMEOUT_SCALE` (1) | multiplies the class timeouts; for tests only. |

None of them is a secret except `ASSERTION_PRIVATE_KEY`.

## Limits that are per process

The 3-in-flight per-user limit, the per-upstream cap and the stale cache live in one process. With two replicas a user may
have 2 x 3 requests open and each replica keeps its own cache (the second warms on its first request). The 120 per minute
limiter is the auth module's, also per process.

## For the integrator

1. `app.module.ts`: `import { GatewayModule } from './gateway/gateway.module';` and add `GatewayModule` to `imports`. Nothing else.
2. `package.json`: nothing.
3. The audit module: provide `GATEWAY_AUDIT_SINK` (see `audit.port.ts`) and read `GatewayService.status()`.
4. `deploy/CONFIG.md`, `deploy/services.yaml`: the `GATEWAY_*` keys above (all optional).
5. The monorepo CI: `cd apps/backend && node scripts/gen-access.js --check` (needs `docs/contracts`, so monorepo only);
   after it exists, `apps/frontend-next/scripts/gen-access-stopgap.mjs` and its `access:check` script are redundant, and
   running `node scripts/gen-access.js` rewrites the two header lines of `access.generated.ts`.
6. `CORS exposedHeaders` in `common/configure-app.ts` lists `X-Request-Id`, `Retry-After`, `X-Served-From`; a cross-origin
   page would also need `X-Snapshot-Set-Id`, `X-Snapshot`, `X-Data-As-Of`, `X-As-Of`, `Warning`. The app is one origin, so
   nothing needs it today.

## Tests

```
cd apps/backend && npm run build
node --test src/gateway/test/unit.test.js src/gateway/test/app.test.js src/gateway/test/flow.test.js
POLICY_JSON=../../docs/contracts/route-policy.json node --test src/gateway/test/unit.test.js     # adds table == contract
```
The stage verification (live old services, echo upstream, the real Python app) is `tools/ci/P2.1.sh` through `tools/ci-host.sh P2.1`.

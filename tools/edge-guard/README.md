# edge-guard

A dependency-free Node reverse proxy (about 100 lines) that puts HTTP Basic in front of ONE loopback port.
**Built but OFF on live** (decision D5: not enabled; loopback plus the SSH tunnel is the control). Nothing here
starts by itself and nothing here touches a live port.

One instance = one listener port forwarding to one upstream port on 127.0.0.1.

    VIN_PLATFORM_ROLE=edge-guard EDGE_LISTEN_PORT=3180 EDGE_UPSTREAM_PORT=3181 \
      EDGE_CREDENTIALS_FILE=$HOME/platform/env/edge-guard.creds node edge-guard.js

| Env | Meaning |
|---|---|
| EDGE_LISTEN_PORT, EDGE_UPSTREAM_PORT | required; must differ |
| EDGE_LISTEN_HOST | default 127.0.0.1 (set deliberately to expose the guard) |
| EDGE_CREDENTIALS_FILE | required, mode 0600 or the guard refuses to start; reloaded when it changes |
| EDGE_REALM | label in the browser prompt |
| EDGE_ALLOWED_ORIGINS | optional, comma list of origins allowed to make cross-origin state-changing requests |
| CUTOVER=1 | required to LISTEN on a live port (3001 5190 5173 5180 8099 8110 8600 5432) |

Credentials: `printf '%s' "$PW" | node hash-password.js <user> <file>` (password from stdin, at least 12 chars, scrypt hash, file 0600).

Behaviour
- No or wrong Basic credentials: 401 with `WWW-Authenticate`; 10 failed Basic attempts per minute per client address, then 429.
  (Through an SSH tunnel every client is 127.0.0.1, so that lockout is shared.)
- Basic credentials are consumed and never forwarded. After one good Basic the guard sets an HttpOnly, SameSite=Strict
  `eg_session` cookie (HMAC, random per-process key, 8 h) which it also accepts, so an app that sends its own
  `Authorization: Bearer` on every fetch (vin-central does) is not locked out. The cookie is stripped before forwarding;
  the app's own cookies and Bearer pass through. A restart invalidates all cookies.
- CSRF. A browser sends cached Basic credentials and SameSite=Strict cookies from any page of the same
  site, for example another local port, and WebSocket upgrades carry them too. Requests that can change something (anything
  but GET, HEAD, OPTIONS) and every WebSocket upgrade are therefore refused with 403 when the browser marks them as coming
  from another origin (`Sec-Fetch-Site` other than same-origin or none, or an `Origin` whose host differs from `Host`).
  A client that sends neither header (curl, a script) is not browser-borne and still needs credentials. Deliberate
  cross-origin callers go in `EDGE_ALLOWED_ORIGINS="http://a:1,http://b:2"`.
- Revocation. The credentials file is checked at most once a second on every request. Removing a user or
  changing a password takes effect within about a second for Basic (the 5-minute cache is emptied), for the session cookie
  (it carries the user and a fingerprint of that user's password hash) and for new WebSocket upgrades; no restart is needed.
  A restart still invalidates every cookie. An empty or unreadable file is ignored (the old set stays), so to revoke the last
  user, stop the guard. The 8 h cookie lifetime is a ceiling, not a window in which a removed user can still get in.
- Streams both ways (no buffering), propagates a client abort to the upstream, passes WebSocket upgrades (Vite HMR) after
  the same check, returns 502 when the upstream is down. `/__edge-guard/health` is open and returns `ok`.
- Logs `time ip method path status who`, never the query string, headers or credentials.

Enabling it on live (D5, NOT done): the live listener must first move to another loopback port (that is a live restart
and needs D1), then the guard listens on the old port with `CUTOVER=1`, and the guard's own host becomes the only exposed address.
Stop it with SIGTERM. Rollback is simply not starting it.

Test (host only, stage ports 3179-3181 and 3189): `tools/edge-guard/run-test.sh`.

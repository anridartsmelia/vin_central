'use strict';
// Auth end-to-end checks against the RUNNING STAGE API (tools/ci/P2.2.sh starts it on :3101 first). HOST ONLY, STAGE DATABASE ONLY.
//
//   STAGE_BASE=http://127.0.0.1:3101 LIVE_BASE=http://127.0.0.1:3001 PHASE=main|legacy  node src/auth/test/stage-e2e.js
//   connection to the stage database: PGHOST PGPORT PGUSER PGDATABASE PGPASSWORD (role vin_core), set in the child's environment only.
//   E2E_TOKEN_SCRAPE, E2E_TOKEN_MODELS (service tokens), E2E_LEGACY_TOKEN (the old shared token): environment of this process only.
//
// It creates three throw-away users (@p22-e2e.invalid) with random passwords that live in this process's memory only, and deletes them at
// the end (and at the start, in case an earlier run died). Nothing printed here contains a password, token, cookie or key.
const crypto = require('crypto');
const path = require('path');
const { Client } = require('pg');
const bcrypt = require('bcryptjs');

const BASE = process.env.STAGE_BASE || 'http://127.0.0.1:3101';
const LIVE = process.env.LIVE_BASE || '';
const PHASE = process.env.PHASE || 'main';
const WEB = process.env.EXPECT_WEB === '1';
const COOKIE = 'vc_session_stage';
const DOMAIN = '@p22-e2e.invalid';
const T_SCRAPE = process.env.E2E_TOKEN_SCRAPE || '';
const T_MODELS = process.env.E2E_TOKEN_MODELS || '';
const T_LEGACY = process.env.E2E_LEGACY_TOKEN || '';

let failures = 0;
const ok = (m) => console.log(`ok:   ${m}`);
const bad = (m) => { failures++; console.log(`FAIL: ${m}`); };
function check(cond, m, extra) { if (cond) ok(m); else bad(`${m}${extra ? ` (${extra})` : ''}`); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, url, { headers = {}, body, raw, base = BASE } = {}) {
  const init = { method, headers: { ...headers }, redirect: 'manual' };
  if (raw !== undefined) { init.body = raw; init.headers['content-type'] ??= 'application/json'; }
  else if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] ??= 'application/json'; }
  const r = await fetch(base + url, init);
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, headers: r.headers, json, text };
}
const cookieValue = (r) => { const m = new RegExp(`${COOKIE}=([^;]+)`).exec(r.headers.get('set-cookie') || ''); return m ? m[1] : null; };
const jar = (t, name = COOKIE) => ({ cookie: `${name}=${t}` });
const bearer = (t) => ({ authorization: `Bearer ${t}` });
const CSRF = { 'x-vc-csrf': '1' };

async function main() {
  const db = new Client({ application_name: 'p22-e2e' });
  await db.connect();
  const pw = crypto.randomBytes(18).toString('base64url');
  const hash = bcrypt.hashSync(pw, 10);
  const mk = async (name, role) => {
    const r = await db.query(
      `INSERT INTO users (email, password_hash, name, role, is_active) VALUES ($1, $2, $3, $4, true) RETURNING id`,
      [`p22-${name}${DOMAIN}`, hash, `P22 ${name}`, role],
    );
    return { id: r.rows[0].id, email: `p22-${name}${DOMAIN}` };
  };
  const cleanup = () => db.query(`DELETE FROM users WHERE email LIKE '%${DOMAIN}'`);
  await cleanup();
  const U = {
    super: await mk('super', 'superadmin'),
    admin: await mk('admin', 'admin'),
    expert: await mk('expert', 'expert'),
    expertApi: await mk('expert-api', 'expert'),
    expertDb: await mk('expert-db', 'expert'),
  };
  const login = (u, password = pw, headers = {}) => call('POST', '/api/auth/login', { body: { email: u.email, password }, headers });

  try {
    if (PHASE === 'legacy') await legacyPhase(db, U, login);
    else if (PHASE === 'replica') await replicaPhase(db, U, login);
    else await mainPhase(db, U, login, pw);
  } finally {
    await cleanup();
    const left = await db.query(`SELECT count(*)::int AS n FROM users WHERE email LIKE '%${DOMAIN}'`);
    check(left.rows[0].n === 0, 'the throw-away users are deleted');
    await db.end();
  }
}

async function mainPhase(db, U, login, pw) {
  console.log(`-- main phase against ${BASE} (web fixture expected: ${WEB})`);
  const live = await call('GET', '/api/health/live');
  check(live.status === 200 && live.json && live.json.status === 'ok', 'GET /api/health/live is 200 and public');
  check(/^[0-9a-f-]{36}$/.test(live.headers.get('x-request-id') || ''), 'every answer carries an X-Request-Id');
  check(live.headers.get('x-powered-by') === null, 'no X-Powered-By');
  const ready = await call('GET', '/api/health/ready');
  check(ready.status === 200, 'GET /api/health/ready is 200 (database up)');

  // ---- login by cookie --------------------------------------------------------------------------------------------------------
  const l = await login(U.super);
  check(l.status === 200 && l.json.accessToken && l.json.user.role === 'superadmin', 'login answers {accessToken, user} as before');
  const sc = l.headers.get('set-cookie') || '';
  check(new RegExp(`^${COOKIE}=`).test(sc) && /HttpOnly/i.test(sc) && /SameSite=Lax/i.test(sc) && /Path=\//.test(sc) && /Max-Age=43200/.test(sc) && !/Secure/i.test(sc),
    'login sets vc_session_stage: HttpOnly, SameSite=Lax, Path=/, Max-Age=43200, not Secure (COOKIE_SECURE=false)');
  const sup = cookieValue(l);
  const me = await call('GET', '/api/auth/me', { headers: jar(sup) });
  check(me.status === 200 && me.json.email === U.super.email, 'GET /api/auth/me with the cookie only is 200');
  const meB = await call('GET', '/api/auth/me', { headers: bearer(l.json.accessToken) });
  check(meB.status === 200, 'the same token as a Bearer still works (old clients, scripts, rollback)');
  const wrongName = await call('GET', '/api/auth/me', { headers: jar(sup, 'vc_session') });
  check(wrongName.status === 401, 'the live cookie name (vc_session) is not read by the stage API');
  const users = await call('GET', '/api/users', { headers: jar(sup) });
  check(users.status === 200 && Array.isArray(users.json), 'a role route (GET /api/users as superadmin) works with the cookie');
  const exp = cookieValue(await login(U.expert));
  const forbidden = await call('GET', '/api/users', { headers: jar(exp) });
  check(forbidden.status === 403 && forbidden.json.code === 'forbidden_role', 'an expert gets 403 forbidden_role on /api/users');

  // ---- CSRF ---------------------------------------------------------------------------------------------------------------------
  const noCsrf = await call('POST', '/api/workers/jobs', { headers: jar(sup), body: { source: 'myauto' } });
  check(noCsrf.status === 403 && noCsrf.json.code === 'csrf_required', 'POST with the cookie and WITHOUT X-VC-Csrf is rejected: 403 csrf_required (it never reached the handler)');
  const noCsrf2 = await call('PATCH', `/api/users/${U.expert.id}`, { headers: jar(sup), body: { name: 'x' } });
  check(noCsrf2.status === 403 && noCsrf2.json.code === 'csrf_required', 'PATCH with the cookie and no header is rejected too');
  const withCsrf = await call('POST', '/api/users', { headers: { ...jar(sup), ...CSRF }, body: { email: 'not-an-email', password: 'x' } });
  check(withCsrf.status === 422 && withCsrf.json.code === 'validation_failed', 'with X-VC-Csrf the request passes the guard (422 from validation, nothing created)');
  const bearerNoCsrf = await call('POST', '/api/users', { headers: bearer(l.json.accessToken), body: { email: 'not-an-email', password: 'x' } });
  check(bearerNoCsrf.status === 422, 'a Bearer request needs no CSRF header');
  const staleLogin = await call('POST', '/api/auth/login', { headers: jar('stale.cookie.value'), body: { email: U.admin.email, password: pw } });
  check(staleLogin.status === 200, 'login works with a stale cookie in the jar and no CSRF header');

  // ---- preflight ----------------------------------------------------------------------------------------------------------------
  const pf = await call('OPTIONS', '/api/workers/jobs', { headers: { origin: 'http://localhost:3101', 'access-control-request-method': 'POST', 'access-control-request-headers': 'x-vc-csrf,content-type' } });
  check(pf.headers.get('access-control-allow-origin') === 'http://localhost:3101' && pf.headers.get('access-control-allow-credentials') === 'true' && /x-vc-csrf/i.test(pf.headers.get('access-control-allow-headers') || ''),
    'CORS preflight from the platform origin allows credentials and X-VC-Csrf');
  const pfBad = await call('OPTIONS', '/api/workers/jobs', { headers: { origin: 'http://localhost:5190', 'access-control-request-method': 'POST', 'access-control-request-headers': 'x-vc-csrf' } });
  check(pfBad.headers.get('access-control-allow-origin') === null, 'another localhost port (an old Vite app) is not an allowed origin');

  // ---- body limit ---------------------------------------------------------------------------------------------------------------
  const two = await call('POST', '/api/auth/login', { raw: JSON.stringify({ email: 'a@b.test', password: 'x'.repeat(2 * 1024 * 1024) }) });
  check(two.status === 413 && two.json && two.json.code === 'payload_too_large', 'a 2 MB body to /api/auth/login gets 413 payload_too_large');
  const malformed = await call('POST', '/api/auth/login', { raw: '{"email":' });
  check(malformed.status === 400 && malformed.json && malformed.json.code === 'bad_request', 'malformed JSON is 400 with the error body, not an HTML page');

  // ---- errors -------------------------------------------------------------------------------------------------------------------
  const nf = await call('GET', '/api/no/such/route', { headers: jar(sup) });
  check(nf.status === 404 && nf.json && nf.json.code === 'not_found' && nf.json.rid === nf.headers.get('x-request-id'), 'an unknown /api route is a JSON 404 whose rid equals X-Request-Id');
  const noauth = await call('GET', '/api/vehicles');
  check(noauth.status === 401 && noauth.json.code === 'auth_required', 'no credentials: 401 auth_required');
  const adminSession = cookieValue(await login(U.admin));
  const del = await call('DELETE', `/api/users/${U.expert.id}`, { headers: { ...jar(adminSession), ...CSRF } });
  check(del.status === 403 && del.json.code === 'delete_requires_superadmin', 'DELETE by an admin: 403 delete_requires_superadmin');
  const gw = await call('GET', '/api/m/ping', { headers: jar(sup) });
  check(gw.status === 404, '/api/m/** does not exist yet (the gateway is P2.1): a JSON 404, not the SPA');

  // ---- throttle: the 6th bad login ----------------------------------------------------------------------------------------------
  // a fresh email per run: the pair lock lasts 5 minutes and survives in the API process
  const victim = { email: `p22-throttle-${crypto.randomBytes(4).toString('hex')}${DOMAIN}` };
  const statuses = [];
  for (let i = 0; i < 6; i++) statuses.push((await login(victim, 'wrong password')).status);
  check(statuses.join(',') === '401,401,401,401,401,429', 'five bad logins are 401, the 6th in the minute is 429', statuses.join(','));
  const sixth = await login(victim, 'wrong password');
  check(sixth.json.code === 'login_throttled' && sixth.json.retry_after_s >= 1 && sixth.headers.get('retry-after') === String(sixth.json.retry_after_s), '429 is login_throttled with retry_after_s equal to Retry-After');
  const succ = [];
  for (let i = 0; i < 8; i++) succ.push((await login(U.admin)).status);
  check(succ.every((s) => s === 200), 'eight successful logins in a row from the same address are not throttled', succ.join(','));

  // ---- disabling a user logs them out --------------------------------------------------------------------------------------------
  const eApi = cookieValue(await login(U.expertApi));
  check((await call('GET', '/api/auth/me', { headers: jar(eApi) })).status === 200, 'expert (api variant) is signed in');
  const dis = await call('PATCH', `/api/users/${U.expertApi.id}`, { headers: { ...jar(sup), ...CSRF }, body: { isActive: false } });
  check(dis.status === 200, 'a superadmin disables that user through the API');
  const after = await call('GET', '/api/auth/me', { headers: jar(eApi) });
  check(after.status === 401 && after.json.code === 'account_disabled', 'the disabled user is 401 account_disabled on the very next request (same replica)', `${after.status} ${after.json && after.json.code}`);

  const eDb = cookieValue(await login(U.expertDb));
  const first = await call('GET', '/api/auth/me', { headers: jar(eDb) });
  check(first.status === 200, 'expert (database variant) is signed in; the answer is now cached for up to 5 s');
  await db.query('UPDATE users SET is_active = false WHERE id = $1', [U.expertDb.id]);
  const t0 = Date.now();
  let status = 200; let code = '';
  while (Date.now() - t0 < 12000) {
    const r = await call('GET', '/api/auth/me', { headers: jar(eDb) });
    status = r.status; code = r.json && r.json.code;
    if (status === 401) break;
    await sleep(500);
  }
  const took = (Date.now() - t0) / 1000;
  check(status === 401 && code === 'account_disabled' && took <= 10, `a user disabled directly in the database is logged out within 10 s (took ${took.toFixed(1)} s, polling every 0.5 s)`);

  // ---- service tokens against the real ops.service_client --------------------------------------------------------------------------
  if (T_SCRAPE && T_MODELS) {
    const tk = (t) => ({ 'x-service-token': t });
    const none = await call('GET', '/api/worker-api/jobs?limit=1');
    check(none.status === 401 && none.json.code === 'service_token_invalid', 'worker-api without a token: 401 service_token_invalid');
    const wrong = await call('GET', '/api/worker-api/jobs?limit=1', { headers: tk('f'.repeat(64)) });
    check(wrong.status === 401 && wrong.json.code === 'service_token_invalid', 'an unknown service token: 401 service_token_invalid');
    const viaJwt = await call('GET', '/api/worker-api/jobs?limit=1', { headers: jar(sup) });
    check(viaJwt.status === 401 && viaJwt.json.code === 'service_token_invalid', 'a superadmin session does not open the worker API');
    const okTok = await call('GET', '/api/worker-api/jobs?limit=1', { headers: tk(T_SCRAPE) });
    check(okTok.status === 200 && Array.isArray(okTok.json), 'the worker-scrape token (scope worker:claim) opens GET /api/worker-api/jobs');
    const scope = await call('GET', '/api/worker-api/jobs?limit=1', { headers: tk(T_MODELS) });
    check(scope.status === 403 && scope.json.code === 'service_scope', 'the models-api token lacks worker:claim: 403 service_scope');
    const asUser = await call('GET', '/api/auth/me', { headers: tk(T_SCRAPE) });
    check(asUser.status === 401 && asUser.json.code === 'auth_required', 'a service token is not a browser session');
    const legacyOff = await call('GET', '/api/worker-api/jobs?limit=1', { headers: { 'x-worker-token': T_LEGACY || 'old-shared-token' } });
    check(legacyOff.status === 401 && legacyOff.json.code === 'service_token_invalid', 'the old shared X-Worker-Token is refused while WORKER_TOKEN_LEGACY is not true');
    await sleep(1500);
    const lu = await db.query(`SELECT last_used_at FROM ops.service_client WHERE name = 'worker-scrape'`);
    check(lu.rows[0] && lu.rows[0].last_used_at && Date.now() - new Date(lu.rows[0].last_used_at).getTime() < 120000, 'last_used_at of worker-scrape was recorded');
    const hashRow = await db.query(`SELECT token_sha256 FROM ops.service_client WHERE name = 'worker-scrape'`);
    check(hashRow.rows[0].token_sha256 === crypto.createHash('sha256').update(T_SCRAPE).digest('hex') && hashRow.rows[0].token_sha256 !== T_SCRAPE, 'the table holds the SHA-256 of the token, not the token');
    // revocation takes effect within 10 s, and re-activation restores it
    await db.query(`UPDATE ops.service_client SET is_active = false WHERE name = 'worker-scrape'`);
    const r0 = Date.now(); let st = 200;
    while (Date.now() - r0 < 12000) {
      st = (await call('GET', '/api/worker-api/jobs?limit=1', { headers: tk(T_SCRAPE) })).status;
      if (st === 401) break;
      await sleep(500);
    }
    const rt = (Date.now() - r0) / 1000;
    check(st === 401 && rt <= 10, `a revoked service token stops working within 10 s (took ${rt.toFixed(1)} s, polling every 0.5 s)`);
    await db.query(`UPDATE ops.service_client SET is_active = true WHERE name = 'worker-scrape'`);
    const a0 = Date.now(); st = 401;
    while (Date.now() - a0 < 12000) {
      st = (await call('GET', '/api/worker-api/jobs?limit=1', { headers: tk(T_SCRAPE) })).status;
      if (st === 200) break;
      await sleep(500);
    }
    check(st === 200, 'and works again once it is re-activated');
  } else {
    bad('E2E_TOKEN_SCRAPE / E2E_TOKEN_MODELS not provided: service token checks skipped');
  }

  // ---- the web app served by Nest ----------------------------------------------------------------------------------------------------
  if (WEB) {
    const root = await call('GET', '/');
    check(root.status === 200 && /<html/i.test(root.text) && /no-store/.test(root.headers.get('cache-control') || ''), 'GET / is the app, Cache-Control no-store (as nginx for index.html)');
    const deep = await call('GET', '/car/vin/1HGCM82633A004352');
    check(deep.status === 200 && /<html/i.test(deep.text) && /no-store/.test(deep.headers.get('cache-control') || ''), 'a deep link falls back to index.html (SPA), no-store');
    const hashRoute = await call('GET', '/?x=1#/car/vin/1HGCM82633A004352');
    check(hashRoute.status === 200, 'a hash route URL is the app');
    const asset = await call('GET', '/assets/index-abc123.js');
    check(asset.status === 200 && /javascript/.test(asset.headers.get('content-type') || '') && asset.headers.get('cache-control') === null && !!asset.headers.get('etag'), 'a hashed asset: JavaScript, ETag, and no Cache-Control (as nginx)');
    const cfg = await call('GET', '/config.js');
    check(cfg.status === 200 && /no-store/.test(cfg.headers.get('cache-control') || ''), '/config.js is served no-store');
    const api404 = await call('GET', '/api/does/not/exist');
    check(api404.status === 404 && api404.json && api404.json.code === 'not_found' && /json/.test(api404.headers.get('content-type') || ''), '/api/** never falls back to the SPA: JSON 404');
    const apiRoot = await call('GET', '/api');
    check(apiRoot.status === 404 && apiRoot.json && apiRoot.json.code === 'not_found', '/api itself is a JSON 404');
    const head = await call('HEAD', '/');
    check(head.status === 200, 'HEAD / is 200');
    const postRoot = await call('POST', '/', { body: {} });
    check(postRoot.status === 404, 'POST / is not the SPA (404)');
  }

  // ---- the stage cookie is ignored by the LIVE API (a read: GET /api/auth/me, no database, no write) ----------------------------------
  if (LIVE) {
    const stageJwt = cookieValue(await login(U.admin));
    const lv = await call('GET', '/api/auth/me', { base: LIVE, headers: jar(stageJwt) });
    check(lv.status === 401, `the stage cookie (${COOKIE}) is ignored by the live :3001 (401)`, `status ${lv.status}`);
    // The old probe sent the stage JWT as a COOKIE under the live name, and the live API reads the Authorization header only, so it answered 401 whatever
    // the secrets were (the check proved nothing). A Bearer token is what the live API does read: it is accepted only if it was signed with the LIVE secret.
    const lv2 = await call('GET', '/api/auth/me', { base: LIVE, headers: { authorization: `Bearer ${stageJwt}` } });
    check(lv2.status === 401, 'the stage JWT as a Bearer token is not valid on the live API (signed with another secret: the two environments do not share JWT_SECRET)', `status ${lv2.status}`);
  }
}

// Two API replicas (3101 and 3102, tools/stage/api.sh): a session is portable between them, and a disable made on one is seen by the other
// within the 10 s of the contract (each replica re-reads the user every 5 s; the one that made the change at once).
async function replicaPhase(db, U, login) {
  const R2 = process.env.REPLICA_BASE;
  console.log(`-- replica phase: ${BASE} and ${R2}`);
  const tok = cookieValue(await login(U.expert));
  const on1 = await call('GET', '/api/auth/me', { headers: jar(tok) });
  const on2 = await call('GET', '/api/auth/me', { headers: jar(tok), base: R2 });
  check(on1.status === 200 && on2.status === 200 && on2.json.email === U.expert.email, 'a session started on replica 1 is accepted by replica 2 (same JWT secret, same cookie name)');
  const sup = cookieValue(await login(U.super));
  const dis = await call('PATCH', `/api/users/${U.expert.id}`, { headers: { ...jar(sup), ...CSRF }, body: { isActive: false } });
  check(dis.status === 200, 'a superadmin disables the user on replica 1');
  const now1 = await call('GET', '/api/auth/me', { headers: jar(tok) });
  check(now1.status === 401 && now1.json.code === 'account_disabled', 'replica 1 refuses the session at once');
  const t0 = Date.now(); let st = 200;
  while (Date.now() - t0 < 12000) {
    st = (await call('GET', '/api/auth/me', { headers: jar(tok), base: R2 })).status;
    if (st === 401) break;
    await sleep(500);
  }
  const took = (Date.now() - t0) / 1000;
  check(st === 401 && took <= 10, `replica 2 refuses it within 10 s (took ${took.toFixed(1)} s, polling every 0.5 s)`);
  const rid = await call('GET', '/api/auth/me', { base: R2 });
  check(rid.status === 401 && /^[0-9a-f-]{36}$/.test(rid.headers.get('x-request-id') || ''), 'replica 2 answers 401 with its own request id');
}

async function legacyPhase(db, U, login) {
  console.log(`-- legacy phase against ${BASE}: WORKER_TOKEN_LEGACY=true`);
  const tk = (t) => ({ 'x-service-token': t });
  const lg = await call('GET', '/api/worker-api/jobs?limit=1', { headers: { 'x-worker-token': T_LEGACY } });
  check(lg.status === 200 && Array.isArray(lg.json), 'with the flag on, the old shared token opens GET /api/worker-api/jobs');
  const wrong = await call('GET', '/api/worker-api/jobs?limit=1', { headers: { 'x-worker-token': 'f'.repeat(64) } });
  check(wrong.status === 401 && wrong.json.code === 'service_token_invalid', 'a wrong legacy token is still 401');
  const scoped = await call('GET', '/api/worker-api/jobs?limit=1', { headers: tk(T_SCRAPE) });
  check(scoped.status === 200, 'the scoped token keeps working next to it');
  const asUser = await call('GET', '/api/auth/me', { headers: { 'x-worker-token': T_LEGACY } });
  check(asUser.status === 401, 'the legacy token is not a browser session either');
}

main().then(
  () => { console.log(failures ? `p22-e2e (${PHASE}): ${failures} FAILED` : `p22-e2e (${PHASE}): all checks passed`); process.exit(failures ? 1 : 0); },
  (e) => { console.error(`p22-e2e: crashed: ${e && e.message ? e.message : e}`); process.exit(2); },
);

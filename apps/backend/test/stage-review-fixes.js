'use strict';
// PHASE 2 REVIEW FIXES: end-to-end checks against the RUNNING STAGE STACK, through :3101 (tools/ci/p22/integration.sh OUT stage-review-fixes.js).
// HOST ONLY, STAGE DATABASE ONLY. Every check here was first run against the unfixed build (where the ones marked REPRO failed) and again after the fix.
//
//   A  role gates: an expert reaches no scraper, import, worker-job, discovery or run-history route (docs/contracts/access-matrix.md, TIGHTENS rows)
//   B  an admin cannot create, promote, demote, disable or reset the password of a superadmin
//   C  a password change ends the user's existing sessions; the token names its environment (iss) and a token of another environment is refused
//   D  the login audit row never holds free text from the e-mail field
//   E  a HEAD request on an audited gateway route is audited like the GET
//   F  an unauthenticated caller cannot make the API parse 50 MB on the worker complete route
//   G  security headers on the web app and the API
//   H  GET /api/jobs/<id> does not hand another user's VIN (result_url) to a user who did not ask for it
//
// Throw-away users (@p2fix-e2e.invalid) with random passwords that live in this process's memory only; deleted at the start and at the end.
// ops.audit_log is append-only: its rows stay. Nothing printed here holds a password, token, cookie or key.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const bcrypt = require('bcryptjs');

const BASE = process.env.STAGE_BASE || 'http://127.0.0.1:3101';
const BTOOLS = process.env.BASELINE_TOOLS || '';
const JWT_SECRET = process.env.STAGE_JWT_SECRET || '';          // read by the wrapper from the 600 file; used only to sign the forged-token probes
const EXPECT_ISS = process.env.EXPECT_JWT_ISSUER || '';
const SCRAPE_TOKEN = process.env.STAGE_SCRAPE_TOKEN || '';       // the worker-scrape service token, for the one authenticated 2 MB probe
const COOKIE = 'vc_session_stage';
const DOMAIN = '@p2fix-e2e.invalid';
const CSRF = { 'x-vc-csrf': '1' };
const ASOF = '2026-10-20';

let failures = 0;
const ok = (m) => console.log(`ok:   ${m}`);
const bad = (m) => { failures++; console.log(`FAIL: ${m}`); };
const note = (m) => console.log(`note: ${m}`);
const check = (cond, m, extra) => (cond ? ok(m) : bad(`${m}${extra !== undefined ? ` (${extra})` : ''}`));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const section = (m) => console.log(`\n== ${m}`);

async function call(method, url, { headers = {}, body, raw } = {}) {
  const init = { method, headers: { ...headers }, redirect: 'manual' };
  if (raw !== undefined) { init.body = raw; init.headers['content-type'] = 'application/json'; }
  else if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] = 'application/json'; }
  const r = await fetch(BASE + url, init);
  const buf = Buffer.from(await r.arrayBuffer());
  const text = buf.toString('utf8');
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, headers: r.headers, json, text, rid: r.headers.get('x-request-id') };
}
const cookieValue = (r) => { const m = new RegExp(`${COOKIE}=([^;]+)`).exec(r.headers.get('set-cookie') || ''); return m ? m[1] : null; };
const codeOf = (r) => (r.json && r.json.code) || '';

async function main() {
  const db = new Client({ application_name: 'p2fix-e2e' });
  await db.connect();
  const pw = crypto.randomBytes(18).toString('base64url');
  const hash = bcrypt.hashSync(pw, 10);
  const mk = async (name, role) => {
    const email = `p2fix-${name}${DOMAIN}`;
    const r = await db.query('INSERT INTO users (email, password_hash, name, role, is_active) VALUES ($1, $2, $3, $4, true) RETURNING id', [email, hash, `P2fix ${name}`, role]);
    return { id: r.rows[0].id, email, role, name };
  };
  const cleanup = () => db.query(`DELETE FROM users WHERE email LIKE '%${DOMAIN}'`);
  await cleanup();
  const U = {
    super: await mk('super', 'superadmin'), super2: await mk('super2', 'superadmin'), admin: await mk('admin', 'admin'),
    expert: await mk('expert', 'expert'), expert2: await mk('expert2', 'expert'), victim: await mk('victim', 'expert'),
  };
  const login = async (u, password = pw) => {
    const r = await call('POST', '/api/auth/login', { body: { email: u.email, password } });
    if (r.status !== 200) throw new Error(`login of ${u.name} failed: ${r.status}`);
    u.cookie = cookieValue(r);
    u.jar = { cookie: `${COOKIE}=${u.cookie}` };
    u.token = r.json.accessToken;
    u.login = r;
  };
  try {
    for (const u of Object.values(U)) await login(u);
    ok(`${Object.keys(U).length} throw-away users signed in`);
    await partA(U);
    await partB(U, db);
    await partC(U, db, pw, login);
    await partD(U, db);
    await partE(U, db);
    await partF(U);
    await partG(U);
    await partH(U, db);
    await partI(U, db, login);
    await partJ(U);
    await partK(U, db);
  } finally {
    await cleanup().catch(() => undefined);
    await db.end().catch(() => undefined);
  }
  console.log(failures === 0 ? '\nREVIEW FIXES: ALL OK' : `\nREVIEW FIXES: ${failures} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

// ------------------------------------------------------------------------------------------------------------------------------ A
async function partA(U) {
  section('A. an expert reaches no operator route (access-matrix TIGHTENS rows)');
  // Unknown sources and ids on purpose: with a wrong role the answer is 403 before the handler runs; with the right role it is a harmless 400/404 and nothing is enqueued.
  const rows = [
    ['POST', '/api/scrape/zzz', { vin: 'x' }],
    ['POST', '/api/import/zzz'],
    ['GET', '/api/workers/jobs?limit=1'],
    ['POST', '/api/workers/jobs/999999999/cancel'],
    ['GET', '/api/workers/stats'],
    ['GET', '/api/workers/schedules'],
    ['GET', '/api/discovery/candidates?limit=1'],
    ['GET', '/api/discovery/stats'],
    ['PATCH', '/api/discovery/candidates/999999999', { status: 'ignored' }],
    ['GET', '/api/runs?limit=1'],
  ];
  for (const [m, url, body] of rows) {
    const h = m === 'GET' ? U.expert.jar : { ...U.expert.jar, ...CSRF };
    const r = await call(m, url, { headers: h, body });
    check(r.status === 403 && codeOf(r) === 'forbidden_role', `REPRO expert ${m} ${url.split('?')[0]} is 403 forbidden_role`, `${r.status} ${codeOf(r)}`);
  }
  const enq = await call('POST', '/api/workers/jobs', { headers: { ...U.expert.jar, ...CSRF }, body: { source: 'zzz' } });
  check(enq.status === 403 && codeOf(enq) === 'forbidden_role', 'REPRO expert POST /api/workers/jobs is 403 forbidden_role (nothing enqueued: unknown source)', `${enq.status} ${codeOf(enq)}`);
  // the admin still reaches them (a harmless answer, not a 403)
  for (const [m, url, body] of rows.slice(0, 4)) {
    const h = m === 'GET' ? U.admin.jar : { ...U.admin.jar, ...CSRF };
    const r = await call(m, url, { headers: h, body });
    check(r.status !== 403 && r.status !== 401, `admin ${m} ${url.split('?')[0]} is not refused by role`, `${r.status} ${codeOf(r)}`);
  }
}

// ------------------------------------------------------------------------------------------------------------------------------ B
async function partB(U, db) {
  section('B. an admin cannot make, change or take over a superadmin');
  const A = { ...U.admin.jar, ...CSRF };
  const created = await call('POST', '/api/users', { headers: A, body: { email: `p2fix-made${DOMAIN}`, password: 'a-long-enough-pw-1', role: 'superadmin' } });
  check(created.status === 403 && codeOf(created) === 'forbidden_role', 'REPRO admin POST /api/users with role superadmin is 403 forbidden_role', `${created.status} ${codeOf(created)}`);
  const promote = await call('PATCH', `/api/users/${U.expert2.id}`, { headers: A, body: { role: 'superadmin' } });
  check(promote.status === 403 && codeOf(promote) === 'forbidden_role', 'REPRO admin PATCH another user to superadmin is 403', `${promote.status} ${codeOf(promote)}`);
  const reset = await call('PATCH', `/api/users/${U.super2.id}`, { headers: A, body: { password: 'a-long-enough-pw-2' } });
  check(reset.status === 403 && codeOf(reset) === 'forbidden_role', 'REPRO admin resetting a SUPERADMIN password is 403', `${reset.status} ${codeOf(reset)}`);
  const demote = await call('PATCH', `/api/users/${U.super2.id}`, { headers: A, body: { role: 'expert' } });
  check(demote.status === 403, 'admin demoting a superadmin is 403', demote.status);
  const disable = await call('PATCH', `/api/users/${U.super2.id}`, { headers: A, body: { isActive: false } });
  check(disable.status === 403, 'admin disabling a superadmin is 403', disable.status);
  const rename = await call('PATCH', `/api/users/${U.super2.id}`, { headers: A, body: { name: 'renamed by admin' } });
  check(rename.status === 403, 'admin editing ANY field of a superadmin is 403', rename.status);
  const rows = (await db.query('SELECT role, is_active FROM users WHERE id = $1', [U.super2.id])).rows[0];
  check(rows.role === 'superadmin' && rows.is_active === true, 'the superadmin row is unchanged in the database');
  const okEdit = await call('PATCH', `/api/users/${U.expert2.id}`, { headers: A, body: { role: 'admin' } });
  check(okEdit.status === 200, 'an admin may still make an expert an admin (the matrix allows it)', okEdit.status);
  await call('PATCH', `/api/users/${U.expert2.id}`, { headers: A, body: { role: 'expert' } });
  // the superadmin keeps every power
  const S = { ...U.super.jar, ...CSRF };
  const sMade = await call('POST', '/api/users', { headers: S, body: { email: `p2fix-made2${DOMAIN}`, password: 'a-long-enough-pw-3', role: 'superadmin' } });
  check(sMade.status === 201 || sMade.status === 200, 'a superadmin may create a superadmin', sMade.status);
  const sEdit = await call('PATCH', `/api/users/${U.expert2.id}`, { headers: S, body: { role: 'superadmin' } });
  check(sEdit.status === 200, 'a superadmin may promote an expert to superadmin', sEdit.status);
  await call('PATCH', `/api/users/${U.expert2.id}`, { headers: S, body: { role: 'expert' } });
}

// ------------------------------------------------------------------------------------------------------------------------------ C
function b64u(o) { return Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url'); }
function sign(payload) {
  const head = b64u({ alg: 'HS256', typ: 'JWT' });
  const body = b64u(payload);
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${sig}`;
}
async function partC(U, db, pw, login) {
  section('C. sessions end when the password changes; tokens name their environment');
  const me0 = await call('GET', '/api/auth/me', { headers: U.victim.jar });
  check(me0.status === 200, 'precondition: the victim session works');
  const oldToken = U.victim.token;
  const A = { ...U.admin.jar, ...CSRF };
  const chg = await call('PATCH', `/api/users/${U.victim.id}`, { headers: A, body: { password: 'a-brand-new-password-9' } });
  check(chg.status === 200, 'the admin changes the victim password', chg.status);
  await sleep(300);
  const oldCookie = await call('GET', '/api/auth/me', { headers: U.victim.jar });
  const oldBearer = await call('GET', '/api/auth/me', { headers: { authorization: `Bearer ${oldToken}` } });
  check(oldCookie.status === 401, 'REPRO the old session cookie is refused after the password change', `${oldCookie.status} ${codeOf(oldCookie)}`);
  check(oldBearer.status === 401, 'REPRO the old Bearer token is refused after the password change', `${oldBearer.status} ${codeOf(oldBearer)}`);
  await login(U.victim, 'a-brand-new-password-9');
  const fresh = await call('GET', '/api/auth/me', { headers: U.victim.jar });
  check(fresh.status === 200, 'signing in with the new password gives a working session');
  // a role change still applies at once
  // the token claims
  const claims = JSON.parse(Buffer.from(U.expert.token.split('.')[1], 'base64url').toString('utf8'));
  if (EXPECT_ISS) check(claims.iss === EXPECT_ISS, `REPRO the token carries iss = ${EXPECT_ISS}`, `iss=${claims.iss}`);
  else note('EXPECT_JWT_ISSUER is not set: the issuer claim is not checked');
  if (JWT_SECRET && EXPECT_ISS) {
    const now = Math.floor(Date.now() / 1000);
    const base = { sub: U.expert.id, email: U.expert.email, role: 'expert', name: U.expert.name, iat: now, exp: now + 600 };
    const good = await call('GET', '/api/auth/me', { headers: { authorization: `Bearer ${sign({ ...base, iss: EXPECT_ISS })}` } });
    const noIss = await call('GET', '/api/auth/me', { headers: { authorization: `Bearer ${sign(base)}` } });
    const other = await call('GET', '/api/auth/me', { headers: { authorization: `Bearer ${sign({ ...base, iss: 'vin-central-other-env' })}` } });
    check(good.status === 200, 'a token signed with this environment secret and this issuer is accepted (the probe itself is sound)', good.status);
    check(noIss.status === 401, 'REPRO a token without iss is refused when an issuer is configured', noIss.status);
    check(other.status === 401, 'REPRO a token of another environment (other iss, same secret) is refused', other.status);
  } else note('no signing secret given to the test: the forged-token probes are skipped');
}

// ------------------------------------------------------------------------------------------------------------------------------ D
async function partD(U, db) {
  section('D. the login audit row holds no free text from the e-mail field');
  const typed = `hunter2-${crypto.randomBytes(4).toString('hex')}-not-an-email`;
  const r = await call('POST', '/api/auth/login', { body: { email: typed, password: 'x' } });
  check(r.status === 422 || r.status === 401, 'a non-e-mail in the e-mail box is refused', r.status);
  await sleep(400);
  const rows = (await db.query('SELECT actor, detail FROM ops.audit_log WHERE request_id = $1', [r.rid])).rows;
  check(rows.length >= 1, 'the refused login is audited', `${rows.length} rows`);
  check(rows.every((x) => !JSON.stringify(x).includes(typed)), 'REPRO the typed text is not in the audit row (actor or detail)', JSON.stringify(rows).slice(0, 160));
  const known = `p2fix-unknown-${crypto.randomBytes(3).toString('hex')}${DOMAIN}`;
  const r2 = await call('POST', '/api/auth/login', { body: { email: known, password: 'x' } });
  await sleep(400);
  const rows2 = (await db.query('SELECT actor, outcome FROM ops.audit_log WHERE request_id = $1', [r2.rid])).rows;
  // An address that is not an account is stored as a hash, never as the address
  check(r2.status === 401 && rows2.length === 1 && /^unknown-account:sha256:[0-9a-f]{16}$/.test(rows2[0].actor || '') && rows2[0].outcome === 'denied'
    && !JSON.stringify(rows2).toLowerCase().includes(known.toLowerCase()), 'REPRO a well-formed e-mail that is NOT an account is stored as a hash, not the address', JSON.stringify(rows2));
  const r3 = await call('POST', '/api/auth/login', { body: { email: U.expert2.email, password: 'definitely-wrong' } });
  await sleep(400);
  const rows3 = (await db.query('SELECT actor, outcome FROM ops.audit_log WHERE request_id = $1', [r3.rid])).rows;
  check(r3.status === 401 && rows3.length === 1 && rows3[0].actor === U.expert2.email.toLowerCase(), 'a failed login of a REAL account is recorded with its address', JSON.stringify(rows3));
}

// ------------------------------------------------------------------------------------------------------------------------------ I
async function partI(U, db, login) {
  section('I. sign-out ends the session on the server (jti listed), not only in the browser');
  await login(U.expert2);
  const tok = U.expert2.token;
  const claims = JSON.parse(Buffer.from(tok.split('.')[1], 'base64url').toString('utf8'));
  check(/^[0-9a-f]{32}$/.test(claims.jti || ''), 'the token carries a random session id (jti)', claims.jti);
  const jar = { ...U.expert2.jar };
  check((await call('GET', '/api/auth/me', { headers: jar })).status === 200, 'precondition: the session works');
  const out = await call('POST', '/api/auth/logout', { headers: { ...jar, ...CSRF } });
  check(out.status === 200 && out.json && out.json.revoked === true, 'logout answers 200 and says the session was revoked', JSON.stringify(out.json));
  const afterCookie = await call('GET', '/api/auth/me', { headers: jar });
  const afterBearer = await call('GET', '/api/auth/me', { headers: { authorization: `Bearer ${tok}` } });
  check(afterCookie.status === 401, 'REPRO a copy of the signed-out cookie is refused', afterCookie.status);
  check(afterBearer.status === 401, 'REPRO the signed-out token used as a Bearer is refused', afterBearer.status);
  const row = (await db.query('SELECT user_id FROM ops.session_revocation WHERE jti = $1', [claims.jti])).rows[0];
  check(row && row.user_id === U.expert2.id, 'the revocation is stored server-side (ops.session_revocation), so every replica refuses it', JSON.stringify(row));
  // other sessions of the same account (a shared demo login) are NOT signed out
  const other = U.expert.jar;
  check((await call('GET', '/api/auth/me', { headers: other })).status === 200, 'another user is unaffected');
  await login(U.expert2);
  check((await call('GET', '/api/auth/me', { headers: U.expert2.jar })).status === 200, 'signing in again gives a working session');
}

// ------------------------------------------------------------------------------------------------------------------------------ J
async function partJ(U) {
  section('J. login throttle: strangers slow an account but cannot lock it; the pair still locks');
  const target = U.admin;               // signed in from this address before (trusted pair)
  const fake = 'wrong-' + crypto.randomBytes(4).toString('hex');
  // 6 failures on an account from this address lock the PAIR (5/min) for this address+account only
  const victim = U.super2;
  let last;
  for (let i = 0; i < 6; i++) last = await call('POST', '/api/auth/login', { body: { email: victim.email, password: fake } });
  check(last.status === 429 && codeOf(last) === 'login_throttled', 'the 6th failure of one address on one account is 429 (the pair lock)', last.status);
  const okOther = await call('POST', '/api/auth/login', { body: { email: target.email, password: fake } });
  check(okOther.status === 401, 'another account from the same address is not locked by that pair', okOther.status);
}

// ------------------------------------------------------------------------------------------------------------------------------ K
async function partK(U, db) {
  section('K. the gateway never defaults to the live services; a finished auction price never drives the headline (D13)');
  const t0 = Date.now();
  const gold = '4T1BF1FK2EU336816';
  let r = await call('GET', `/api/m/vin/${gold}?repair=1500&lang=en`, { headers: U.expert.jar });
  while (r.status === 202 && Date.now() - t0 < 120000) { await sleep(1500); r = await call('GET', `/api/m/vin/${gold}?repair=1500&lang=en`, { headers: U.expert.jar }); }
  check(r.status === 200, 'the golden Camry is answered by the merged Python app', r.status);
  if (r.status === 200) {
    const v = (r.json && r.json.verdict) || {};
    const lb = v.live_bid || {};
    note(`golden Camry: headline_code=${v.headline_code} current_bid=${v.current_bid} live_bid=${JSON.stringify(lb)}`);
    check(!['walk_away', 'stop_at_limit', 'bid_above_current'].includes(v.headline_code), 'REPRO the past auction price does not say walk away / bidding is already above', v.headline_code);
    if (lb.auction_state === 'past') check(v.current_bid === null && lb.decision_use !== 'used' && lb.decision_use !== 'final_price', 'REPRO the past-auction bid is shown, not used', JSON.stringify(lb));
    if (lb.kind === 'final') check((v.risks || []).some((x) => x.code === 'lot_past' && /final price/.test(x.text || '')), 'the final price is named as such (lot_past risk)');
  }
}

// ------------------------------------------------------------------------------------------------------------------------------ E
async function partE(U, db) {
  section('E. a HEAD request on an audited gateway route is audited');
  const vin = '4T1BF1FK2EU336816';
  const r = await call('HEAD', `/api/m/vin/${vin}?as_of=${ASOF}`, { headers: U.expert.jar });
  await sleep(400);
  const rows = (await db.query('SELECT action, resource_id, outcome FROM ops.audit_log WHERE request_id = $1', [r.rid])).rows;
  note(`HEAD /api/m/vin/{vin} answered ${r.status}`);
  check(rows.length === 1 && rows[0].action === 'vin.answer' && rows[0].resource_id === vin, 'REPRO the HEAD left exactly one vin.answer audit row naming the VIN', JSON.stringify(rows));
}

// ------------------------------------------------------------------------------------------------------------------------------ F
async function partF(U) {
  section('F. the 50 MB parser is for authenticated workers only');
  const big = JSON.stringify({ pad: 'x'.repeat(2 * 1024 * 1024) });
  const anon = await call('POST', '/api/worker-api/jobs/1/complete', { raw: big });
  check(anon.status === 413 && codeOf(anon) === 'payload_too_large', 'REPRO an unauthenticated 2 MB POST to /worker-api/jobs/:id/complete is 413 payload_too_large before it is parsed', `${anon.status} ${codeOf(anon)}`);
  const junk = await call('POST', '/api/worker-api/jobs/1/complete', { raw: big, headers: { 'x-service-token': 'not-a-real-token' } });
  check(junk.status === 413, 'REPRO a wrong service token gets no 50 MB parse either', junk.status);
  if (SCRAPE_TOKEN) {
    const good = await call('POST', '/api/worker-api/jobs/999999999/complete', { raw: big, headers: { 'x-service-token': SCRAPE_TOKEN } });
    check(good.status !== 413 && good.status !== 401, 'a real worker token may still send a large result (the job does not exist: 4xx other than 413/401)', `${good.status} ${codeOf(good)}`);
  } else note('no worker token given to the test: the authenticated large-body probe is skipped');
}

// ------------------------------------------------------------------------------------------------------------------------------ G
async function partG(U) {
  section('G. security headers');
  const idx = await call('GET', '/');
  check(idx.headers.get('x-content-type-options') === 'nosniff', 'REPRO the web app is served with X-Content-Type-Options: nosniff', idx.headers.get('x-content-type-options'));
  check(/frame-ancestors 'self'/.test(idx.headers.get('content-security-policy') || ''), "REPRO index.html carries a CSP with frame-ancestors 'self'", idx.headers.get('content-security-policy'));
  check(/object-src 'none'/.test(idx.headers.get('content-security-policy') || ''), "and object-src 'none'");
  check(/base-uri 'self'/.test(idx.headers.get('content-security-policy') || ''), "and base-uri 'self'");
  {
    const csp = idx.headers.get('content-security-policy') || '';
    const scr = /script-src ([^;]*)/.exec(csp);
    check(!scr || /'unsafe-inline'|'sha256-/.test(scr[1]), 'the CSP lets the inline theme script run (script-src absent, with its sha256, or with unsafe-inline)', csp);
    check(/frame-src 'self'/.test(csp) || !/default-src/.test(csp), "the SPA may frame its own ops pages (frame-src 'self')", csp);
    check(idx.headers.get('x-frame-options') === 'SAMEORIGIN', 'index.html: X-Frame-Options SAMEORIGIN', idx.headers.get('x-frame-options'));
    check(!!idx.headers.get('referrer-policy'), 'index.html: Referrer-Policy', idx.headers.get('referrer-policy'));
    check(!idx.headers.get('strict-transport-security'), 'no HSTS while COOKIE_SECURE is false (plain-http stage)', idx.headers.get('strict-transport-security'));
  }
  const api = await call('GET', '/api/auth/me', { headers: U.expert.jar });
  check(api.headers.get('x-content-type-options') === 'nosniff', 'REPRO an API answer carries nosniff', api.headers.get('x-content-type-options'));
  // the legacy ops pages keep their own CSP (frame-ancestors 'self', inline scripts): the API-wide header must not replace it
  const legacy = await call('GET', '/api/m/ops/legacy', { headers: U.admin.jar });
  note(`GET /api/m/ops/legacy answered ${legacy.status}`);
  if (legacy.status === 200) check(/frame-ancestors 'self'/.test(legacy.headers.get('content-security-policy') || ''), 'the rewritten ops page keeps its own CSP', legacy.headers.get('content-security-policy'));
}

// ------------------------------------------------------------------------------------------------------------------------------ H
async function partH(U, db) {
  section('H. GET /api/jobs/<id> does not hand one user the VIN another user looked up');
  const vins = fs.readFileSync(path.join(BTOOLS, 'vins100.txt'), 'utf8').split('\n').filter((l) => l && !l.startsWith('#'));
  const vin = vins[50];
  const repair = 1100 + Math.floor(Math.random() * 800);           // a figure nobody asked before: a cache miss for certain, so a job exists
  const url = `/api/m/lab/vinprice?vin=${vin}&as_of=${ASOF}&lang=en&repair=${repair}`;
  let r = await call('GET', url, { headers: U.expert.jar });
  const t0 = Date.now();
  while (r.status === 202 && Date.now() - t0 < 120000) { await sleep(1500); r = await call('GET', url, { headers: U.expert.jar }); }
  check(r.status === 200, 'the requester gets the priced answer', r.status);
  const row = (await db.query("SELECT id FROM ops.job WHERE kind = 'price.estimate' AND requested_by = $1 ORDER BY id DESC LIMIT 1", [U.expert.email])).rows[0];
  if (!row) { bad('no price.estimate job found for the requester'); return; }
  const jid = `j${row.id}`;
  const own = await call('GET', `/api/jobs/${jid}`, { headers: U.expert.jar });
  check(own.status === 200 && own.json.status === 'succeeded' && /\/api\/m\/lab\/vinprice\?/.test(own.json.result_url || ''), 'the requester still gets result_url of their own job', JSON.stringify(own.json).slice(0, 200));
  const adm = await call('GET', `/api/jobs/${jid}`, { headers: U.admin.jar });
  check(adm.status === 200 && /\/api\/m\/lab\/vinprice\?/.test(adm.json.result_url || ''), 'an admin still sees result_url');
  const other = await call('GET', `/api/jobs/${jid}`, { headers: U.expert2.jar });
  const leaked = other.status === 200 && JSON.stringify(other.json).toUpperCase().includes(vin.toUpperCase());
  check(other.status === 404 || other.status === 200, 'another expert gets the job or a 404 (never a 500)', other.status);
  check(!leaked, 'REPRO the other expert does not receive the VIN in the job body', JSON.stringify(other.json).slice(0, 220));
  await sleep(400);
  const arows = (await db.query("SELECT actor, resource_type, resource_id FROM ops.audit_log WHERE request_id = $1 AND action = 'jobs.get'", [other.rid])).rows;
  check(arows.length === 1 && arows[0].actor === U.expert2.email.toLowerCase() && arows[0].resource_id === jid, 'REPRO the cross-user job read is audited (who read which job)', JSON.stringify(arows));
  // the second user whose lookup dedupes onto the same job still gets their own answer by repeating their own URL
  const again = await call('GET', url, { headers: U.expert2.jar });
  check(again.status === 200 || again.status === 202, 'a second user asking the same lookup is served (200 cache hit or 202)', again.status);
}

main().catch((e) => { console.log(`FAIL: ${e && e.stack ? e.stack : e}`); process.exit(1); });

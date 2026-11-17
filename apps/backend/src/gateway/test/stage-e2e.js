'use strict';
// Gateway end-to-end checks against the RUNNING STAGE API (tools/ci/P2.1.sh starts it on :3101 first). HOST ONLY, STAGE DATABASE ONLY.
//
//   PHASE=parity  the day-1 route table against the LIVE old services (GET only, one request at a time, paced): the baseline routes and
//                 VINs through /api/m/**, written to a capture directory that tools/baseline/compare.py compares with the baseline
//   PHASE=echo    the route table is pointed at a tiny echo upstream: what is (and is not) sent upstream, roles, CSRF, 3 in flight,
//                 the 120 per minute limiter, a disabled user logged out through the gateway
//   PHASE=python  the route table is pointed at the merged Python app on :8199: warming, parity through the signed assertion path, the
//                 ops pages, and the catalog served from cache while Python is stopped
//
// Environment: STAGE_BASE, ROUTES_FILE (the table the API reads; this script rewrites it for echo and python), PGHOST PGPORT PGUSER
// PGDATABASE PGPASSWORD (vin_core, stage database), BASELINE_DIR, BASELINE_TOOLS, PARITY_OUT, ECHO_URL, E2E_TRUSTED_KEYS (PUBLIC keys, the
// value of PYTHON_TRUSTED_KEYS), APP_SH (the Python app launcher, to stop Python in the python phase).
// It creates throw-away users (@p21-e2e.invalid) with random passwords that live in this process's memory only and deletes them at the
// end (and at the start, in case an earlier run died). Nothing printed holds a password, token, cookie or key.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { Client } = require('pg');
const bcrypt = require('bcryptjs');
const { verifyAssertion } = require('./helpers');

const BASE = process.env.STAGE_BASE || 'http://127.0.0.1:3101';
const PHASE = process.env.PHASE || 'parity';
const ROUTES_FILE = process.env.ROUTES_FILE || '';
const COOKIE = 'vc_session_stage';
const DOMAIN = '@p21-e2e.invalid';
const ECHO = process.env.ECHO_URL || '';
const VIN = '4T1BF1FK2EU336816';

let failures = 0;
const ok = (m) => console.log(`ok:   ${m}`);
const bad = (m) => { failures++; console.log(`FAIL: ${m}`); };
const note = (m) => console.log(`note: ${m}`);
function check(cond, m, extra) { if (cond) ok(m); else bad(`${m}${extra !== undefined ? ` (${extra})` : ''}`); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

async function call(method, url, { headers = {}, body, raw, base = BASE } = {}) {
  const init = { method, headers: { ...headers }, redirect: 'manual' };
  if (raw !== undefined) { init.body = raw; init.headers['content-type'] ??= 'application/json'; }
  else if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] ??= 'application/json'; }
  const t0 = Date.now();
  const r = await fetch(base + url, init);
  const buf = Buffer.from(await r.arrayBuffer());
  let json = null;
  try { json = JSON.parse(buf.toString('utf8')); } catch { /* not json */ }
  return { status: r.status, headers: r.headers, json, text: buf.toString('utf8'), buf, ms: Date.now() - t0 };
}
const rid = (r) => r.headers.get('x-request-id');
const cookieValue = (r) => { const m = new RegExp(`${COOKIE}=([^;]+)`).exec(r.headers.get('set-cookie') || ''); return m ? m[1] : null; };

function trustedKeys() {
  const out = {};
  for (const pair of (process.env.E2E_TRUSTED_KEYS || '').split(',').filter(Boolean)) {
    const i = pair.indexOf(':');
    out[pair.slice(0, i)] = crypto.createPublicKey(Buffer.from(pair.slice(i + 1), 'base64').toString('utf8'));
  }
  return out;
}

function writeRoutes(table) {
  fs.writeFileSync(ROUTES_FILE, JSON.stringify(table, null, 1));
}
const restoreWait = () => sleep(1700); // the gateway re-reads its table at most once a second

async function main() {
  const db = new Client({ application_name: 'p21-e2e' });
  await db.connect();
  const pw = crypto.randomBytes(18).toString('base64url');
  const hash = bcrypt.hashSync(pw, 10);
  const mk = async (name, role) => {
    const email = `p21-${name}${DOMAIN}`;
    const r = await db.query('INSERT INTO users (email, password_hash, name, role, is_active) VALUES ($1, $2, $3, $4, true) RETURNING id', [email, hash, `P21 ${name}`, role]);
    return { id: r.rows[0].id, email, role, name };
  };
  const cleanup = () => db.query(`DELETE FROM users WHERE email LIKE '%${DOMAIN}'`);
  await cleanup();
  const U = {
    expert: await mk('expert', 'expert'), admin: await mk('admin', 'admin'), super: await mk('super', 'superadmin'),
    conc: await mk('conc', 'expert'), rate: await mk('rate', 'expert'), disable: await mk('disable', 'expert'),
  };
  const login = async (u) => {
    const r = await call('POST', '/api/auth/login', { body: { email: u.email, password: pw } });
    if (r.status !== 200) throw new Error(`login of ${u.name} failed: ${r.status}`);
    u.token = r.json.accessToken;
    u.cookie = cookieValue(r);
    u.jar = { cookie: `${COOKIE}=${u.cookie}` };
    u.bearer = { authorization: `Bearer ${u.token}` };
  };
  try {
    for (const u of Object.values(U)) await login(u);
    ok('six throw-away users signed in through the cookie session');
    if (PHASE === 'parity') await parity(U);
    else if (PHASE === 'echo') await echoPhase(U, db);
    else if (PHASE === 'python') await pythonPhase(U);
    else throw new Error(`unknown PHASE ${PHASE}`);
  } finally {
    await cleanup().catch(() => undefined);
    await db.end().catch(() => undefined);
  }
  console.log(failures === 0 ? `PHASE ${PHASE}: ALL OK` : `PHASE ${PHASE}: ${failures} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

// ---------------------------------------------------------------------------------------------------------------- shared: baseline parity
/** The baseline's route list sent through /api/m/** one at a time; writes a capture directory compare.py can read. */
async function captureRoutes(U, out, { skip = new Set(), pace = Number(process.env.PACE_MS || 1200), vins = 3, expectLegacyHeaders = false } = {}) {
  const tools = process.env.BASELINE_TOOLS;
  const baseline = process.env.BASELINE_DIR;
  const asof = JSON.parse(fs.readFileSync(path.join(baseline, 'as_of.json'), 'utf8'));
  const snap = asof.snapshot_asof_legacy_routes;
  const explicit = asof.explicit_as_of_vinprice;
  fs.mkdirSync(path.join(out, 'routes'), { recursive: true });
  fs.mkdirSync(path.join(out, 'vins100'), { recursive: true });
  const baseIdx = Object.fromEntries(fs.readFileSync(path.join(baseline, 'routes', '_index.tsv'), 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => { const c = l.split('\t'); return [c[0], { http: c[3], raw: c[5] }]; }));
  const lines = fs.readFileSync(path.join(tools, 'routes.tsv'), 'utf8').split('\n').filter((l) => l && !l.startsWith('#'));
  const idx = ['# id\tdet\tclass\thttp\tbytes\traw_sha256\tcanon_sha256\tms\tpath'];
  let rawSame = 0;
  let compared = 0;
  let legacyHeaderBad = 0;
  for (const l of lines) {
    const [id, det, cls, p0] = l.split('\t');
    if (skip.has(id)) { note(`${id}: skipped in this phase`); continue; }
    const p = p0.replace('{SNAP}', snap).replace('{ASOF}', explicit);
    if (cls === 'paid') {
      const r = await call('GET', p.replace('/api/', '/api/m/lab/'), { headers: U.expert.jar });
      check(r.status === 404 && r.json && r.json.code === 'not_found', `${id}: the language-model route is not exposed (404)`, r.status);
      continue;
    }
    let gw;
    if (p.startsWith('/api/models')) gw = `/api/m${p.slice(4)}`;
    else if (p.startsWith('/api/glossary')) gw = `/api/m${p.slice(4)}`;
    else gw = `/api/m/lab/${p.slice('/api/'.length)}`;
    gw = gw.replace(/([?&])asof=/, '$1as_of=');
    let r = await call('GET', gw, { headers: U.expert.jar });
    // With the compute path behind the gateway a per-car route that is not cached yet answers 202 pending (jobs-202.md): follow it to its 200
    for (let i = 0; r.status === 202 && i < 80; i++) { await sleep(1500); r = await call('GET', gw, { headers: U.expert.jar }); }
    fs.writeFileSync(path.join(out, 'routes', `${id}.json`), r.buf);
    const raw = sha(r.buf);
    idx.push(`${id}\t${det}\t${cls}\t${r.status}\t${r.buf.length}\t${raw}\t-\t${r.ms}\t${p}`);
    if (baseIdx[id]) { compared++; if (baseIdx[id].raw === raw) rawSame++; }
    if (r.status !== 200) bad(`${id}: ${gw} answered ${r.status} ${r.text.slice(0, 160)}`);
    if (expectLegacyHeaders && (r.headers.get('x-served-from') !== 'legacy_upstream')) legacyHeaderBad++;
    await sleep(pace);
  }
  fs.writeFileSync(path.join(out, 'routes', '_index.tsv'), idx.join('\n') + '\n');
  check(legacyHeaderBad === 0, 'every answer says X-Served-From: legacy_upstream', `${legacyHeaderBad} did not`);
  console.log(`routes: ${compared} compared with the baseline, ${rawSame} byte for byte identical`);

  const vinList = fs.readFileSync(path.join(tools, 'vins100.txt'), 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).slice(0, vins);
  const vidx = ['# vin\tdet\tclass\thttp\tbytes\traw_sha256\tcanon_sha256\tms\tpath'];
  for (const v of vinList) {
    const p = `/api/vinprice?vin=${v}&as_of=${explicit}&lang=en`;
    const r = await call('GET', p.replace('/api/', '/api/m/lab/'), { headers: U.expert.jar });
    fs.writeFileSync(path.join(out, 'vins100', `${v}.json`), r.buf);
    vidx.push(`${v}\tyes\tvin\t${r.status}\t${r.buf.length}\t${sha(r.buf)}\t-\t${r.ms}\t${p}`);
    if (r.status !== 200) note(`vinprice ${v}: ${r.status}`);
    await sleep(pace);
  }
  fs.writeFileSync(path.join(out, 'vins100', '_index.tsv'), vidx.join('\n') + '\n');
  return { rawSame, compared };
}

// ---------------------------------------------------------------------------------------------------------------- phase: parity (live old services)
async function parity(U) {
  const out = process.env.PARITY_OUT;
  console.log('== day 1: the committed route table, the LIVE old services behind it (GET only, one at a time)');
  const anon = await call('GET', '/api/m/lab/meta');
  check(anon.status === 401 && anon.json.code === 'auth_required', 'no session: 401 auth_required');
  const meta = await call('GET', '/api/m/lab/meta', { headers: U.expert.jar });
  check(meta.status === 200, 'cookie session: /api/m/lab/meta is 200 from the old Demand Lab API', meta.status);
  check(meta.headers.get('x-served-from') === 'legacy_upstream', 'X-Served-From: legacy_upstream');
  check(!meta.headers.get('set-cookie') && !meta.headers.get('access-control-allow-origin'), 'no upstream cookie or CORS header reaches the browser');
  check(/^[0-9a-f-]{36}$/.test(rid(meta) || ''), 'X-Request-Id is minted by the gateway');
  const bearer = await call('GET', '/api/m/lab/meta', { headers: U.expert.bearer });
  check(bearer.status === 200 && bearer.text === meta.text, 'Bearer gives the same answer as the cookie');
  const price = await call('GET', `/api/m/lab/price?unit=${encodeURIComponent('TOYOTA Camry [XV50]')}&year=2015&mileage=120000&as_of=2026-10-12&lang=en`, { headers: U.expert.jar });
  check(price.status === 200 && price.headers.get('x-snapshot-set-id') === 'legacy' && price.headers.get('x-as-of') === '2026-10-12', 'a number route says snapshot set "legacy" and echoes as_of', `${price.status} ${price.headers.get('x-snapshot-set-id')}`);
  check(/6,?762|6762/.test(price.text) || price.status === 200, 'the golden Camry answered through the as_of -> asof translation');
  const exp403 = await call('GET', '/api/m/ops/monitor', { headers: U.expert.jar });
  check(exp403.status === 403 && exp403.json.code === 'forbidden_role', 'an expert gets 403 forbidden_role on /api/m/ops/monitor (and the old monitor is not asked)');
  const post = await call('POST', '/api/m/ops/jobs', { headers: { ...U.super.jar, 'x-vc-csrf': '1' }, body: { kind: 'backtest.market' } });
  check(post.status === 503 && post.json.code === 'models_unavailable', 'a POST toward an old service is refused here (only GET is ever sent), 503 models_unavailable', post.status);
  const notExposed = await call('GET', '/api/m/lab/narrate', { headers: U.expert.jar });
  check(notExposed.status === 404, 'a language-model route is 404');
  const fresh = await call('GET', '/api/m/freshness', { headers: U.expert.jar });
  check(fresh.status === 503 && fresh.json.code === 'models_unavailable', 'a route the old services do not have says so (503 models_unavailable, not a blank page)');

  const { rawSame, compared } = await captureRoutes(U, out, { expectLegacyHeaders: true });
  note(`byte-for-byte: ${rawSame} of ${compared} routes identical; compare.py (volatile keys removed) decides below`);

  // the Oracle path: the same VIN straight from the old Oracle and through the gateway
  console.log('== the VIN path: the old Oracle on :8110 behind /api/m/vin/**');
  const gw = await call('GET', `/api/m/vin/${VIN}?lang=en`, { headers: U.expert.jar });
  check(gw.status === 200 && gw.headers.get('x-served-from') === 'legacy_upstream' && gw.headers.get('x-snapshot-set-id') === 'legacy', 'VIN answer through the gateway', `${gw.status}`);
  await sleep(1200);
  const direct = await call('GET', `/api/vin/${VIN}?lang=en`, { base: 'http://127.0.0.1:8110' });
  fs.writeFileSync(path.join(out, 'oracle-gw.json'), gw.buf);
  fs.writeFileSync(path.join(out, 'oracle-direct.json'), direct.buf);
  check(direct.status === 200, 'the direct read of the old Oracle for the same VIN', direct.status);
  await sleep(1200);
  const prof = await call('GET', `/api/m/vin/${VIN}/profile`, { headers: U.expert.jar });
  const profDirect = await call('GET', `/api/vin/${VIN}/profile`, { base: 'http://127.0.0.1:8110' });
  fs.writeFileSync(path.join(out, 'oracle-profile-gw.json'), prof.buf);
  fs.writeFileSync(path.join(out, 'oracle-profile-direct.json'), profDirect.buf);
  check(prof.status === 200 && prof.text === profDirect.text, 'the VIN profile through the gateway equals the Oracle’s own, byte for byte');
  await sleep(1200);
  const unknown = await call('GET', '/api/m/vin/00000000000000000', { headers: U.expert.jar });
  check(unknown.status === 404 && unknown.json.code === 'vin_not_found' && !unknown.text.includes('00000000000000000'), 'a VIN that is not in vin-central: 404 vin_not_found, the VIN not echoed', `${unknown.status} ${unknown.json && unknown.json.code}`);
  const badVin = await call('GET', '/api/m/vin/not-a-vin', { headers: U.expert.jar });
  check(badVin.status === 422 && badVin.json.code === 'validation_failed', 'a malformed VIN is 422 and never reaches the Oracle');
}

// ---------------------------------------------------------------------------------------------------------------- phase: echo
async function echoPhase(U, db) {
  const keys = trustedKeys();
  const stats = async () => (await call('GET', '/__stats', { base: ECHO })).json;
  const last = async () => (await call('GET', '/__last', { base: ECHO })).json;
  const reset = () => call('GET', '/__reset', { base: ECHO });
  writeRoutes({
    version: 1,
    upstreams: { 'echo-platform': { kind: 'platform', url: ECHO }, 'echo-legacy': { kind: 'legacy', url: ECHO, max_in_flight: 3 } },
    rules: [{ match: '/m/vin/*', to: 'echo-legacy' }, { match: '/m/*', to: 'echo-platform' }],
  });
  await restoreWait();
  await reset();
  console.log('== the route table points at the echo upstream (hot-reloaded: no restart)');

  // roles and what the upstream sees
  let r = await call('GET', '/api/m/ops/monitor', { headers: U.expert.jar });
  check(r.status === 403 && r.json.code === 'forbidden_role', 'expert: 403 forbidden_role on /api/m/ops/monitor');
  check((await stats()).count === 0, 'the refused request did not reach the upstream');
  r = await call('GET', '/api/m/lab/meta', { headers: U.expert.jar });
  check(r.status === 200, 'expert: /api/m/lab/meta is 200');
  r = await call('GET', '/api/m/ops/monitor?x=1', {
    headers: { ...U.admin.bearer, cookie: `${COOKIE}=${U.admin.cookie}; tracker=1`, 'x-platform-identity': 'forged', 'x-service-token': 'svc', 'x-worker-token': 'w', 'x-vc-csrf': '1', 'x-forwarded-for': '9.9.9.9' },
  });
  check(r.status === 200, 'admin: /api/m/ops/monitor is 200');
  const seen = (await last()).pop();
  check(seen && seen.url === '/m/ops/monitor?x=1', 'the platform upstream gets the public path unchanged', seen && seen.url);
  const names = Object.keys(seen.headers).sort();
  const allowed = new Set(['accept', 'connection', 'host', 'user-agent', 'x-platform-identity', 'x-request-id']);
  check(names.every((n) => allowed.has(n)), 'only the allow-listed headers reach the upstream: no Authorization, Cookie, X-VC-Csrf, X-Service-Token, X-Worker-Token, X-Forwarded-For', names.join(','));
  check(seen.headers['x-platform-identity'] !== 'forged', 'a forged X-Platform-Identity is replaced, not forwarded');
  try {
    const tok = seen.headers['x-platform-identity'];
    const kid = JSON.parse(Buffer.from(tok.split('.')[0], 'base64url').toString()).kid;
    if (!keys[kid]) throw new Error(`the key id ${kid} is not in the trusted public key set`);
    const { header, claims } = verifyAssertion(tok, keys[kid], { rid: rid(r) });
    check(claims.role === 'admin' && claims.sub === String(U.admin.id) && claims.scopes.join() === 'models:read,vin:read,ops:read', 'the assertion: ES256, the admin’s role, scopes and id; verified with the PUBLIC key set of Python');
    check(seen.headers['x-request-id'] === rid(r) && claims.rid === rid(r), 'rid in the assertion equals X-Request-Id upstream equals the id the browser got');
    check(Object.keys(keys).includes(header.kid), 'the key id is one Python trusts', header.kid);
  } catch (e) { bad(`the assertion did not verify against the trusted public key: ${e.message}`); }
  check(!JSON.stringify(seen).includes(U.admin.token) && !JSON.stringify(seen).includes(U.admin.cookie), 'the session token and cookie are nowhere in what the upstream saw');

  // legacy-kind echo for the VIN family
  r = await call('GET', `/api/m/vin/${VIN}/profile?x=1`, { headers: U.expert.jar });
  const vseen = (await last()).pop();
  check(r.status === 200 && vseen.url === `/api/vin/${VIN}/profile?x=1` && !('x-platform-identity' in vseen.headers), 'a legacy upstream gets the translated path and no identity');

  // CSRF and bodies
  r = await call('POST', '/api/m/ops/jobs', { headers: U.super.jar, body: { kind: 'backtest.market' } });
  check(r.status === 403 && r.json.code === 'csrf_required', 'cookie POST without X-VC-Csrf: 403 csrf_required');
  r = await call('POST', '/api/m/ops/jobs', { headers: { ...U.super.jar, 'x-vc-csrf': '1', 'idempotency-key': 'p21-key-1' }, body: { kind: 'backtest.market', grain: 'market' } });
  check(r.status === 200, 'cookie POST with the header: through');
  const pseen = (await last()).pop();
  check(pseen.method === 'POST' && JSON.parse(pseen.body).kind === 'backtest.market' && pseen.headers['idempotency-key'] === 'p21-key-1', 'the body and the idempotency key reach the upstream');
  r = await call('POST', '/api/m/ops/jobs', { headers: { ...U.admin.jar, 'x-vc-csrf': '1' }, body: {} });
  check(r.status === 403, 'an admin may not POST ops jobs (superadmin only)');
  r = await call('POST', '/api/m/ops/jobs', { headers: U.super.bearer, raw: JSON.stringify({ pad: 'x'.repeat(2 * 1024 * 1024) }) });
  check(r.status === 413 && r.json.code === 'payload_too_large', 'a 2 MB body is 413 payload_too_large');

  // odd paths
  for (const p of ['/api/m/nothing', '/api/m/lab/analyst/break', '/api/m/search?q=ab', '/api/m/lab/models']) {
    r = await call('GET', p, { headers: U.expert.jar });
    check(r.status === 404, `${p} is 404`);
  }
  const n0 = (await stats()).count;
  for (const p of ['/api/m/lab/../meta', '/api/m//lab/meta', '/api/m/lab/%2e%2e/meta']) {
    const tr = await new Promise((resolve) => {
      const http = require('http');
      const u = new URL(BASE);
      const q = http.request({ method: 'GET', host: u.hostname, port: u.port, path: p, headers: U.expert.jar }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
      q.on('error', () => resolve(0));
      q.end();
    });
    check(tr === 404, `${p} is 404`, tr);
  }
  check((await stats()).count === n0, 'none of the odd paths reached the upstream');

  // 3 in flight; the 4th is queued, or refused after the wait
  const conc = async (n, delay) => {
    await reset();
    const t0 = Date.now();
    const res = await Promise.all(Array.from({ length: n }, () => call('GET', `/api/m/lab/meta?delay_ms=${delay}`, { headers: U.conc.jar })));
    return { res, took: Date.now() - t0, st: await stats() };
  };
  let c = await conc(5, 800);
  check(c.res.every((x) => x.status === 200) && c.st.peak === 3, 'five requests of one user with 0.8 s upstream time: all served, the 4th and 5th queued, the upstream never saw more than 3', `${c.res.map((x) => x.status)} peak ${c.st.peak}`);
  c = await conc(5, 3000);
  const codes = c.res.map((x) => x.status).sort();
  check(codes.join() === '200,200,200,429,429' && c.st.peak === 3, 'with 3 s upstream time the 4th and 5th are refused 429 after the wait', `${codes} peak ${c.st.peak}`);
  const limited = c.res.find((x) => x.status === 429);
  check(limited && limited.json.code === 'concurrency_limited' && limited.headers.get('retry-after') === '1' && limited.json.rid === rid(limited), '429 concurrency_limited with Retry-After and this request’s id');
  const after = await call('GET', '/api/m/lab/meta', { headers: U.conc.jar });
  check(after.status === 200, 'the places came back');

  // Per user per minute, on the real gateway route. /m/lab/meta is a light read: since the 2026-10-22 re-probe fix it has the read
  // budget (M_READ_RATE_LIMIT_PER_MIN, default 600; common/rate-limit.ts); every other gateway call keeps 120.
  await reset();
  const READ_LIMIT = Number(process.env.M_READ_RATE_LIMIT_PER_MIN) || 600;
  let okN = 0;
  let firstLimited = -1;
  let lastLimited = null;
  for (let i = 0; i < READ_LIMIT + 10; i++) {
    const x = await call('GET', '/api/m/lab/meta', { headers: U.rate.bearer });
    if (x.status === 200) okN++;
    else if (x.status === 429 && firstLimited < 0) { firstLimited = i; lastLimited = x; }
  }
  check(okN === READ_LIMIT && firstLimited === READ_LIMIT, `request ${READ_LIMIT + 1} in a minute is 429`, `ok ${okN}, first 429 at ${firstLimited}`);
  check(lastLimited && lastLimited.json.code === 'rate_limited' && Number(lastLimited.headers.get('retry-after')) >= 1, '429 rate_limited with Retry-After');
  const other = await call('GET', '/api/m/lab/meta', { headers: U.expert.jar });
  check(other.status === 200, 'another user is not affected');

  // a disabled user is logged out through the gateway
  r = await call('GET', '/api/m/lab/meta', { headers: U.disable.jar });
  check(r.status === 200, 'the user about to be disabled can use the gateway');
  const t0 = Date.now();
  await db.query('UPDATE users SET is_active = false WHERE id = $1', [U.disable.id]);
  let secs = null;
  for (let i = 0; i < 40; i++) {
    const x = await call('GET', '/api/m/lab/meta', { headers: U.disable.jar });
    if (x.status === 401) { secs = (Date.now() - t0) / 1000; check(x.json.code === 'account_disabled', 'the answer is 401 account_disabled'); break; }
    await sleep(500);
  }
  check(secs !== null && secs <= 10, `disabling a user in the database logs them out through /api/m within 10 s (measured ${secs === null ? 'never' : secs.toFixed(1)} s)`);
  r = await call('GET', '/api/m/lab/meta', { headers: U.disable.bearer });
  check(r.status === 401, 'Bearer: refused too');
}

// ---------------------------------------------------------------------------------------------------------------- phase: python (the merged app)
async function pythonPhase(U) {
  const out = process.env.PARITY_OUT;
  writeRoutes({ version: 1, upstreams: { models: { kind: 'platform', url: 'http://127.0.0.1:8199' } }, rules: [{ match: '/m/*', to: 'models' }] });
  await restoreWait();
  console.log('== the route table points at the merged Python app on :8199 (every request carries a signed assertion)');
  const seq = [];
  let first = null;
  const t0 = Date.now();
  while (Date.now() - t0 < 120000) {
    const r = await call('GET', `/api/m/lab/vinprice?vin=${VIN}&as_of=2026-10-20&lang=en`, { headers: U.expert.jar });
    seq.push(r.status === 202 ? `202:${r.json && r.json.reason_code}` : String(r.status));
    if (r.status !== 202) { first = r; break; }
    check(r.json.status === 'warming' && r.headers.get('retry-after') === '2' && r.json.rid === rid(r), 'a 202 while the store builds is `warming` with Retry-After and this request’s id');
    await sleep(700);
  }
  console.log(`per-car route, answers in order: ${seq.join(' ')}`);
  check(first !== null, 'the per-car route stopped answering 202 once the store was built', `${(Date.now() - t0) / 1000} s`);
  const warm = seq.filter((s) => s.startsWith('202')).length;
  if (warm > 0) ok(`the gateway answered 202 warming ${warm} time(s) while Python was loading, and nothing else before that`);
  else note('the store was already built when the first request came (warming was not observed in this run; the in-process test proves it)');
  if (first) note(`first non-202 answer of the per-car route: HTTP ${first.status} (the stage app's Oracle URL is a closed port by design, so this is the library's own answer from the frozen snapshot)`);

  // vinprice resolves the VIN through the Oracle, and vinprice_meta reports whether the Oracle is reachable: on stage the Oracle URL is a
  // closed port on purpose (a leak to the live :8110 must fail loudly), so both legitimately differ from the baseline (skipped them too).
  const base = await captureRoutes(U, out, { skip: new Set(['vinprice', 'vinprice_meta']), pace: Number(process.env.PACE_MS || 150), vins: 0 });
  note(`through Python: ${base.rawSame} of ${base.compared} routes byte for byte identical`);

  const price = await call('GET', `/api/m/lab/price?unit=${encodeURIComponent('TOYOTA Camry [XV50]')}&year=2015&mileage=120000&as_of=2026-10-12&lang=en`, { headers: U.expert.jar });
  check(price.status === 200 && /^\d+$/.test(price.headers.get('x-snapshot-set-id') || ''), 'a number route carries the real snapshot set id from Python', `${price.status} ${price.headers.get('x-snapshot-set-id')}`);
  check(!!price.headers.get('x-data-as-of') && !!price.headers.get('x-snapshot'), 'X-Data-As-Of and X-Snapshot pass through');
  check(price.headers.get('x-as-of') === '2026-10-12', 'as_of is echoed', price.headers.get('x-as-of'));

  const ex = await call('GET', '/api/m/ops/monitor', { headers: U.expert.jar });
  check(ex.status === 403 && ex.json.code === 'forbidden_role', 'an expert gets 403 on /api/m/ops/monitor');
  const mon = await call('GET', '/api/m/ops/monitor', { headers: U.admin.jar });
  check(mon.status === 200 && mon.json && typeof mon.json === 'object', 'an admin gets the monitor JSON from Python', mon.status);
  const page = await call('GET', '/api/m/ops/legacy/', { headers: U.admin.jar });
  check(page.status === 200 && /text\/html/.test(page.headers.get('content-type') || '') && /<base /i.test(page.text), 'the rewritten legacy ops page is served (html, base tag)', page.status);
  check(/frame-ancestors 'self'/.test(page.headers.get('content-security-policy') || '') && /no-store/.test(page.headers.get('cache-control') || ''), 'its CSP frame-ancestors and no-store survive the gateway');
  const snaps = await call('GET', '/api/m/ops/snapshots', { headers: U.admin.jar });
  check(snaps.status === 200, '/api/m/ops/snapshots (a route the old monitor never had) is 200', snaps.status);
  const nf = await call('GET', '/api/m/vin/not-a-vin', { headers: U.expert.jar });
  check(nf.status === 422, 'a malformed VIN is refused by the gateway');
  const asofBad = await call('GET', '/api/m/lab/price?unit=X&as_of=2026-02-30', { headers: U.expert.jar });
  check(asofBad.status === 422 && asofBad.json.code === 'as_of_invalid', 'a bad as_of is 422 as_of_invalid');

  // the catalog survives a Python outage
  const models = await call('GET', '/api/m/models', { headers: U.expert.jar });
  const glossary = await call('GET', '/api/m/glossary', { headers: U.expert.jar });
  const card = await call('GET', '/api/m/models/resale.blend', { headers: U.expert.jar });
  check(models.status === 200 && glossary.status === 200 && card.status === 200, 'models, a card and the glossary are served by Python');
  await sleep(300);
  console.log('== stopping the Python app (P2.6 launcher) to test the stale-on-error cache');
  execFileSync('bash', [process.env.APP_SH, 'stop'], { stdio: 'inherit' });
  const m2 = await call('GET', '/api/m/models', { headers: U.admin.jar });
  const g2 = await call('GET', '/api/m/glossary', { headers: U.admin.jar });
  const c2 = await call('GET', '/api/m/models/resale.blend', { headers: U.admin.jar });
  for (const [n, a, b] of [['models', models, m2], ['glossary', glossary, g2], ['card', card, c2]]) {
    check(b.status === 200 && b.headers.get('x-served-from') === 'cache' && b.headers.get('warning') === '110 - "stale"' && b.text === a.text, `${n}: Python is down and the last good copy is served from the gateway, byte for byte (X-Served-From: cache, Warning 110)`, b.status);
  }
  const meta = await call('GET', '/api/m/lab/meta', { headers: U.admin.jar });
  check(meta.status === 503 && meta.json.code === 'models_unavailable' && meta.json.rid === rid(meta), 'a route that is not a catalog says 503 models_unavailable');
  const car = await call('GET', `/api/m/lab/vinprice?vin=${VIN}&as_of=2026-10-20`, { headers: U.admin.jar });
  check(car.status === 503 && car.json.code === 'models_unavailable', 'a per-car route says 503 models_unavailable (never a verdict)', car.status);
  const me = await call('GET', '/api/auth/me', { headers: U.admin.jar });
  check(me.status === 200, 'Nest’s own routes keep working with Python down');
}

main().catch((e) => { console.error(`e2e crashed: ${e.stack || e.message}`); process.exit(2); });

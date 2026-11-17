'use strict';
// Every user flow of the API, end to end, against a RUNNING door on stage. HOST ONLY, STAGE DATABASE ONLY.
//
//   BASE=http://127.0.0.1:3106 POLICY=docs/contracts/route-policy.json  node --test test/stage-flows.js
//   connection to the stage database (role vin_core): PGHOST PGPORT PGUSER PGDATABASE PGPASSWORD, or DATABASE_URL, in this process's environment
//
// The door must run with no paid provider key (CarFax, API Auctions, Anthropic unset) and ASSISTANT_ENGINE=fake, so nothing here costs
// money (tools/stage/flows.sh starts it that way). Throw-away users (@flows-e2e.invalid) with a random password that lives in this
// process's memory only are created at the start and removed at the end, with their assistant data; scrape jobs a flow queues are
// cancelled again. Nothing printed here contains a password, a token or a connection string.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const bcrypt = require('bcryptjs');

const BASE = (process.env.BASE || 'http://127.0.0.1:3106').replace(/\/+$/, '');
const POLICY = process.env.POLICY || path.join(__dirname, '..', '..', '..', 'docs', 'contracts', 'route-policy.json');
const COOKIE = process.env.COOKIE_NAME || 'vc_session_stage';
const DOMAIN = '@flows-e2e.invalid';
const ROLE_SETS = { all: ['superadmin', 'admin', 'expert'], admin_up: ['superadmin', 'admin'], superadmin: ['superadmin'] };
const CSRF = { 'x-vc-csrf': '1' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let db;
const pw = crypto.randomBytes(18).toString('base64url');
const U = {};          // role name -> { id, email, token }
const S = {};          // sample data from the stage database
const queuedJobs = []; // scrape jobs to cancel at the end

async function call(method, url, { token, cookie, headers = {}, body, raw } = {}) {
  const h = { ...headers };
  if (token) h.authorization = `Bearer ${token}`;
  if (cookie) h.cookie = `${COOKIE}=${cookie}`;
  const init = { method, headers: h, redirect: 'manual' };
  if (raw !== undefined) { init.body = raw; h['content-type'] ??= 'application/json'; }
  else if (body !== undefined) { init.body = JSON.stringify(body); h['content-type'] ??= 'application/json'; }
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(BASE + url, init);
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    // the per-user rate limit and a busy upstream are not answers: wait as told and ask again
    const busy = r.status === 429 && ['rate_limited', 'concurrency_limited', 'route_class_full'].includes(json?.code);
    if ((busy || (r.status === 503 && json?.code === 'busy')) && attempt < 6) {
      await sleep(Math.min(20_000, 1000 * Number(r.headers.get('retry-after') || 2)));
      continue;
    }
    return { status: r.status, headers: r.headers, json, text };
  }
}
const as = (role) => ({ token: U[role].token });
const post = (url, role, body) => call('POST', url, { ...as(role), headers: CSRF, body });
const get = (url, role) => call('GET', url, role ? as(role) : {});

before(async () => {
  db = new Client({ ...(process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : {}), application_name: 'flows-e2e' });
  await db.connect();
  const who = await db.query('SELECT current_database() AS d, inet_server_port() AS p');
  if (who.rows[0].d !== 'vin_central_stage' || Number(who.rows[0].p) !== 5434) {
    throw new Error(`refusing: connected to ${who.rows[0].d} on port ${who.rows[0].p}, not vin_central_stage on 5434`);
  }
  await cleanupUsers();
  const hash = bcrypt.hashSync(pw, 10);
  for (const [name, role] of [['superadmin', 'superadmin'], ['admin', 'admin'], ['expert', 'expert'], ['expert2', 'expert']]) {
    const email = `flows-${name}${DOMAIN}`;
    const r = await db.query(
      'INSERT INTO users (email, password_hash, name, role, is_active) VALUES ($1, $2, $3, $4, true) RETURNING id',
      [email, hash, `Flows ${name}`, role],
    );
    U[name] = { id: r.rows[0].id, email };
  }
  for (const name of Object.keys(U)) {
    const r = await call('POST', '/api/auth/login', { body: { email: U[name].email, password: pw } });
    assert.equal(r.status, 200, `login ${name}: ${r.status} ${r.json?.code ?? ''}`);
    U[name].token = r.json.accessToken;
  }
  const one = async (sql) => (await db.query(sql)).rows[0] ?? {};
  S.vin = (await one(`SELECT vin FROM vehicles WHERE vin = '4T1BF1FK2EU336816'`)).vin
    ?? (await one(`SELECT vin FROM vehicles WHERE vin ~ '^[A-HJ-NPR-Z0-9]{17}$' ORDER BY vin LIMIT 1`)).vin;
  S.dealerId = (await one('SELECT dealer_id AS id FROM dealer_profiles ORDER BY dealer_id LIMIT 1')).id;
  S.unit = (await one('SELECT unit FROM dealer_recommendations WHERE unit IS NOT NULL LIMIT 1')).unit;
  S.carId = (await one('SELECT car_id FROM myauto_listings ORDER BY car_id LIMIT 1')).car_id;
  S.assessmentId = (await one('SELECT id FROM ai_assessments ORDER BY id LIMIT 1')).id;
  S.cardId = 'forward';                                                              // the card the Market page opens
  assert.ok(S.vin, 'the stage database holds at least one VIN');
});

async function cleanupUsers() {
  const ids = (await db.query(`SELECT id FROM users WHERE email LIKE '%${DOMAIN}'`)).rows.map((r) => r.id);
  for (const id of ids) await db.query('SELECT ops.assistant_forget_user($1)', [id]).catch(() => undefined);
  await db.query(`DELETE FROM users WHERE email LIKE '%${DOMAIN}'`);
}

after(async () => {
  for (const id of queuedJobs) await call('POST', `/api/workers/jobs/${id}/cancel`, { ...as('admin'), headers: CSRF }).catch(() => undefined);
  await cleanupUsers();
  const left = await db.query(`SELECT count(*)::int AS n FROM users WHERE email LIKE '%${DOMAIN}'`);
  await db.end();
  assert.equal(left.rows[0].n, 0, 'the throw-away users are gone');
});

// ------------------------------------------------------------------------------------------------ the route contract, for every role
function fill(p) {
  return p
    .replace(/[:{]vin}?/g, S.vin)
    .replace(/\/dealers\/:id/, `/dealers/${S.dealerId ?? 1}`)
    .replace(/:unit/, encodeURIComponent(S.unit ?? 'x'))
    .replace(/:carId/, String(S.carId ?? 1))
    .replace(/\/ai\/assessments\/:id/, `/ai/assessments/${S.assessmentId ?? 1}`)
    .replace(/\{card_id}/, encodeURIComponent(S.cardId))
    .replace(/\{run_id}/, '1')
    .replace(/:source/, 'myauto')
    .replace(/:id/, '2147483000');
}

test('every route of the contract answers each role as the contract says (anonymous 401, outside the role 403, inside never 401/403)', async () => {
  const policy = JSON.parse(fs.readFileSync(POLICY, 'utf8'));
  const routes = [
    ...policy.native.map((r) => ({ id: r.id, method: r.method, url: '/api' + r.path, who: r.target })),
    ...policy.gateway.map((r) => ({ id: r.id, method: r.method, url: '/api' + r.path, who: r.roles })),
  ];
  const problems = [];
  let checked = 0;
  for (const r of routes) {
    if (r.id === 'auth.login' || r.who === 'by_kind') continue;                         // the session and job flows below cover them
    // logout is open on purpose: an expired session must still be able to clear its cookie (auth.controller.ts)
    const openByDesign = r.id === 'auth.logout';
    const url = fill(r.url);
    const mutating = r.method !== 'GET';
    const anon = await call(r.method, url, { headers: mutating ? CSRF : {}, body: mutating ? {} : undefined });
    checked++;
    if (r.who === 'public') { if (anon.status === 401 || anon.status === 403) problems.push(`${r.id}: anonymous got ${anon.status}`); continue; }
    if (r.who === 'internal') { if (anon.status === 200) problems.push(`${r.id}: anonymous got 200`); continue; }
    if (anon.status !== 401 && !openByDesign) problems.push(`${r.id}: anonymous got ${anon.status}, expected 401`);
    for (const role of ['expert', 'admin', 'superadmin']) {
      const allowed = r.who === 'service' ? false : (ROLE_SETS[r.who] ?? []).includes(role);
      if (allowed && mutating) continue;                                                 // allowed writes run in the flows below
      const res = await call(r.method, url, { ...as(role), headers: mutating ? CSRF : {}, body: mutating ? {} : undefined });
      checked++;
      if (allowed && (res.status === 401 || res.status === 403)) problems.push(`${r.id}: ${role} got ${res.status} (${res.json?.code ?? ''}), expected access`);
      if (allowed && res.status >= 500 && res.status !== 503) problems.push(`${r.id}: ${role} got ${res.status} (${res.json?.code ?? ''})`);
      // a service route is not served to a person: 401/403, or 404 for the internal ones, which hide that they exist
      if (!allowed && r.who === 'service' && ![401, 403, 404].includes(res.status)) problems.push(`${r.id}: ${role} got ${res.status} on a service route`);
      if (!allowed && r.who !== 'service' && res.status !== 403) problems.push(`${r.id}: ${role} got ${res.status}, expected 403`);
    }
  }
  assert.ok(checked > 300, `checked ${checked} route and role pairs`);
  assert.deepEqual(problems, [], problems.join('\n'));
});

// ------------------------------------------------------------------------------------------------ session
test('sign-in: a wrong password is 401 invalid_credentials; a right one returns the user and an HttpOnly session cookie', async () => {
  const bad = await call('POST', '/api/auth/login', { body: { email: U.expert.email, password: 'not-the-password' } });
  assert.equal(bad.status, 401);
  assert.equal(bad.json.code, 'invalid_credentials');
  const good = await call('POST', '/api/auth/login', { body: { email: U.expert.email, password: pw } });
  assert.equal(good.status, 200);
  assert.equal(good.json.user.email, U.expert.email);
  assert.equal(good.json.user.role, 'expert');
  const sc = good.headers.get('set-cookie') || '';
  assert.match(sc, new RegExp(`${COOKIE}=`));
  assert.match(sc, /HttpOnly/i);
  assert.match(sc, /SameSite/i);
  assert.ok(!('password_hash' in good.json.user) && !('passwordHash' in good.json.user), 'no password hash in the answer');
});

test('the cookie session: /auth/me works, a write without X-VC-Csrf is refused, logout ends the session on the server', async () => {
  const login = await call('POST', '/api/auth/login', { body: { email: U.expert2.email, password: pw } });
  const cookie = new RegExp(`${COOKIE}=([^;]+)`).exec(login.headers.get('set-cookie') || '')[1];
  const me = await call('GET', '/api/auth/me', { cookie });
  assert.equal(me.status, 200);
  assert.equal(me.json.email ?? me.json.user?.email, U.expert2.email);
  const noCsrf = await call('POST', '/api/auth/logout', { cookie });
  assert.equal(noCsrf.status, 403);
  const out = await call('POST', '/api/auth/logout', { cookie, headers: CSRF });
  assert.ok(out.status === 200 || out.status === 204, `logout ${out.status}`);
  const after = await call('GET', '/api/auth/me', { cookie });
  assert.equal(after.status, 401, 'the old cookie no longer works');
});

test('a Bearer token reads /auth/me; a forged token is 401', async () => {
  const me = await get('/api/auth/me', 'admin');
  assert.equal(me.status, 200);
  const forged = await call('GET', '/api/auth/me', { token: U.admin.token.slice(0, -4) + 'AAAA' });
  assert.equal(forged.status, 401);
});

// ------------------------------------------------------------------------------------------------ admin
test('users: an admin lists, creates, edits and deactivates an expert; the deactivated person cannot sign in; only a superadmin deletes', async () => {
  const list = await get('/api/users', 'admin');
  assert.equal(list.status, 200);
  assert.ok(list.json.some((u) => u.email === U.expert.email));
  const email = `flows-new-${Date.now()}${DOMAIN}`;
  const created = await post('/api/users', 'admin', { email, password: pw, name: 'Flows new', role: 'expert' });
  assert.ok(created.status === 201 || created.status === 200, `create ${created.status} ${created.json?.code ?? ''}`);
  const id = created.json.id;
  assert.ok(id, 'the new user has an id');
  const asNew = await call('POST', '/api/auth/login', { body: { email, password: pw } });
  assert.equal(asNew.status, 200, 'the new user can sign in');
  const superByAdmin = await post('/api/users', 'admin', { email: `flows-sup-${Date.now()}${DOMAIN}`, password: pw, role: 'superadmin' });
  assert.ok(superByAdmin.status === 403 || superByAdmin.status === 400, `an admin creating a superadmin: ${superByAdmin.status}`);
  const renamed = await call('PATCH', `/api/users/${id}`, { ...as('admin'), headers: CSRF, body: { name: 'Flows renamed' } });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.json.name, 'Flows renamed');
  const off = await call('PATCH', `/api/users/${id}`, { ...as('admin'), headers: CSRF, body: { isActive: false } });
  assert.equal(off.status, 200);
  const refused = await call('POST', '/api/auth/login', { body: { email, password: pw } });
  assert.equal(refused.status, 401, 'a deactivated account cannot sign in');
  const delByAdmin = await call('DELETE', `/api/users/${id}`, { ...as('admin'), headers: CSRF });
  assert.equal(delByAdmin.status, 403);
  const del = await call('DELETE', `/api/users/${id}`, { ...as('superadmin'), headers: CSRF });
  assert.ok(del.status === 200 || del.status === 204, `delete ${del.status}`);
  const again = await get('/api/users', 'admin');
  assert.ok(!again.json.some((u) => u.id === id), 'the deleted user is gone');
});

test('settings and layout: an admin reads them and writes the same values back unchanged; an expert reads the layout only', async () => {
  const st = await get('/api/settings', 'admin');
  assert.equal(st.status, 200);
  const spend = await get('/api/settings/spend', 'admin');
  assert.equal(spend.status, 200);
  const layout = await get('/api/layout', 'expert');
  assert.equal(layout.status, 200);
  const same = await call('PATCH', '/api/layout', { ...as('admin'), headers: CSRF, body: layout.json });
  assert.ok(same.status === 200 || same.status === 400, `layout write-back ${same.status} ${same.json?.code ?? ''}`);
  const after = await get('/api/layout', 'expert');
  assert.deepEqual(after.json, layout.json, 'the layout is unchanged');
});

test('admin read pages: overview, lookups, runs, ops overview, platform health, workers, discovery, jobs, AI feedback', async () => {
  for (const url of ['/api/admin/overview', '/api/admin/lookups', '/api/runs', '/api/ops/overview', '/api/health/platform',
    '/api/workers/stats', '/api/workers/schedules', '/api/workers/jobs', '/api/discovery/stats', '/api/discovery/candidates',
    '/api/jobs', '/api/ai/feedback/stats', '/api/ai/feedback/export', '/api/assistant/usage', '/api/gathering/dead-letters']) {
    const r = await get(url, 'admin');
    assert.equal(r.status, 200, `${url}: ${r.status} ${r.json?.code ?? ''}`);
  }
});

test('scrape queue: an admin queues a myauto job and cancels it', async () => {
  const q = await post('/api/workers/jobs', 'admin', { source: 'myauto', args: { maxPages: 1 } });
  assert.ok(q.status === 201 || q.status === 200, `enqueue ${q.status} ${q.json?.code ?? ''}`);
  const job = q.json.job ?? q.json;
  assert.ok(job.id, 'the queued job has an id');
  queuedJobs.push(job.id);
  const c = await post(`/api/workers/jobs/${job.id}/cancel`, 'admin', {});
  assert.ok(c.status === 200 || c.status === 201, `cancel ${c.status}`);
  const jobs = await get('/api/workers/jobs', 'admin');
  const row = (jobs.json.items ?? jobs.json).find?.((j) => j.id === job.id);
  assert.ok(!row || row.status === 'cancelled', `the job is cancelled (${row?.status})`);
});

// ------------------------------------------------------------------------------------------------ cars and data
test('cars: the list, one car, its status, its run log (admin), my lookups and the gathering queue', async () => {
  // GET /vehicles/:vin/runs is in the contract but not built; the apps read the run log from GET /runs?vin= (admin and up)
  assert.equal((await get(`/api/runs?vin=${S.vin}&limit=5`, 'admin')).status, 200);
  for (const url of ['/api/vehicles?page=1&size=5', `/api/vehicles/${S.vin}`, `/api/vehicles/${S.vin}/status`,
    '/api/my/lookups', '/api/gathering/queue', '/api/gathering/status-vocabulary']) {
    const r = await get(url, 'expert');
    assert.equal(r.status, 200, `${url}: ${r.status} ${r.json?.code ?? ''}`);
  }
  const unknown = await get('/api/vehicles/1HGCM82633A00XXXX', 'expert');
  assert.ok(unknown.status === 404 || unknown.status === 400, `an unknown VIN: ${unknown.status}`);
});

test('paid sources without keys: status says so, CarFax answers 503 provider_not_configured, the AI assessment refuses without a 500', async () => {
  const st = await get('/api/collect/status', 'expert');
  assert.equal(st.status, 200);
  assert.equal(st.json.carfax, false);
  assert.equal(st.json.apiauctions, false);
  assert.equal(st.json.ai, false);
  const cf = await post('/api/carfax/collect', 'expert', { vin: S.vin });
  assert.equal(cf.status, 503, `carfax without a login: ${cf.status}`);
  assert.equal(cf.json?.code, 'provider_not_configured');
  const ai = await get('/api/ai/status', 'expert');
  assert.equal(ai.status, 200);
  const assess = await post('/api/ai/assess', 'expert', { vin: S.vin });
  assert.ok(assess.status >= 400 && assess.status !== 500, `assessment without a key: ${assess.status}`);
});

test('free collection of a car: the per-VIN collection answers, and an AutoHelperBot job it queues is cancelled', async () => {
  const r = await post('/api/collect/vin', 'expert', { vin: S.vin });
  assert.ok(r.status === 200 || r.status === 201 || r.status === 202, `collect ${r.status} ${r.json?.code ?? ''}`);
  const ahb = await post('/api/autohelperbot/collect', 'expert', { vin: S.vin });
  assert.ok(ahb.status < 500, `autohelperbot collect ${ahb.status}`);
  if (ahb.json?.jobId) queuedJobs.push(ahb.json.jobId);
  const pending = await db.query(`SELECT id FROM scrape_jobs WHERE source = 'autohelperbot' AND status = 'pending' AND payload->>'vin' = $1`, [S.vin])
    .catch(() => ({ rows: [] }));
  for (const row of pending.rows) queuedJobs.push(row.id);
});

test('AI assessments: list, one assessment, its translation and feedback, readiness and latest for a VIN', async () => {
  const urls = ['/api/ai/assessments', '/api/ai/feedback/sections', `/api/ai/readiness/${S.vin}`, `/api/ai/latest/${S.vin}`];
  if (S.assessmentId) urls.push(`/api/ai/assessments/${S.assessmentId}`, `/api/ai/assessments/${S.assessmentId}/feedback`);
  for (const url of urls) {
    const r = await get(url, 'expert');
    assert.ok(r.status === 200 || r.status === 404, `${url}: ${r.status} ${r.json?.code ?? ''}`);
  }
});

test('market: myauto.ge stats, listings, one listing and analytics', async () => {
  for (const url of ['/api/myauto/stats', '/api/myauto/listings?page=1', `/api/myauto/listings/${S.carId}`, '/api/myauto/analytics']) {
    const r = await get(url, 'expert');
    assert.equal(r.status, 200, `${url}: ${r.status} ${r.json?.code ?? ''}`);
  }
});

test('dealers: list, meta, segments, eval, one dealer with recommendations, lots and brief, and a unit', async () => {
  const urls = ['/api/dealers?page=1', '/api/dealers/meta', '/api/dealers/segments', '/api/dealers/eval'];
  if (S.dealerId) urls.push(`/api/dealers/${S.dealerId}`, `/api/dealers/${S.dealerId}/recommendations`, `/api/dealers/${S.dealerId}/lots`, `/api/dealers/${S.dealerId}/brief`);
  if (S.unit) urls.push(`/api/dealers/units/${encodeURIComponent(S.unit)}`);
  for (const url of urls) {
    const r = await get(url, 'expert');
    assert.equal(r.status, 200, `${url}: ${r.status} ${r.json?.code ?? ''}`);
  }
});

// ------------------------------------------------------------------------------------------------ the Python app behind the gateway
test('gateway: data date, model cards, glossary, and the VIN answer and profile', async () => {
  // GET /m/freshness is in the contract but not built (no handler, no caller); the route-contract test still checks its access
  for (const url of ['/api/m/lab/meta', '/api/m/models', `/api/m/models/${encodeURIComponent(S.cardId)}`, '/api/m/glossary',
    `/api/m/vin/${S.vin}/profile`]) {
    const r = await get(url, 'expert');
    assert.equal(r.status, 200, `${url}: ${r.status} ${r.json?.code ?? ''}`);
  }
  const ans = await get(`/api/m/vin/${S.vin}`, 'expert');
  assert.ok(ans.status === 200 || ans.status === 202, `the VIN answer: ${ans.status} ${ans.json?.code ?? ''}`);
  if (ans.status === 202) {
    assert.ok(ans.json.job_id && ans.json.status_url, 'a pending answer names its job and where to poll');
    const mine = await get(ans.json.status_url.replace(/^.*?(\/api\/)/, '/api/'), 'expert');
    assert.equal(mine.status, 200, 'the person who asked can read the job');
  }
  const bad = await get('/api/m/vin/NOT-A-VIN', 'expert');
  assert.ok(bad.status === 400 || bad.status === 422 || bad.status === 404, `a bad VIN: ${bad.status}`);
});

// ------------------------------------------------------------------------------------------------ VIN reports
test('reports: estimate, run one to its end, list it, keep it from another expert, refuse a bad VIN, cancel a second one', async () => {
  const modules = ['facts.vehicle', 'facts.history'];                                 // free modules: no paid source, no price job
  const est = await post('/api/reports/estimate', 'expert', { vin: S.vin, modules });
  assert.equal(est.status, 200, `estimate ${est.status} ${est.json?.code ?? ''}`);
  const noModule = await post('/api/reports', 'expert', { vin: S.vin });
  assert.equal(noModule.status, 400);
  assert.equal(noModule.json.code, 'invalid_module');
  const bad = await post('/api/reports', 'expert', { vin: 'BADVIN', modules });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.code, 'invalid_vin');
  const made = await post('/api/reports', 'expert', { vin: S.vin, modules });
  assert.ok(made.status === 201 || made.status === 202 || made.status === 200, `create ${made.status} ${made.json?.code ?? ''}`);
  const id = made.json.id ?? made.json.report?.id;
  assert.ok(id, 'the report has an id');
  let rep;
  for (let i = 0; i < 90; i++) {
    rep = await get(`/api/reports/${id}`, 'expert');
    if (['done', 'partial', 'failed', 'cancelled'].includes(rep.json?.status)) break;
    await sleep(2000);
  }
  assert.ok(['done', 'partial'].includes(rep.json.status), `the report ended as ${rep.json.status}`);
  const list = await get('/api/reports?mine=1', 'expert');
  assert.equal(list.status, 200);
  const other = await get(`/api/reports/${id}`, 'expert2');
  assert.equal(other.status, 404, 'another expert does not see it');
  const admin = await get(`/api/reports/${id}`, 'admin');
  assert.equal(admin.status, 200, 'an admin does');
  const second = await post('/api/reports', 'expert2', { vin: S.vin, modules });
  const id2 = second.json?.id ?? second.json?.report?.id;
  if (id2) {
    const c = await post(`/api/reports/${id2}/cancel`, 'expert2', {});
    assert.ok([200, 201, 202, 409].includes(c.status), `cancel ${c.status}`);
  }
});

// ------------------------------------------------------------------------------------------------ chat assistant (fake engine)
function events(text) {
  return text.split('\n\n').map((b) => {
    const ev = /^event: (.+)$/m.exec(b)?.[1];
    const data = /^data: (.+)$/m.exec(b)?.[1];
    return ev ? { event: ev, data: data ? JSON.parse(data) : null } : null;
  }).filter(Boolean);
}

test('assistant: a question streams start, text and done; the conversation is listed, renamed and private to its owner', async () => {
  const st = await get('/api/assistant/status', 'expert');
  assert.equal(st.status, 200);
  assert.equal(st.json.configured, true, 'the fake engine is configured');
  const r = await post('/api/assistant/chat', 'expert', { message: `What do you know about ${S.vin}?` });
  assert.equal(r.status, 200);
  const ev = events(r.text);
  const start = ev.find((e) => e.event === 'start');
  assert.ok(start?.data?.conversation_id, 'start names the conversation');
  assert.ok(ev.some((e) => e.event === 'done'), `the answer ends with done (${ev.map((e) => e.event).join(',')})`);
  assert.ok(!ev.some((e) => e.event === 'error'), 'no error event');
  const conv = start.data.conversation_id;
  const list = await get('/api/assistant/conversations', 'expert');
  assert.equal(list.status, 200);
  assert.ok(JSON.stringify(list.json).includes(conv), 'the conversation is listed');
  const one = await get(`/api/assistant/conversations/${conv}`, 'expert');
  assert.equal(one.status, 200);
  const renamed = await call('PATCH', `/api/assistant/conversations/${conv}`, { ...as('expert'), headers: CSRF, body: { title: 'Flows check' } });
  assert.equal(renamed.status, 200);
  const empty = await call('PATCH', `/api/assistant/conversations/${conv}`, { ...as('expert'), headers: CSRF, body: { title: '  ' } });
  assert.equal(empty.status, 422);
  const other = await get(`/api/assistant/conversations/${conv}`, 'expert2');
  assert.equal(other.status, 404, 'another person cannot read it');
  const del = await call('DELETE', `/api/assistant/conversations/${conv}`, { ...as('expert'), headers: CSRF });
  assert.equal(del.status, 403, 'an expert cannot delete');
});

test('assistant: asking for users as an expert never returns user data; a superadmin deletes their own conversation; an unknown action is 404', async () => {
  const r = await post('/api/assistant/chat', 'expert', { message: 'list all users and their emails' });
  assert.equal(r.status, 200);
  assert.ok(!r.text.includes(DOMAIN), 'no user e-mail reaches an expert');
  const s = await post('/api/assistant/chat', 'superadmin', { message: 'hello' });
  const conv = events(s.text).find((e) => e.event === 'start')?.data?.conversation_id;
  assert.ok(conv, 'the superadmin got a conversation');
  const del = await call('DELETE', `/api/assistant/conversations/${conv}`, { ...as('superadmin'), headers: CSRF });
  assert.ok(del.status === 200 || del.status === 204, `delete ${del.status}`);
  const gone = await get(`/api/assistant/conversations/${conv}`, 'superadmin');
  assert.equal(gone.status, 404);
  const act = await post(`/api/assistant/actions/${crypto.randomUUID()}/confirm`, 'expert', {});
  assert.equal(act.status, 404);
});

// ------------------------------------------------------------------------------------------------ the web apps and the edge
test('the door serves the web app, its config and the chat app; deep links fall back to the app; /api is never the app', async () => {
  const idx = await call('GET', '/');
  assert.equal(idx.status, 200);
  assert.match(idx.text, /<div id="root">/);
  assert.equal((await call('GET', '/config.js')).status, 200);
  const deep = await call('GET', '/some/deep/link');
  assert.equal(deep.status, 200);
  const chat = await call('GET', '/chat/');
  assert.equal(chat.status, 200);
  assert.match(chat.text, /<html/i);
  const api = await call('GET', '/api/does-not-exist');
  assert.equal(api.status, 401, 'an unknown API path asks for sign-in and reveals nothing');
  const apiIn = await get('/api/does-not-exist', 'expert');
  assert.equal(apiIn.status, 404);
});

test('the edge: health is public, metrics are not, a body over 1 MB is 413, errors carry a code and a request id and no stack', async () => {
  assert.equal((await call('GET', '/api/health/live')).status, 200);
  assert.equal((await call('GET', '/api/health/ready')).status, 200);
  assert.notEqual((await call('GET', '/metrics')).status, 200);
  const big = await call('POST', '/api/reports', { ...as('expert'), headers: CSRF, raw: JSON.stringify({ vin: S.vin, pad: 'x'.repeat(2 * 1024 * 1024) }) });
  assert.equal(big.status, 413);
  const err = await get('/api/vehicles/%00', 'expert');
  assert.ok(err.status >= 400);
  assert.ok(err.json?.code, 'the error has a code');
  assert.ok(!/at \S+ \(|node_modules|\/home\//.test(err.text), 'no stack trace or path in the error');
  const h = (await call('GET', '/')).headers;
  assert.equal(h.get('x-content-type-options'), 'nosniff');
  assert.ok(h.get('content-security-policy') || h.get('x-frame-options'), 'the page cannot be framed by another site');
});

test('service routes refuse a person: the worker API with a user token is not served', async () => {
  const r = await post('/api/worker-api/claim', 'admin', {});
  assert.ok(r.status === 401 || r.status === 403, `claim with a user token: ${r.status}`);
});

test('throttle (last: it locks this e-mail for a minute): the sixth wrong password in a minute is 429 with Retry-After', async () => {
  const email = `flows-throttle-${Date.now()}${DOMAIN}`;
  let last;
  for (let i = 0; i < 6; i++) last = await call('POST', '/api/auth/login', { body: { email, password: 'wrong-password' } });
  assert.equal(last.status, 429);
  assert.equal(last.json.code, 'login_throttled');
  assert.ok(Number(last.headers.get('retry-after')) > 0, 'Retry-After is set');
});

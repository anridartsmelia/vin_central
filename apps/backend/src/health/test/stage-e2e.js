'use strict';
// Health end-to-end checks against the RUNNING STAGE API (tools/ci/P2.3.sh starts it on :3141, and a second instance with
// HEALTH_READY_REQUIRES_MODELS=true on :3142, both with MODELS_URL pointing at the local models stub on :8197). HOST ONLY, STAGE DATABASE ONLY.
//
//   STAGE_BASE=http://127.0.0.1:3141 STRICT_BASE=http://127.0.0.1:3142 STUB_BASE=http://127.0.0.1:8197 API_LOG=<file> node src/health/test/stage-e2e.js
//   connection to the stage database: PGHOST PGPORT PGUSER PGDATABASE PGPASSWORD (role vin_core), set in the child's environment only.
//
// It creates throw-away users (@p23-e2e.invalid) with random passwords that live in this process's memory only and deletes them at the
// end. ops.audit_log is append-only BY DESIGN (trigger), so the audit rows this run writes stay in the stage database: they carry the
// throw-away addresses. Fixture rows (a queued job, a worker heartbeat, two run rows) are removed again. Nothing printed here contains a
// password, token or cookie.
const crypto = require('crypto');
const fs = require('fs');
const { Client } = require('pg');
const bcrypt = require('bcryptjs');

const BASE = process.env.STAGE_BASE || 'http://127.0.0.1:3141';
const STRICT = process.env.STRICT_BASE || '';
const STUB = process.env.STUB_BASE || '';
const API_LOG = process.env.API_LOG || '';
const COOKIE = 'vc_session_stage';
const DOMAIN = '@p23-e2e.invalid';
const QUEUE = 'p23test';
const WORKER = 'p23-e2e-worker';
const CSRF = { 'x-vc-csrf': '1' };

let failures = 0;
const ok = (m) => console.log(`ok:   ${m}`);
const bad = (m) => { failures++; console.log(`FAIL: ${m}`); };
const check = (cond, m, extra) => (cond ? ok(m) : bad(`${m}${extra !== undefined ? ` (${extra})` : ''}`));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, url, { headers = {}, body, base = BASE } = {}) {
  const init = { method, headers: { ...headers }, redirect: 'manual' };
  if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] = 'application/json'; }
  const r = await fetch(base + url, init);
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, headers: r.headers, json, text, rid: r.headers.get('x-request-id') };
}
const cookieValue = (r) => { const m = new RegExp(`${COOKIE}=([^;]+)`).exec(r.headers.get('set-cookie') || ''); return m ? m[1] : null; };
const jar = (t) => ({ cookie: `${COOKIE}=${t}` });

async function main() {
  const db = new Client({ application_name: 'p23-e2e' });
  await db.connect();
  const pw = crypto.randomBytes(18).toString('base64url');
  const createdPw = crypto.randomBytes(18).toString('base64url');
  const hash = bcrypt.hashSync(pw, 10);
  const mk = async (name, role) => {
    const email = `p23-${name}${DOMAIN}`;
    const r = await db.query(`INSERT INTO users (email, password_hash, name, role, is_active) VALUES ($1, $2, $3, $4, true) RETURNING id`, [email, hash, `P23 ${name}`, role]);
    return { id: r.rows[0].id, email };
  };
  const cleanupUsers = () => db.query(`DELETE FROM users WHERE email LIKE '%${DOMAIN}'`);
  const cleanupFixtures = async () => {
    await db.query(`DELETE FROM ops.job WHERE queue = $1`, [QUEUE]);
    await db.query(`DELETE FROM ops.worker_heartbeat WHERE worker = $1`, [WORKER]);
    await db.query(`DELETE FROM models.run WHERE label = 'p23-e2e'`);
  };
  await cleanupUsers();
  await cleanupFixtures();
  const U = { super: await mk('super', 'superadmin'), admin: await mk('admin', 'admin'), expert: await mk('expert', 'expert'), expert2: await mk('expert2', 'expert'), spare: await mk('spare', 'expert') };
  const login = (u, password = pw) => call('POST', '/api/auth/login', { body: { email: u.email, password } });
  const auditRows = async (rid, want = 1) => {
    for (let i = 0; i < 60; i++) {
      const r = await db.query(`SELECT request_id, actor, actor_role, action, resource_type, resource_id, outcome, ip, detail FROM ops.audit_log WHERE request_id = $1 ORDER BY id`, [rid]);
      if (r.rows.length >= want) return r.rows;
      await sleep(50);
    }
    return (await db.query(`SELECT request_id, actor, actor_role, action, resource_type, resource_id, outcome, ip, detail FROM ops.audit_log WHERE request_id = $1 ORDER BY id`, [rid])).rows;
  };
  const rid = [];
  const track = (r) => { rid.push(r.rid); return r; };
  try {
    await run(db, U, login, auditRows, track, pw, createdPw);
  } finally {
    await cleanupFixtures();
    await cleanupUsers();
    const left = await db.query(`SELECT count(*)::int AS n FROM users WHERE email LIKE '%${DOMAIN}'`);
    check(left.rows[0].n === 0, 'the throw-away users are deleted');
    const fx = await db.query(`SELECT (SELECT count(*) FROM ops.job WHERE queue = $1) + (SELECT count(*) FROM ops.worker_heartbeat WHERE worker = $2) + (SELECT count(*) FROM models.run WHERE label = 'p23-e2e') AS n`, [QUEUE, WORKER]);
    check(Number(fx.rows[0].n) === 0, 'the fixture rows are removed again');
    await db.end();
  }
}

async function run(db, U, login, auditRows, track, pw, createdPw) {
  console.log(`-- against ${BASE} (strict instance ${STRICT || 'none'}, stub ${STUB || 'none'})`);
  const realVin = (await db.query(`SELECT vin FROM vehicles ORDER BY vin LIMIT 1`)).rows[0].vin;
  const unknownVin = 'ZZZZZZZZZZZZZZZZZ';
  const before = Number((await db.query(`SELECT count(*) FROM ops.audit_log`)).rows[0].count);

  // ---- probes ------------------------------------------------------------------------------------------------------------------
  const live = await call('GET', '/api/health/live');
  check(live.status === 200 && live.json.status === 'ok', 'GET /api/health/live is 200 and public');
  const ready = await call('GET', '/api/health/ready');
  check(ready.status === 200 && ready.json.db === true && ready.json.migrations === true && ready.json.models === true && ready.json.status === 'ok' && Object.keys(ready.json).length === 4,
    'GET /api/health/ready is 200 with booleans only {status, db, migrations, models}', JSON.stringify(ready.json));
  check(!JSON.stringify(ready.json).match(/\d{3,}/), 'ready exposes no counts and no ages');

  // ---- ten mixed requests, then audit completeness -------------------------------------------------------------------------------
  const lSuper = track(await login(U.super));
  const lAdmin = track(await login(U.admin));
  const lExpert = track(await login(U.expert));
  check([lSuper, lAdmin, lExpert].every((x) => x.status === 200), 'three roles sign in');
  const sup = cookieValue(lSuper); const adm = cookieValue(lAdmin); const exp = cookieValue(lExpert);
  const bad1 = track(await login(U.spare, 'not-the-password'));
  check(bad1.status === 401, 'a wrong password is 401');
  const vinOk = track(await call('GET', `/api/vehicles/${realVin}`, { headers: jar(exp) }));
  check(vinOk.status === 200, `GET /api/vehicles/<a VIN of the stage database> is 200 (${vinOk.status})`);
  const vinNo = track(await call('GET', `/api/vehicles/${unknownVin}`, { headers: jar(exp) }));
  check(vinNo.status === 404, 'an unknown VIN is 404');
  const list = track(await call('GET', '/api/vehicles?pageSize=2', { headers: jar(exp) }));
  check(list.status === 200, 'the vehicle list (audit none) answers');
  const aiLatest = track(await call('GET', `/api/ai/latest/${realVin}`, { headers: jar(exp) }));
  const dealerOne = track(await call('GET', '/api/dealers/1', { headers: jar(exp) }));
  const dealerList = track(await call('GET', '/api/dealers?manager=someone&city=Tbilisi', { headers: jar(exp) }));
  const dealerMeta = track(await call('GET', '/api/dealers/meta', { headers: jar(exp) }));
  const expPatch = track(await call('PATCH', `/api/users/${U.expert2.id}`, { headers: { ...jar(exp), ...CSRF }, body: { name: 'nope' } }));
  check(expPatch.status === 403 && expPatch.json.code === 'forbidden_role', 'an expert cannot PATCH a user: 403 forbidden_role');
  const csrfMiss = track(await call('PATCH', `/api/users/${U.expert2.id}`, { headers: jar(adm), body: { name: 'nope' } }));
  check(csrfMiss.status === 403 && csrfMiss.json.code === 'csrf_required', 'a cookie PATCH without X-VC-Csrf is 403 csrf_required');
  const admPatch = track(await call('PATCH', `/api/users/${U.expert2.id}`, { headers: { ...jar(adm), ...CSRF }, body: { name: 'P23 renamed' } }));
  check(admPatch.status === 200, 'an admin PATCHes a user');
  const admCreate = track(await call('POST', '/api/users', { headers: { ...jar(adm), ...CSRF }, body: { email: `p23-created${DOMAIN}`, password: createdPw, name: 'P23 created', role: 'expert' } }));
  check(admCreate.status === 201, `an admin creates a user (${admCreate.status})`);
  const createdId = admCreate.json && admCreate.json.id;
  const admDel = track(await call('DELETE', `/api/users/${createdId}`, { headers: { ...jar(adm), ...CSRF } }));
  check(admDel.status === 403 && admDel.json.code === 'delete_requires_superadmin', 'an admin cannot delete: 403');
  const supDel = track(await call('DELETE', `/api/users/${createdId}`, { headers: { ...jar(sup), ...CSRF } }));
  check(supDel.status === 200, 'a superadmin deletes it');
  const out = track(await call('POST', '/api/auth/logout', { headers: { ...jar(exp), ...CSRF } }));
  check(out.status === 200, 'logout');
  const anon = track(await call('GET', '/api/vehicles'));
  check(anon.status === 401, 'no session: 401');

  const expected = [
    [lSuper, 'auth.login', 'ok'], [lAdmin, 'auth.login', 'ok'], [lExpert, 'auth.login', 'ok'], [bad1, 'auth.login', 'denied'],
    [vinOk, 'vehicles.get', 'ok'], [vinNo, 'vehicles.get', 'error'], [aiLatest, 'ai.latest', null],
    [dealerOne, 'dealers.get', null], [dealerList, 'dealers.list', null],
    [expPatch, 'users.update', 'denied'], [csrfMiss, 'users.update', 'denied'], [admPatch, 'users.update', 'ok'], [admCreate, 'users.create', 'ok'],
    [admDel, 'users.delete', 'denied'], [supDel, 'users.delete', 'ok'], [out, 'auth.logout', 'ok'],
  ];
  const byRid = new Map();
  for (const [r, action, outcome] of expected) {
    const rows = await auditRows(r.rid);
    byRid.set(r.rid, rows);
    check(rows.length >= 1 && rows[0].request_id === r.rid && rows[0].action === action && (outcome === null || rows[0].outcome === outcome),
      `audit row for ${action} (${r.status}) has request id ${r.rid.slice(0, 8)}... and outcome ${outcome ?? 'any'}`, rows.length ? `${rows[0].action}/${rows[0].outcome}` : 'no row');
  }
  const noRow = [list, dealerMeta, anon];
  for (const r of noRow) {
    await sleep(100);
    const n = (await db.query(`SELECT count(*)::int AS n FROM ops.audit_log WHERE request_id = $1`, [r.rid])).rows[0].n;
    check(n === 0, `no audit row for an unaudited request (status ${r.status})`);
  }
  const row = (r) => byRid.get(r.rid)[0];
  check(row(vinOk).resource_type === 'vin' && row(vinOk).resource_id === realVin.toUpperCase() && row(vinOk).actor === U.expert.email && row(vinOk).actor_role === 'expert', 'VIN read row: VIN, actor and role');
  check(row(vinOk).detail.route === '/api/vehicles/:vin' && row(vinOk).detail.user_id === U.expert.id, 'VIN read row: route template and user id');
  check(row(vinNo).detail.status === 404, 'unknown VIN row says 404');
  check(row(dealerOne).resource_type === 'dealer' && row(dealerOne).resource_id === '1', 'dealer row names the dealer id');
  check(row(dealerList).resource_type === 'dealer_list' && row(dealerList).detail.filters.manager === '[used]' && row(dealerList).detail.filters.city === 'Tbilisi', 'dealer list row: filter names, the staff-login filter value is never stored');
  check(row(expPatch).actor === U.expert.email && row(expPatch).detail.status === 403 && row(expPatch).resource_id === String(U.expert2.id), 'the refused PATCH is recorded against the expert with the target id');
  check(row(csrfMiss).actor === U.admin.email && row(csrfMiss).detail.identity === 'unverified_token', 'a CSRF refusal names the token claim, marked unverified');
  check(JSON.stringify(row(admCreate).detail.keys) === JSON.stringify(['email', 'password', 'name', 'role']), 'admin write row lists the KEYS sent', JSON.stringify(row(admCreate).detail.keys));
  check(row(out).actor === U.expert.email && row(out).detail.identity === 'unverified_token', 'logout row names the cookie claim');
  check(row(bad1).actor === U.spare.email && row(bad1).detail.code === 'invalid_credentials', 'failed login row: typed email and code');
  const allRows = (await db.query(`SELECT * FROM ops.audit_log WHERE id > (SELECT coalesce(max(id), 0) - 200 FROM ops.audit_log) AND actor LIKE '%${DOMAIN}'`)).rows;
  const dump = JSON.stringify(allRows);
  check(!dump.includes(pw) && !dump.includes(createdPw), 'no password appears in any audit row of this run');
  check(!dump.includes(sup) && !dump.includes(adm) && !dump.includes(exp), 'no session token appears in any audit row');
  const after = Number((await db.query(`SELECT count(*) FROM ops.audit_log`)).rows[0].count);
  check(after - before >= expected.length, `audit_log grew by ${after - before} rows for ${expected.length} audited requests`);
  const upd = await db.query(`UPDATE ops.audit_log SET actor = 'x' WHERE request_id = $1`, [lSuper.rid]).then(() => 'allowed', (e) => e.code);
  check(upd === '42501' || upd === '55000', `ops.audit_log refuses an UPDATE (${upd})`);

  // ---- the JSON request log --------------------------------------------------------------------------------------------------
  if (API_LOG && fs.existsSync(API_LOG)) {
    const lines = fs.readFileSync(API_LOG, 'utf8').split('\n').filter((l) => l.startsWith('{')).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const reqs = lines.filter((l) => l.msg === 'request');
    const find = (r) => reqs.find((l) => l.rid === r.rid);
    let missing = 0;
    for (const r of [lSuper, vinOk, vinNo, expPatch, admCreate, supDel, anon, out]) if (!find(r)) missing++;
    check(missing === 0, 'every request has a JSON log line with its request id');
    const lv = find(vinOk);
    check(lv && lv.route === '/api/vehicles/:vin' && lv.status === 200 && lv.user === U.expert.id && lv.role === 'expert' && typeof lv.ms === 'number', 'the line has route template, status, user id, role and ms', JSON.stringify(lv));
    check(find(expPatch).status === 403 && find(anon).route === '/api/vehicles' && find(anon).user === null, '403 and anonymous lines are right');
    check(!reqs.some((l) => JSON.stringify(l).includes(realVin)), 'a VIN never appears in a request log line');
    const framework = lines.filter((l) => l.msg !== 'request');
    check(framework.length > 0 && framework.every((l) => l.ts && l.level && typeof l.msg === 'string'), `Nest's own log lines are JSON too (LOG_FORMAT=json): ${framework.length} lines`);
    check(!reqs.some((l) => /api\/health\/(live|ready)/.test(l.route) && l.status === 200), 'successful probes are not logged');
  } else {
    bad('API_LOG is not set or not readable: the JSON log cannot be checked');
  }

  // ---- ops overview ------------------------------------------------------------------------------------------------------------
  const ovNo = await call('GET', '/api/ops/overview');
  check(ovNo.status === 401, 'the overview needs a session');
  const e2 = await login(U.expert2); const exp2 = cookieValue(e2);
  const ovExp2 = await call('GET', '/api/ops/overview', { headers: jar(exp2) });
  check(ovExp2.status === 403 && ovExp2.json.code === 'forbidden_role', 'an expert gets 403 forbidden_role on /api/ops/overview');
  await db.query(`INSERT INTO ops.job (kind, queue, created_at, run_after) VALUES ('p23.fixture', $1, now() - interval '30 minutes', now() - interval '30 minutes')`, [QUEUE]);
  const t0 = Date.now();
  await sleep(700);
  const ov1 = await call('GET', '/api/ops/overview', { headers: jar(adm) });
  check(ov1.status === 200 && ov1.headers.get('cache-control') === 'no-store', 'an admin reads the overview', ov1.status);
  const o = ov1.json;
  check(o.database.ok === true && typeof o.generated_at === 'string', 'overview: database ok, generated_at');
  const q = o.queues.value.find((x) => x.queue === QUEUE);
  check(q && q.queued === 1 && q.oldest_pending_s >= 1790 && q.oldest_pending_s < 3600 && q.workers_alive === 0, 'overview: the fixture queue shows 1 waiting job, oldest about 30 minutes, no worker', JSON.stringify(q));
  check(o.attention.some((a) => a.code === 'queue_without_worker' && a.severity === 'critical' && a.message.includes(QUEUE)), 'overview: a waiting job with no live worker is a critical item');
  await db.query(`INSERT INTO ops.worker_heartbeat (worker, role, host, queues, last_seen_at) VALUES ($1, 'batch', 'p23', ARRAY[$2]::text[], now())`, [WORKER, QUEUE]);
  await sleep(700);
  const ov2 = (await call('GET', '/api/ops/overview', { headers: jar(adm) })).json;
  const q2 = ov2.queues.value.find((x) => x.queue === QUEUE);
  const w = ov2.workers.value.find((x) => x.worker === WORKER);
  check(q2.workers_alive === 1 && w && w.state === 'alive' && w.age_s < 30, 'overview: a worker with a fresh heartbeat covers the queue');
  check(!ov2.attention.some((a) => a.code === 'queue_without_worker' && a.message.includes(QUEUE)) && ov2.attention.some((a) => a.code === 'queue_backlog' && a.severity === 'warn' && a.message.includes(QUEUE)), 'overview: the item becomes a backlog warning');
  check(Object.keys(w).every((k) => !['info', 'lease_token'].includes(k)), 'worker rows carry no free-form info');
  await db.query(`INSERT INTO models.run (kind, label, status, started_at, finished_at) VALUES ('derive.chain', 'p23-e2e', 'failed', now() - interval '1 hour', now() - interval '50 minutes'), ('freeze.warehouse', 'p23-e2e', 'succeeded', now() - interval '2 hours', now() - interval '110 minutes')`);
  await sleep(700);
  const ov3 = (await call('GET', '/api/ops/overview', { headers: jar(adm) })).json;
  const step = (k) => ov3.nightly.value.steps.find((x) => x.kind === k);
  check(step('derive.chain').state === 'failed' && step('freeze.warehouse').state === 'succeeded' && step('freeze.warehouse').stale === false && step('dealers.nightly').state === 'never_run', 'overview: nightly step states come from models.run (failed, succeeded, never_run)');
  check(ov3.attention.some((a) => a.code === 'nightly_step_failed' && a.message.includes('derive.chain')), 'overview: a failed nightly step is an item');
  const sv = ov3.serving.value.serving;
  check(sv && Number.isInteger(sv.snapshot_set_id) && (sv.data_age_days === null || Number.isInteger(sv.data_age_days)) && typeof sv.promoted_at === 'string', 'overview: the serving snapshot set with its promotion time and data age', JSON.stringify(sv));
  check(ov3.backup.configured === true && /\.dump$/.test(ov3.backup.file) && Number.isFinite(ov3.backup.age_s) && !String(ov3.backup.file).includes('/'), 'overview: the newest backup (name and age, no path)', JSON.stringify(ov3.backup));
  check(ov3.audit.value.rows_24h >= expected.length && ov3.audit.value.written_by_this_process >= expected.length && ov3.audit.value.failed_by_this_process === 0, 'overview: audit counters', JSON.stringify(ov3.audit.value));
  check(ov3.models.configured === true && ov3.models.ready === true && ov3.models.state === 'ready', 'overview: the models service is ready (stub)');
  check(Date.now() - t0 < 30000, 'the overview answered inside the test budget');

  // ---- platform health -----------------------------------------------------------------------------------------------------------
  const plat = await call('GET', '/api/health/platform', { headers: jar(adm) });
  check(plat.status === 200 && ['ok', 'degraded'].includes(plat.json.status) && plat.json.migrations.current === true && plat.json.ready.models === true, 'platform health for an admin: migrations current, models ready', plat.json && plat.json.status);
  check(Array.isArray(plat.json.checks) && plat.json.checks.some((c) => c.name === 'database' && c.ok) && plat.json.checks.some((c) => c.name === 'migrations' && c.ok), 'platform health lists its checks');
  const platExp = await call('GET', '/api/health/platform', { headers: jar(exp2) });
  check(platExp.status === 403, 'platform health is refused to an expert');
  check(plat.json.migrations.contracts.ops.have >= plat.json.migrations.contracts.ops.need, 'platform health: contract versions');

  // ---- metrics -------------------------------------------------------------------------------------------------------------------
  const mt = await call('GET', '/metrics');
  check(mt.status === 200 && /^text\/plain; version=0\.0\.4/.test(mt.headers.get('content-type')), 'GET /metrics answers Prometheus text on the service port');
  check(/^vc_http_requests_total\{method="GET",route="\/api\/vehicles\/:vin",status="200"\} [1-9]\d*$/m.test(mt.text) && /^vc_http_requests_total\{method="GET",route="\/api\/vehicles\/:vin",status="404"\} [1-9]/m.test(mt.text), 'metrics: request counters by route template and status');
  check(new RegExp(`^vc_jobs_queued\\{queue="${QUEUE}"\\} 1$`, 'm').test(mt.text) && /^vc_db_up 1$/m.test(mt.text) && /^vc_models_ready 1$/m.test(mt.text) && /^vc_backup_age_seconds \d+/m.test(mt.text), 'metrics: queue depth, database, models and backup gauges');
  check(!mt.text.includes(realVin) && !mt.text.includes(DOMAIN), 'metrics carry no VIN and no email');
  const mtp = await call('GET', '/metrics', { headers: { 'x-forwarded-for': '203.0.113.5' } });
  check(mtp.status === 404, 'a /metrics request that came through a proxy looks like an unknown route');
  const apiMetrics = await call('GET', '/api/metrics', { headers: jar(adm) });
  check(apiMetrics.status === 404, 'there is no /api/metrics');

  // ---- models flip -----------------------------------------------------------------------------------------------------------------
  if (STUB) {
    await call('POST', '/__set/loading', { base: STUB });
    await sleep(900);
    const lenient = await call('GET', '/api/health/ready');
    check(lenient.status === 200 && lenient.json.status === 'degraded' && lenient.json.models === false, 'models loading: ready stays 200 (degraded) by default', JSON.stringify(lenient.json));
    const platDeg = (await call('GET', '/api/health/platform', { headers: jar(adm) })).json;
    check(platDeg.status === 'degraded' && platDeg.attention.some((a) => a.code === 'models_not_ready'), 'models loading: platform health is degraded with an item');
    const ovDeg = await call('GET', '/api/ops/overview', { headers: jar(adm) });
    check(ovDeg.status === 200 && ovDeg.json.models.ready === false && ovDeg.json.models.state === 'loading' && ovDeg.json.models.reason === 'store_loading', 'models loading: the overview still answers (it does not need Python) and says why');
    if (STRICT) {
      const strict = await call('GET', '/api/health/ready', { base: STRICT });
      check(strict.status === 503 && strict.json.status === 'degraded' && strict.json.models === false && strict.json.db === true, 'HEALTH_READY_REQUIRES_MODELS=true: ready flips to 503 when the models service is not ready', JSON.stringify(strict.json));
      const live2 = await call('GET', '/api/health/live', { base: STRICT });
      check(live2.status === 200, 'the same instance is still live');
    }
    await call('POST', '/__set/down', { base: STUB });
    await sleep(900);
    const down = await call('GET', '/api/health/ready');
    check(down.status === 200 && down.json.models === false, 'models unreachable (stub closes connections): ready still 200 by default');
    if (STRICT) check((await call('GET', '/api/health/ready', { base: STRICT })).status === 503, 'models unreachable: the strict instance is 503');
    await call('POST', '/__set/ready', { base: STUB });
    await sleep(900);
    const back = await call('GET', '/api/health/ready');
    check(back.status === 200 && back.json.status === 'ok' && back.json.models === true, 'models ready again: ready is ok');
    if (STRICT) check((await call('GET', '/api/health/ready', { base: STRICT })).status === 200, 'models ready again: the strict instance is 200');
  } else {
    bad('STUB_BASE is not set: the models flip cannot be checked');
  }

  // ---- cost of the audit row: recorded, not a target (the same session, 60 sequential requests each) -----------------------------------------
  const bench = async (url) => {
    const t = [];
    for (let i = 0; i < 60; i++) {
      const s = process.hrtime.bigint();
      const r = await call('GET', url, { headers: jar(exp2) });
      if (r.status !== 200) return null;
      t.push(Number(process.hrtime.bigint() - s) / 1e6);
    }
    t.sort((a, b) => a - b);
    return { p50: t[30].toFixed(1), p95: t[56].toFixed(1) };
  };
  const audited = await bench(`/api/vehicles/${realVin}`);
  const plain = await bench('/api/vehicles?pageSize=1');
  console.log(`info: GET /api/vehicles/:vin (one audit row, written before the answer)  p50 ${audited && audited.p50} ms  p95 ${audited && audited.p95} ms`);
  console.log(`info: GET /api/vehicles?pageSize=1 (not audited)                          p50 ${plain && plain.p50} ms  p95 ${plain && plain.p95} ms`);
  check(audited && Number(audited.p95) < 1000, 'an audited read stays under 1 s at p95 on the stage database');

  // ---- a locked login writes one row, last (it locks this address and email for a while) --------------------------------------------------
  const tl = [];
  // a fresh address+email pair (an email that does not exist counts failures like any other), so the counts start at zero
  const lockEmail = { email: `p23-lock${DOMAIN}` };
  for (let i = 0; i < 9; i++) tl.push(await login(lockEmail, `wrong-${i}`));
  check(tl.slice(0, 5).every((r) => r.status === 401) && tl.slice(5).every((r) => r.status === 429 && r.json.code === 'login_throttled'), 'five bad logins are 401 and the rest 429 login_throttled', tl.map((r) => r.status).join(' '));
  await sleep(300);
  const thr = await db.query(`SELECT detail->>'code' AS code, count(*)::int AS n FROM ops.audit_log WHERE request_id = ANY ($1) GROUP BY 1`, [tl.map((r) => r.rid)]);
  const n = Object.fromEntries(thr.rows.map((r) => [r.code, r.n]));
  check(n.invalid_credentials === 5 && n.login_throttled === 1, 'a lock is written once however often it is hit: 5 failure rows and 1 login_throttled row', JSON.stringify(n));
  const thrRow = (await db.query(`SELECT detail FROM ops.audit_log WHERE request_id = $1`, [tl[5].rid])).rows[0];
  check(thrRow && thrRow.detail.code === 'login_throttled', 'the single throttle row belongs to the first locked attempt');
}

main().then(
  () => {
    console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
    process.exit(failures ? 1 : 0);
  },
  (e) => {
    console.log(`FAIL: ${e && e.stack ? e.stack.split('\n').slice(0, 4).join(' | ') : e}`);
    process.exit(1);
  },
);

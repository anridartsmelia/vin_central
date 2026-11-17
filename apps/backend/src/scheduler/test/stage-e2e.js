'use strict';
// Scheduler end-to-end checks against RUNNING stage API replicas (tools/ci/P2.4.sh starts them with tools/ci/p24/api.sh). HOST ONLY.
// They run on a SCRATCH database of the stage cluster (P24_DB, a copy of vin_central_stage), never on vin_central_stage itself.
//
//   PHASE=api   one replica on :3101 with the scheduler OFF (the stage default): the job status API, the worker API (capability filter,
//               lease, heartbeat, release, cancel, scoped tokens), and proof that nothing scheduled runs.
//   PHASE=sched two replicas, :3101 and :3102, BOTH with the scheduler enabled: one leader, a pipeline that starts once per slot, a
// real vinworker (dry run) killed mid-job whose job is requeued after the lease and completes once, failover of
//               the leader, the demo hold.
//
// Environment: P24_DB, STAGE_BASE (3101), REPLICA_BASE (3102, sched), E2E_TOKEN_SCRAPE (the worker-scrape service token), P24_API_SH,
// P24_RUN_DIR, P24_LOG_DIR, P24_CTX, and for the worker: P24_PYTHON, P24_SCRAPERS. Passwords are read by the test helper from the mode-600
// env file in this process only. Nothing printed contains a password, token, cookie or key.
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { spawn, spawnSync } = require('child_process');
const bcrypt = require('bcryptjs');
const { connectAs, passwordFor, HOST, PORT, sleep } = require(path.join(__dirname, '..', '..', 'platform-db', 'test', 'helpers'));

const DB = process.env.P24_DB;
const PHASE = process.env.PHASE || 'api';
const B1 = process.env.STAGE_BASE || 'http://127.0.0.1:3101';
const B2 = process.env.REPLICA_BASE || 'http://127.0.0.1:3102';
const T_SCRAPE = process.env.E2E_TOKEN_SCRAPE || '';
const COOKIE = 'vc_session_stage';
const DOMAIN = '@p24-e2e.invalid';
const CSRF = { 'x-vc-csrf': '1' };
const RUN_DIR = process.env.P24_RUN_DIR;
const LOG_DIR = process.env.P24_LOG_DIR;

let failures = 0;
const ok = (m) => console.log(`ok:   ${m}`);
const bad = (m) => { failures++; console.log(`FAIL: ${m}`); };
const check = (cond, m, extra) => (cond ? ok(m) : bad(`${m}${extra !== undefined ? ` (${typeof extra === 'string' ? extra : JSON.stringify(extra)})` : ''}`));

async function call(method, url, { headers = {}, body, base = B1 } = {}) {
  const init = { method, headers: { ...headers }, redirect: 'manual' };
  if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] = 'application/json'; }
  const r = await fetch(base + url, init);
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, headers: r.headers, json, text };
}
const jar = (t) => ({ cookie: `${COOKIE}=${t}` });
const cookieValue = (r) => { const m = new RegExp(`${COOKIE}=([^;]+)`).exec(r.headers.get('set-cookie') || ''); return m ? m[1] : null; };
const svc = (token, extra = {}) => ({ 'x-service-token': token, ...extra });
const okS = (r) => r.status === 200 || r.status === 201; // the old worker routes answer 201 (Nest's default for POST), the new ones 200

// the job-status schema, written out (docs/contracts/schemas/job-status.schema.json): additionalProperties false
const STATUS_KEYS = ['id', 'kind', 'queue', 'status', 'dead_letter', 'skipped', 'attempts', 'max_attempts', 'created_at', 'started_at', 'finished_at', 'eta_s', 'queue_position', 'progress', 'result_url', 'error', 'requested_by', 'rid'];
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
function schemaProblems(j) {
  const p = [];
  for (const k of Object.keys(j)) if (!STATUS_KEYS.includes(k)) p.push(`unexpected property ${k}`);
  for (const k of ['id', 'kind', 'status', 'created_at', 'attempts', 'rid']) if (!(k in j)) p.push(`missing ${k}`);
  if (!/^[js][0-9]{1,18}$/.test(j.id || '')) p.push('id pattern');
  if (!/^[a-z][a-z0-9_.]{2,47}$/.test(j.kind || '')) p.push('kind pattern');
  if ('queue' in j && !['estimate', 'batch', 'gpu', 'scrape'].includes(j.queue)) p.push('queue enum');
  if (!['pending', 'running', 'succeeded', 'failed', 'cancelled'].includes(j.status)) p.push('status enum');
  if (!ISO.test(j.created_at || '')) p.push('created_at');
  for (const k of ['started_at', 'finished_at']) if (j[k] !== null && j[k] !== undefined && !ISO.test(j[k])) p.push(k);
  if (!/^[A-Za-z0-9-]{8,64}$/.test(j.rid || '')) p.push('rid pattern');
  if (j.status === 'failed' && !(j.error && typeof j.error === 'object')) p.push('failed needs an error');
  if (j.status === 'succeeded' && !j.finished_at) p.push('succeeded needs finished_at');
  if (j.error) {
    if (!['lease_expired', 'fit_failed', 'store_unavailable', 'cancelled_by_admin', 'promote_gate_failed', 'pointer_moved', 'internal_error'].includes(j.error.code)) p.push('error.code enum');
    if (typeof j.error.message !== 'string') p.push('error.message');
  }
  if (j.progress) for (const k of Object.keys(j.progress)) if (!['fraction', 'step'].includes(k)) p.push(`progress.${k}`);
  return p;
}

async function users(db) {
  const pw = crypto.randomBytes(18).toString('base64url');
  const hash = bcrypt.hashSync(pw, 10);
  const mk = async (name, role) => {
    const r = await db.query(`INSERT INTO users (email, password_hash, name, role, is_active) VALUES ($1, $2, $3, $4, true) RETURNING id`, [`p24-${name}${DOMAIN}`, hash, `P24 ${name}`, role]);
    return { id: r.rows[0].id, email: `p24-${name}${DOMAIN}` };
  };
  await db.query(`DELETE FROM users WHERE email LIKE '%${DOMAIN}'`);
  const U = { admin: await mk('admin', 'admin'), super: await mk('super', 'superadmin'), expertA: await mk('expert-a', 'expert'), expertB: await mk('expert-b', 'expert') };
  const login = async (u, base = B1) => {
    const r = await call('POST', '/api/auth/login', { body: { email: u.email, password: pw }, base });
    if (r.status !== 200) throw new Error(`login of ${u.email} failed: ${r.status}`);
    return cookieValue(r);
  };
  return { U, login };
}

// ======================================================================================================================================
async function apiPhase(db) {
  console.log(`-- api phase against ${B1} (scheduler OFF)`);
  const { U, login } = await users(db);
  const adm = jar(await login(U.admin));
  const sup = jar(await login(U.super));
  const exA = jar(await login(U.expertA));
  const exB = jar(await login(U.expertB));
  const post = (url, headers, body) => call('POST', url, { headers: { ...headers, ...CSRF }, body });

  // ---- the scheduler is off by default on stage ------------------------------------------------------------------------------
  await db.query('DELETE FROM ops.scheduler_state'); // the scratch database may carry rows of the database tests that ran before this phase
  const lead0 = await db.query(`SELECT count(*)::int AS n FROM ops.scheduler_state WHERE name = 'leader'`);
  check(lead0.rows[0].n === 0, 'scheduler OFF (stage default): no instance has written a leader row');
  const holders0 = await db.query(`SELECT count(*)::int AS n FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid WHERE l.locktype = 'advisory' AND l.granted AND a.application_name = 'vin-scheduler-leader'`);
  check(holders0.rows[0].n === 0, 'scheduler OFF: nobody holds the leader lock');
  const log1 = fs.readFileSync(path.join(LOG_DIR, 'api-3101.log'), 'utf8');
  check(/Scheduled jobs disabled in this instance/.test(log1) && /SCHEDULER_ENABLED=false: this instance never takes the scheduler lock/.test(log1), 'the API log says the scheduler is disabled');

  // ---- GET /api/jobs/:id ------------------------------------------------------------------------------------------------------
  console.log('-- the job status API');
  const noauth = await call('GET', '/api/jobs/s1');
  check(noauth.status === 401 && noauth.json.code === 'auth_required', 'no session: 401 auth_required');
  for (const id of ['s999999', 'j999999', '12', 'x5', 's', 's-1', 'j1; drop table users']) {
    const r = await call('GET', `/api/jobs/${encodeURIComponent(id)}`, { headers: adm });
    check(r.status === 404 && r.json.code === 'job_not_found' && r.json.rid === r.headers.get('x-request-id'), `GET /api/jobs/${id.slice(0, 12)} is 404 job_not_found with the request id`);
  }
  // An expert no longer starts a collect (review: access-matrix workers.jobs_enqueue is admin and above). The admin does; the job is then handed to
  // expert A as its requester by a direct row update, so that the visibility rules for a REQUESTER who is an expert are still tested below.
  const deny = await post('/api/workers/jobs', exA, { source: 'myauto', args: {} });
  check(deny.status === 403 && deny.json.code === 'forbidden_role', 'an expert cannot start a collect any more (403 forbidden_role)');
  const first = await post('/api/workers/jobs', adm, { source: 'myauto', args: { maxPages: 1 } });
  check(first.status === 201 && first.json.enqueued === true && first.json.job.id > 0, 'an admin starts a myauto collect', first.json);
  const myauto = first.json.job.id;
  await db.query('UPDATE public.scrape_jobs SET requested_by = $1 WHERE id = $2', [U.expertA.email, myauto]);
  const dup = await post('/api/workers/jobs', sup, { source: 'myauto', args: {} });
  check(dup.json.enqueued === false && dup.json.job.id === myauto, 'a second admin gets the SAME live job (one live job per source)');
  const a = await call('GET', `/api/jobs/s${myauto}`, { headers: exA });
  check(a.status === 200 && schemaProblems(a.json).length === 0, 'the requester reads the job and the body fits job-status.schema.json', schemaProblems(a.json || {}));
  check(a.json.id === `s${myauto}` && a.json.kind === 'scrape.myauto' && a.json.queue === 'scrape' && a.json.status === 'pending' && a.json.attempts === 0 && a.json.max_attempts === 3 && a.json.dead_letter === false,
    'status pending (the database says queued), attempts 0 of 3, not a dead letter');
  check(a.json.queue_position === 1 && a.json.error === null && a.json.requested_by === null && a.json.result_url === null, 'queue position 1, no error, requested_by hidden from an expert', a.json);
  check(a.json.rid === a.headers.get('x-request-id'), 'the body carries the request id');
  check(!/lease|token/i.test(a.text), 'no lease or token appears in the body');
  const bRead = await call('GET', `/api/jobs/s${myauto}`, { headers: exB });
  check(bRead.status === 404 && bRead.json.code === 'job_not_found', 'another expert (not the requester) gets 404, not 403: ids cannot be probed');
  const adRead = await call('GET', `/api/jobs/s${myauto}`, { headers: adm });
  check(adRead.status === 200 && adRead.json.requested_by === U.expertA.email, 'an admin reads it and sees who requested it');

  const list403 = await call('GET', '/api/jobs', { headers: exA });
  check(list403.status === 403 && list403.json.code === 'forbidden_role', 'the list is admin and above: an expert gets 403 forbidden_role');
  const list = await call('GET', '/api/jobs?status=pending&limit=5', { headers: adm });
  check(list.status === 200 && Array.isArray(list.json.items) && list.json.items.some((i) => i.id === `s${myauto}`) && list.json.items.every((i) => schemaProblems(i).length === 0 && i.status === 'pending'), 'an admin lists pending jobs, every item fits the schema');
  check(!/lease|token/i.test(list.text), 'the list shows no lease or token either');
  const badStatus = await call('GET', '/api/jobs?status=bogus', { headers: adm });
  check(badStatus.status === 422 && badStatus.json.code === 'validation_failed', 'an unknown status filter is 422 validation_failed');
  const oldExpert = await call('GET', '/api/workers/jobs?limit=3', { headers: exA });
  check(oldExpert.status === 403 && oldExpert.json.code === 'forbidden_role', 'the old GET /api/workers/jobs is admin and above: an expert gets 403');
  const old = await call('GET', '/api/workers/jobs?limit=3', { headers: adm });
  check(old.status === 200 && Array.isArray(old.json) && old.json.length > 0 && !/lease|dedupe|capabilit/i.test(old.text), 'the old GET /api/workers/jobs keeps its shape and does not leak lease fields');

  // a price job (ops.job) is shared but owner-only (2026-10-21): readable by admin, the requester, a user handed it in a 202, or a user
  // with an audited read of its VIN; anyone else gets 404
  const core = db;
  const ins = async (kind, queue, key, payload, maxAttempts = 3) => (await core.query(`SELECT job_id FROM ops.enqueue($1, $2, $3::jsonb, $4, '{}'::text[], 0, $5, NULL, $6, NULL)`, [kind, queue, JSON.stringify(payload), key, maxAttempts, 'p24-e2e-requester@p24-e2e.invalid'])).rows[0].job_id;
  const priceVin = (await core.query(`SELECT vin FROM vehicles WHERE vin ~ '^[A-HJ-NPR-Z0-9]{17}$' ORDER BY vin LIMIT 1`)).rows[0]?.vin ?? '1HGCM82633A004352';
  const priceId = await ins('price.estimate', 'estimate', 'p24:e2e:price', { result_url: `/api/m/lab/vinprice?vin=${priceVin}&as_of=2026-10-20`, inputs: { car: { vin: priceVin } } });
  const pNo = await call('GET', `/api/jobs/j${priceId}`, { headers: exB });
  check(pNo.status === 404 && pNo.json.code === 'job_not_found', 'a price.* job of another user is 404 for an expert who never asked for that car', pNo.json);
  const readVin = await call('GET', `/api/vehicles/${priceVin}`, { headers: exB }); // an audited read of the VIN (route class vin)
  check(readVin.status === 200, 'the expert reads the car (audited)', readVin.json);
  const p0 = await call('GET', `/api/jobs/j${priceId}`, { headers: exB });
  check(p0.status === 200 && p0.json.kind === 'price.estimate' && p0.json.queue === 'estimate' && p0.json.status === 'pending' && p0.json.queue_position === 1 && p0.json.requested_by === null && schemaProblems(p0.json).length === 0,
    'after an audited read of the VIN the shared price.* job is readable, requested_by hidden', p0.json);
  const models = await connectAs('vin_models', DB);
  const batch = await connectAs('vin_batch', DB);
  try {
    const c = await models.query(`SELECT * FROM ops.claim('p24-e2e-est', ARRAY['estimate'], ARRAY[]::text[], 60)`);
    const p1 = await call('GET', `/api/jobs/j${priceId}`, { headers: exB });
    check(p1.json.status === 'running' && p1.json.queue_position === 0 && p1.json.started_at && p1.json.attempts === 1, 'a claimed job is running, position 0', p1.json);
    await models.query('SELECT ops.complete($1, $2::uuid, $3::jsonb)', [c.rows[0].id, c.rows[0].lease_token, '{"ok":true}']);
    const p2 = await call('GET', `/api/jobs/j${priceId}`, { headers: exB });
    // result_url names the VIN and the repair figure somebody looked up, so it goes only to the requester and to an admin. Another expert polling the same
    // job (identical lookups share one) gets null and repeats their OWN request URL (the 202 they were given carries it).
    check(p2.json.status === 'succeeded' && p2.json.result_url === null && ISO.test(p2.json.finished_at) && p2.json.error === null && schemaProblems(p2.json).length === 0,
      'succeeded: finished_at; another expert does NOT get the result_url (it names a colleague\'s VIN)', p2.json);
    const p2a = await call('GET', `/api/jobs/j${priceId}`, { headers: adm });
    check(p2a.json.result_url === '/api/m/lab/vinprice?vin=1HGCM82633A004352&as_of=2026-10-20' && schemaProblems(p2a.json).length === 0, 'an admin still gets the result_url to repeat', p2a.json);
    await core.query(`UPDATE ops.job SET requested_by = $1 WHERE id = $2`, [U.expertB.email, priceId]);
    const p2r = await call('GET', `/api/jobs/j${priceId}`, { headers: exB });
    check(p2r.json.result_url === '/api/m/lab/vinprice?vin=1HGCM82633A004352&as_of=2026-10-20', 'the requester still gets the result_url of their own job', p2r.json);
    // a second job of that kind now gives the poll an ETA from the history
    const price2 = await ins('price.estimate', 'estimate', 'p24:e2e:price2', {});
    const p3 = await call('GET', `/api/jobs/j${price2}`, { headers: exA });
    check(Number.isInteger(p3.json.eta_s) && p3.json.eta_s >= 0, 'eta_s comes from the median of the finished jobs of the kind', p3.json.eta_s);

    // a failed batch job: the error code is read from the front of the text; other kinds are not for an expert
    const failId = await ins('p24.fit', 'batch', 'p24:e2e:fail', {}, 1);
    const fc = await batch.query(`SELECT * FROM ops.claim('p24-e2e-batch', ARRAY['batch'], ARRAY[]::text[], 60)`);
    await batch.query('SELECT ops.fail($1, $2::uuid, $3, false)', [fc.rows[0].id, fc.rows[0].lease_token, 'fit_failed: no fit for toyota camry']);
    const f1 = await call('GET', `/api/jobs/j${failId}`, { headers: adm });
    check(f1.json.status === 'failed' && f1.json.error.code === 'fit_failed' && f1.json.error.message === 'no fit for toyota camry' && f1.json.error.retryable === false && f1.json.dead_letter === true && schemaProblems(f1.json).length === 0,
      'failed: error.code fit_failed, the sentence, dead_letter true after the last attempt', f1.json);
    const f2 = await call('GET', `/api/jobs/j${failId}`, { headers: exB });
    check(f2.status === 404, 'a batch job is not readable by an expert who did not request it');
    // an admin cancels a queued job
    const cancelMe = await ins('p24.cancelme', 'batch', 'p24:e2e:cancel', {});
    const noCsrf = await call('POST', `/api/jobs/j${cancelMe}/cancel`, { headers: adm });
    check(noCsrf.status === 403 && noCsrf.json.code === 'csrf_required', 'cancel with the cookie and no CSRF header is refused');
    const expCancel = await post(`/api/jobs/j${cancelMe}/cancel`, exA);
    check(expCancel.status === 403 && expCancel.json.code === 'forbidden_role', 'an expert cannot cancel');
    const cx = await post(`/api/jobs/j${cancelMe}/cancel`, adm);
    check(cx.status === 200 && cx.json.status === 'cancelled' && cx.json.error.code === 'cancelled_by_admin' && /cancelled by p24-admin/.test(cx.json.error.message) && schemaProblems(cx.json).length === 0, 'an admin cancels a queued job: cancelled, cancelled_by_admin', cx.json);
    const cx404 = await post('/api/jobs/j999999/cancel', adm);
    check(cx404.status === 404 && cx404.json.code === 'job_not_found', 'cancelling an unknown job is 404 job_not_found');
  } finally {
    await models.end();
    await batch.end();
  }
  await core.query(`DELETE FROM ops.worker_heartbeat WHERE worker LIKE 'p24-e2e-%'`);

  // ---- the worker API ----------------------------------------------------------------------------------------------------------
  console.log('-- the worker API: scoped tokens, capability filter, leases');
  await core.query(`DELETE FROM public.scrape_jobs WHERE status IN ('pending', 'claimed', 'running')`); // the scratch database only
  const NOVPN = crypto.randomBytes(32).toString('hex');
  await core.query(`DELETE FROM ops.service_client WHERE name = 'p24-novpn'`);
  await core.query(`INSERT INTO ops.service_client (name, token_sha256, scopes, capabilities, queues, created_by) VALUES ('p24-novpn', $1, '{worker:claim}', '{scrape.myauto,scrape.copart}', '{scrape}', 'p24-e2e')`, [crypto.createHash('sha256').update(NOVPN).digest('hex')]);
  await sleep(5200); // the token lookup is cached for 5 s
  const claim = (token, body, headers = {}) => call('POST', '/api/worker-api/claim', { headers: svc(token, headers), body });

  const enq = async (source, args = {}) => (await post('/api/workers/jobs', adm, { source, args })).json.job.id;
  const ahb = await enq('autohelperbot', { vin: 'JTDKN3DU0A0000001' });
  const ahb2 = await enq('autohelperbot', { vin: 'JTDKN3DU0A0000002' });
  const my = await enq('myauto', { maxPages: 1 });
  const cp = await enq('copart');
  check(new Set([ahb, ahb2, my, cp]).size === 4, 'two AutoHelperBot jobs (different VINs, side by side), myauto and copart are queued');
  const same = await post('/api/workers/jobs', adm, { source: 'autohelperbot', args: { vin: 'jtdkn3du0a0000001' } });
  check(same.json.enqueued === false && same.json.job.id === ahb, 'the same VIN again joins the live AutoHelperBot job');

  const noTok = await call('POST', '/api/worker-api/claim', { body: { workerId: 'x' } });
  check(noTok.status === 401 && noTok.json.code === 'service_token_invalid', 'no service token: 401 service_token_invalid');
  const wrongQ = await claim(NOVPN, { workerId: 'p24-e2e-nv', queue: 'batch', capabilities: [] });
  check(wrongQ.status === 403 && wrongQ.json.code === 'service_scope', 'a token whose class has queue scrape only cannot claim from batch: 403 service_scope');

  // the token class that is NOT granted office-vpn: whatever the worker says
  const ADVERT = ['scrape.myauto', 'scrape.copart', 'scrape.autohelperbot', 'office-vpn'];
  const got = [];
  for (let i = 0; i < 6; i++) {
    const r = await claim(NOVPN, { workerId: 'p24-e2e-nv', capabilities: ADVERT, leaseSeconds: 120, queue: 'scrape' });
    check(okS(r), `claim ${i + 1} by the token without office-vpn is answered (2xx)`, r.status);
    if (r.json && r.json.id) got.push(r.json);
  }
  check(got.length === 2 && new Set(got.map((j) => j.id)).size === 2 && got.every((j) => [my, cp].includes(j.id)), 'it receives myauto and copart and NEVER an AutoHelperBot job, although the worker advertised office-vpn', got.map((j) => j.id));
  const rows = await core.query(`SELECT id, status, attempts, worker_id FROM public.scrape_jobs WHERE id = ANY($1) ORDER BY id`, [[ahb, ahb2]]);
  check(rows.rows.every((r) => r.status === 'pending' && r.attempts === 0 && r.worker_id === null), 'both AutoHelperBot jobs are still pending with 0 attempts');
  const j1 = got.find((j) => j.id === my);
  check(j1.status === 'claimed' && j1.attempts === 1 && j1.maxAttempts === 3 && j1.source === 'myauto' && j1.args.maxPages === 1 && j1.leaseSeconds === 120 && /^[0-9a-f-]{36}$/.test(j1.leaseToken) && ISO.test(j1.leaseExpiresAt) && j1.workerId === 'p24-e2e-nv' && j1.capabilities.includes('scrape.myauto'),
    'the claim carries the job (as before) plus leaseToken, leaseExpiresAt, leaseSeconds, attempts', Object.keys(j1));
  const hb = await core.query(`SELECT role, queues, capabilities FROM ops.worker_heartbeat WHERE worker = 'p24-e2e-nv'`);
  check(hb.rows.length === 1 && hb.rows[0].role === 'scrape', 'the worker is on record as alive (every claim, empty or not, is its heartbeat)');

  // the class that IS granted office-vpn takes AutoHelperBot jobs, but only when the worker says it can
  const plain = await claim(T_SCRAPE, { workerId: 'p24-e2e-scrape', capabilities: ['scrape.copart', 'scrape.iaai', 'scrape.myauto'], leaseSeconds: 120 });
  check(okS(plain) && plain.json.job === null, 'worker-scrape without advertising office-vpn gets nothing (only AutoHelperBot jobs are left)', plain.json);
  const office = await claim(T_SCRAPE, { workerId: 'p24-e2e-office', capabilities: ADVERT.concat(['scrape.iaai']), leaseSeconds: 120 });
  check(okS(office) && [ahb, ahb2].includes(office.json.id) && office.json.capabilities.includes('office-vpn'), 'worker-scrape advertising office-vpn takes an AutoHelperBot job', office.json);

  // leases ----------------------------------------------------------------------------------------------------------------------
  const url = (j, verb) => `/api/worker-api/jobs/${j.id}/${verb}`;
  const wcall = (token, j, verb, body) => call('POST', url(j, verb), { headers: svc(token), body: { workerId: j.workerId, ...body } });
  const h1 = await wcall(NOVPN, j1, 'heartbeat', { leaseToken: j1.leaseToken, extendSeconds: 600 });
  check(h1.status === 200 && h1.json.ok === true && h1.json.cancelRequested === false && new Date(h1.json.leaseExpiresAt) > new Date(j1.leaseExpiresAt), 'heartbeat with the lease token extends the lease', h1.json);
  const hLost = await wcall(NOVPN, j1, 'heartbeat', { leaseToken: crypto.randomUUID() });
  check(hLost.status === 409 && hLost.json.params && hLost.json.params.reason === 'lease_lost' && hLost.json.rid, 'a heartbeat with another token is 409 (params.reason lease_lost)', hLost.json);
  const hBad = await wcall(NOVPN, j1, 'heartbeat', { leaseToken: 'not-a-uuid' });
  check(hBad.status === 400 && hBad.json.code === 'bad_request', 'a token that is not a UUID is 400');
  const hNone = await wcall(NOVPN, j1, 'heartbeat', {});
  check(hNone.status === 400, 'a heartbeat without a token is 400');
  const run1 = await wcall(NOVPN, j1, 'running', { leaseToken: j1.leaseToken });
  check(okS(run1) && run1.json.status === 'running', 'running with the token: status running');
  const runLost = await wcall(NOVPN, j1, 'running', { leaseToken: crypto.randomUUID() });
  check(runLost.status === 409, 'running with another token is 409');

  // cancel while running: the next heartbeat says so, the job ends cancelled
  const cancelRun = await post(`/api/workers/jobs/${j1.id}/cancel`, adm);
  check(cancelRun.status === 201 || cancelRun.status === 200, 'an admin cancels the running job (the old route)');
  const hCancel = await wcall(NOVPN, j1, 'heartbeat', { leaseToken: j1.leaseToken });
  check(hCancel.status === 200 && hCancel.json.cancelRequested === true && hCancel.json.ok === false, 'the next heartbeat answers cancelRequested: true (not a lost lease)', hCancel.json);
  const doneC = await wcall(NOVPN, j1, 'complete', { leaseToken: j1.leaseToken, ok: false, message: 'cancelled while running' });
  check(doneC.status === 201 || doneC.status === 200, 'the worker reports the cancelled job');
  check(doneC.json.status === 'cancelled', 'the job ends cancelled, not error', doneC.json);
  const afterC = await wcall(NOVPN, j1, 'complete', { leaseToken: j1.leaseToken, ok: true });
  check(afterC.status === 409, 'a second report of the same job is 409');

  // complete once, release, and the old-style worker that sends no token
  const j2 = got.find((j) => j.id === cp);
  const rel = await wcall(NOVPN, j2, 'release', { leaseToken: j2.leaseToken, reason: 'test release' });
  check((rel.status === 200 || rel.status === 201) && rel.json.ok === true, 'release gives the job back');
  const relAgain = await wcall(NOVPN, j2, 'release', { leaseToken: j2.leaseToken, reason: 'twice' });
  check(relAgain.status === 409, 'releasing twice is 409');
  const row2 = (await core.query('SELECT status, attempts, worker_id, run_after FROM public.scrape_jobs WHERE id = $1', [j2.id])).rows[0];
  check(row2.status === 'pending' && row2.attempts === 0 && row2.worker_id === null, 'released: pending again, the attempt is not lost');
  await core.query(`UPDATE public.scrape_jobs SET run_after = now() WHERE id = $1`, [j2.id]);
  const again = await claim(NOVPN, { workerId: 'p24-e2e-nv2', capabilities: ['scrape.copart'], leaseSeconds: 60 });
  check(again.json.id === j2.id && again.json.attempts === 1, 'it can be claimed again (attempt 1)', again.json);
  const done2 = await wcall(NOVPN, again.json, 'complete', { leaseToken: again.json.leaseToken, ok: true, message: 'done', result: { rows: 3 } });
  check((done2.status === 200 || done2.status === 201) && done2.json.status === 'success' && done2.json.result.rows === 3, 'complete with the token: success', done2.json);
  // an old worker: claims without capabilities and leaseSeconds, completes without a token (WORKER_TOKEN_LEGACY is off, so with a scoped token)
  const oldJob = await enq('iaai');
  const oldClaim = await claim(NOVPN, { workerId: 'p24-e2e-old' });
  check(okS(oldClaim) && oldClaim.json.job === null, 'a claim without a capability list gets nothing from a token class that was not told what the worker can do (iaai is not in its grants)');
  const idleLegacy = await core.query(`SELECT status FROM public.scrape_jobs WHERE id = $1`, [oldJob]);
  check(idleLegacy.rows[0].status === 'pending', 'the iaai job waits for a worker that may take it');
  const myOld = await claim(T_SCRAPE, { workerId: 'p24-e2e-old2', capabilities: ['scrape.iaai'] });
  check(myOld.json.id === oldJob && myOld.json.leaseSeconds === 2700, 'a claim without leaseSeconds gets the old 45 minutes', myOld.json.leaseSeconds);
  const noTokComplete = await call('POST', `/api/worker-api/jobs/${oldJob}/complete`, { headers: svc(T_SCRAPE), body: { workerId: 'p24-e2e-old2', ok: true, message: 'old style' } });
  check((noTokComplete.status === 200 || noTokComplete.status === 201) && noTokComplete.json.status === 'success', 'a worker without leases completes without a token, as before');
  const ghost = await call('POST', '/api/worker-api/jobs/2147000000/complete', { headers: svc(T_SCRAPE), body: { workerId: 'x', ok: true } });
  check(ghost.status === 404, 'completing an unknown job without a token is 404');
  const wrongWorker = await call('POST', `/api/worker-api/jobs/${ahb}/complete`, { headers: svc(T_SCRAPE), body: { workerId: 'someone-else', ok: true } });
  check(wrongWorker.status === 404, 'completing another worker\'s job is refused (404, nothing written)');

  // the REAL scraper worker (dry run: nothing is scraped, no credential exists on stage) against this API ----------------------
  console.log('-- real vinworker processes (dry run): an AutoHelperBot job is never claimed by a worker without office-vpn');
  await core.query(`DELETE FROM public.scrape_jobs WHERE status IN ('pending', 'claimed', 'running')`);
  await core.query(`DELETE FROM ops.worker_heartbeat WHERE worker LIKE 'p24-e2e-%'`);
  const vinJob = await enq('autohelperbot', { vin: 'WAUZZZ8K9BA000001' });
  const realWorker = (id, vpn) => spawnSync(process.env.P24_PYTHON, ['-m', 'vinworker', 'start', '--once', '--dry-run'], {
    cwd: process.env.P24_SCRAPERS, encoding: 'utf8', timeout: 90_000,
    env: { PATH: process.env.PATH, PYTHONPATH: process.env.P24_SCRAPERS, ENV_FILE: '/nonexistent/vinworker.env', HEARTBEAT_FILE: `/tmp/vinworker-p24-${id}`,
      BACKEND_URL: B1, SERVICE_TOKEN: T_SCRAPE, WORKER_ID: id, OFFICE_VPN: vpn ? 'true' : 'false', HEARTBEAT_SECONDS: '1', VIN_STAGE: '1', VIN_PLATFORM_ROLE: 'batch' },
  });
  let claimedByPlain = 0;
  for (let i = 1; i <= 3; i++) {
    const w = realWorker('p24-e2e-host', false);
    const out = w.stdout + w.stderr;
    if (/claimed job/.test(out)) claimedByPlain++;
    check(w.status === 0 && /queue empty/.test(out), `real worker without office-vpn, run ${i}: exit 0, queue empty`, out.slice(-160));
    check(!out.includes(T_SCRAPE), `run ${i}: the service token is in no worker output`);
  }
  const vinRow = (await core.query('SELECT status, attempts, worker_id FROM public.scrape_jobs WHERE id = $1', [vinJob])).rows[0];
  check(claimedByPlain === 0 && vinRow.status === 'pending' && vinRow.attempts === 0, 'the AutoHelperBot job was never claimed by the worker without office-vpn: pending, 0 attempts', vinRow);
  const office2 = realWorker('p24-e2e-office-real', true);
  check(office2.status === 0 && /claimed job/.test(office2.stdout + office2.stderr), 'the real worker WITH office-vpn claims it', (office2.stdout + office2.stderr).slice(-200));
  const vinDone = (await core.query('SELECT status, attempts, worker_id, result FROM public.scrape_jobs WHERE id = $1', [vinJob])).rows[0];
  check(vinDone.status === 'success' && vinDone.attempts === 1 && vinDone.worker_id === 'p24-e2e-office-real' && vinDone.result && vinDone.result.dryRun === true, 'and completes it (dry run): success on attempt 1', vinDone);

  // nothing leaks: the old legacy shared token is refused, the lease secret is in no list
  const legacy = await call('POST', '/api/worker-api/claim', { headers: { 'x-worker-token': 'anything' }, body: { workerId: 'x' } });
  check(legacy.status === 401, 'the old shared X-Worker-Token is refused (WORKER_TOKEN_LEGACY is off)');
  const adminList = await call('GET', '/api/jobs?limit=50', { headers: adm });
  check(!/leaseToken|lease_token/.test(adminList.text), 'no list of jobs contains a lease token');

  // the scheduler never ran on this replica
  await sleep(1500);
  const lead1 = await db.query(`SELECT count(*)::int AS n FROM ops.scheduler_state WHERE name = 'leader'`);
  check(lead1.rows[0].n === 0, 'still no scheduler row after the whole phase: nothing scheduled ran on stage');
  await core.query(`DELETE FROM ops.worker_heartbeat WHERE worker LIKE 'p24-e2e-%'`);
  await core.query(`DELETE FROM ops.service_client WHERE name = 'p24-novpn'`);
  await core.query(`DELETE FROM public.scrape_jobs WHERE status IN ('pending', 'claimed', 'running')`);
  await core.query(`DELETE FROM ops.job WHERE requested_by = 'p24-e2e-requester@p24-e2e.invalid' OR kind LIKE 'p24.%'`);
}

// ======================================================================================================================================
const pidOf = (port) => Number(fs.readFileSync(path.join(RUN_DIR, `p24-api-${port}.pid`), 'utf8').trim());
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const apiSh = (args) => spawnSync('bash', [process.env.P24_API_SH, ...args], { encoding: 'utf8', env: process.env });
const startApi = (port) => apiSh(['start', '--port', String(port), '--db', DB, '--scheduler', 'true', '--tick-ms', '3000', '--ctx', process.env.P24_CTX]);
const logOf = (port) => fs.readFileSync(path.join(LOG_DIR, `api-${port}.log`), 'utf8');
const leaderRow = async (db) => (await db.query(`SELECT instance, pid, last_run_at, detail, now() - last_run_at AS age FROM ops.scheduler_state WHERE name = 'leader'`)).rows[0];
const holders = async (db) => (await db.query(`SELECT l.pid FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid WHERE l.locktype = 'advisory' AND l.granted AND a.application_name = 'vin-scheduler-leader' AND a.datname = $1`, [DB])).rows;
async function until(fn, ms, step = 500) { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(step); } }
const cli = (args, extra = {}) => spawnSync('node', [path.join(process.env.P24_CTX, 'dist', 'scheduler', 'scheduler.cli.js'), ...args], {
  encoding: 'utf8', cwd: process.env.P24_CTX, env: { ...process.env, ...extra },
});

async function schedPhase(db) {
  console.log(`-- sched phase: replicas ${B1} and ${B2}, scheduler ENABLED on both`);
  const { U, login } = await users(db);
  const adm = jar(await login(U.admin));
  const post = (url, headers, body) => call('POST', url, { headers: { ...headers, ...CSRF }, body });
  const core = db;
  await core.query(`DELETE FROM public.scrape_jobs WHERE status IN ('pending', 'claimed', 'running')`);
  await core.query(`DELETE FROM ops.pipeline_run WHERE pipeline LIKE 'p24%'`);
  await core.query(`DELETE FROM ops.scheduler_state`);
  await core.query(`DELETE FROM app_settings WHERE key IN ('pipelines', 'demoHold')`);
  // the jobs the stage clone cancelled (and any other cancelled row): the reaper must never bring one back
  const cancelledBefore = (await core.query(`SELECT id, finished_at FROM public.scrape_jobs WHERE status = 'cancelled' ORDER BY id`)).rows;
  check(cancelledBefore.length >= 5, `${cancelledBefore.length} cancelled scrape jobs exist before the scheduler starts working (the stage clone cancelled its own)`);

  // ---- one leader among two replicas -----------------------------------------------------------------------------------------
  const live = (p) => call('GET', '/api/health/live', { base: p });
  check((await live(B1)).status === 200 && (await live(B2)).status === 200, 'both replicas answer');
  const lead = await until(async () => { const h = await holders(db); const r = await leaderRow(db); return h.length === 1 && r ? { h, r } : null; }, 25_000);
  check(!!lead, 'within 25 s exactly one instance holds the leader lock and has written the leader row');
  if (!lead) return;
  const pids = { 3101: pidOf(3101), 3102: pidOf(3102) };
  const leaderPort = Number(Object.keys(pids).find((p) => String(pids[p]) === String(lead.r.pid)));
  const followerPort = leaderPort === 3101 ? 3102 : 3101;
  check(!!leaderPort, `the leader row names the process of port ${leaderPort}`, lead.r.instance);
  const lines = (port, re) => (logOf(port).match(re) || []).length;
  check(lines(leaderPort, /is now the scheduler leader/g) === 1 && lines(followerPort, /is now the scheduler leader/g) === 0, 'only the leader logged "is now the scheduler leader"');
  const t1 = (await leaderRow(db)).detail.ticks;
  await sleep(7000);
  const r2 = await leaderRow(db);
  check(r2.detail.ticks > t1 && r2.instance === lead.r.instance, `the leader keeps ticking (${t1} -> ${r2.detail.ticks} ticks) and nobody else writes the row`);

  // ---- a pipeline that starts once per slot, whichever replica; a batch worker finishes its jobs --------------------------------
  const defs = { version: 1, pipelines: { p24e2e: { enabled: true, schedule: '* * * * *', timezone: 'UTC', catchUpMinutes: 2, maxRunMinutes: 30,
    steps: [{ id: 'first', kind: 'p24.first', queue: 'batch', maxAttempts: 1 }, { id: 'second', kind: 'p24.second', queue: 'batch', after: ['first'], maxAttempts: 1 }] } } };
  await core.query(`INSERT INTO app_settings (key, value) VALUES ('pipelines', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(defs)]);
  const batch = await connectAs('vin_batch', DB);
  let stopBatch = false;
  const done = [];
  const batchLoop = (async () => {
    while (!stopBatch) {
      try {
        const c = await batch.query(`SELECT * FROM ops.claim('p24-e2e-batch', ARRAY['batch'], ARRAY[]::text[], 60)`);
        if (c.rows.length) {
          done.push(c.rows[0].payload.pipeline);
          await batch.query('SELECT ops.complete($1, $2::uuid, $3::jsonb)', [c.rows[0].id, c.rows[0].lease_token, '{"ok":true}']);
          continue;
        }
      } catch (e) { console.log(`batch worker: ${e.message}`); }
      await sleep(700);
    }
  })();

  // ---- the real scraper worker (dry run), killed in the middle of a job ----------------------------------------------
  console.log('-- a real vinworker (dry run) is killed mid-job');
  const myauto = (await post('/api/workers/jobs', adm, { source: 'myauto', args: { maxPages: 1 } })).json.job.id;
  const workerEnv = (id, seconds) => ({
    PATH: process.env.PATH, PYTHONPATH: process.env.P24_SCRAPERS, ENV_FILE: '/nonexistent/vinworker.env',
    HEARTBEAT_FILE: `/tmp/vinworker-p24-${id}`, BACKEND_URL: B1, SERVICE_TOKEN: T_SCRAPE, WORKER_ID: id, OFFICE_VPN: 'false',
    LEASE_SECONDS: '60', HEARTBEAT_SECONDS: '10', DRY_RUN_SECONDS: String(seconds), VIN_STAGE: '1', VIN_PLATFORM_ROLE: 'batch', POLL_SECONDS: '2',
  });
  const w1 = spawn(process.env.P24_PYTHON, ['-m', 'vinworker', 'start', '--once', '--dry-run'], { cwd: process.env.P24_SCRAPERS, env: workerEnv('p24-w1', 300), stdio: 'ignore' });
  const jobRow = async () => (await core.query(`SELECT status, attempts, worker_id, lease_expires_at, last_heartbeat_at, message, result FROM public.scrape_jobs WHERE id = $1`, [myauto])).rows[0];
  const claimed = await until(async () => { const r = await jobRow(); return r.status !== 'pending' ? r : null; }, 30_000);
  check(!!claimed && claimed.worker_id === 'p24-w1' && claimed.attempts === 1, 'the worker claimed the job (attempt 1)', claimed);
  const e1 = (await jobRow()).lease_expires_at;
  await sleep(25_000);
  const beat = await jobRow();
  check(beat.status === 'running' && new Date(beat.lease_expires_at) > new Date(e1), 'while it works the lease moves forward (heartbeats every 10 s)', { status: beat.status });
  const killedAt = Date.now();
  process.kill(w1.pid, 'SIGKILL');
  await sleep(800);
  check(!alive(w1.pid), 'the worker process was killed with SIGKILL (no goodbye, no release, no complete)');
  const stuck = await jobRow();
  check(stuck.status === 'running' && stuck.worker_id === 'p24-w1', 'the job is still held by the dead worker until the lease runs out');
  const requeued = await until(async () => { const r = await jobRow(); return r.status === 'pending' ? r : null; }, 130_000, 2000);
  check(!!requeued, `after the lease expired the reaper requeued the job (${Math.round((Date.now() - killedAt) / 1000)} s after the kill)`);
  if (requeued) {
    check(requeued.attempts === 1 && requeued.worker_id === null && /lease expired, requeued \(attempt 1 of 3 used by p24-w1\)/.test(requeued.message), 'requeued: pending, attempt 1 stays counted, worker cleared, the message says why', requeued.message);
    const st = await call('GET', `/api/jobs/s${myauto}`, { headers: adm });
    check(st.status === 200 && st.json.status === 'pending' && st.json.attempts === 1 && st.json.error === null, 'the job status API shows pending (not failed) with attempts 1', st.json);
  }
  const w2 = spawnSync(process.env.P24_PYTHON, ['-m', 'vinworker', 'start', '--once', '--dry-run'], { cwd: process.env.P24_SCRAPERS, env: workerEnv('p24-w2', 3), encoding: 'utf8', timeout: 120_000 });
  check(w2.status === 0, 'a second worker takes it over and exits 0', (w2.stdout + w2.stderr).slice(-300));
  const fin = await jobRow();
  check(fin.status === 'success' && fin.attempts === 2 && fin.worker_id === 'p24-w2' && fin.result && fin.result.dryRun === true, 'completed once: success, attempt 2, by the second worker', fin);
  const completions = (await core.query(`SELECT count(*)::int AS n FROM public.scrape_jobs WHERE id = $1 AND status = 'success'`, [myauto])).rows[0].n;
  check(completions === 1, 'exactly one completion of the job');
  check(!(w2.stdout + w2.stderr).includes(T_SCRAPE), 'the service token appears in no worker output');

  // ---- the pipeline, after the minutes that passed ---------------------------------------------------------------------------
  const pipelineCheck = async (label) => {
    const runs = (await core.query(`SELECT id, run_key, status FROM ops.pipeline_run WHERE pipeline = 'p24e2e' ORDER BY id`)).rows;
    const keys = runs.map((r) => r.run_key);
    check(runs.length >= 2 && new Set(keys).size === keys.length, `${label}: ${runs.length} scheduled runs, one per slot`, keys);
    const finished = runs.filter((r) => r.status === 'succeeded');
    check(finished.length >= 2, `${label}: runs finished succeeded (${finished.length})`, runs.map((r) => r.status));
    for (const r of finished) {
      const jobs = (await core.query(`SELECT count(*)::int AS n FROM ops.job WHERE dedupe_key LIKE $1`, [`pipeline:${r.id}:%`])).rows[0].n;
      if (jobs !== 2) { check(false, `run #${r.id} enqueued ${jobs} jobs, not 2`); return; }
    }
    ok(`${label}: every finished run enqueued each of its 2 steps exactly once`);
    const startLines = [...(logOf(3101).match(/pipeline p24e2e: run #\d+ started for slot [\dT:-]+/g) || []), ...(logOf(3102).match(/pipeline p24e2e: run #\d+ started for slot [\dT:-]+/g) || [])];
    check(startLines.length === new Set(startLines).size && startLines.length === runs.filter((r) => r.status !== 'skipped').length, `${label}: each run was started by exactly ONE replica (log lines across both: ${startLines.length}, distinct ${new Set(startLines).size})`);
  };
  await until(async () => (await core.query(`SELECT count(*)::int AS n FROM ops.pipeline_run WHERE pipeline = 'p24e2e' AND status = 'succeeded'`)).rows[0].n >= 2, 150_000, 3000);
  await pipelineCheck('before the failover');

  // ---- failover: the leader dies without a goodbye -------------------------------------------------------------------------
  console.log(`-- failover: SIGKILL the leader (port ${leaderPort})`);
  const killLead = Date.now();
  process.kill(pids[leaderPort], 'SIGKILL');
  const newLead = await until(async () => { const r = await leaderRow(db); const h = await holders(db); return r && String(r.pid) === String(pids[followerPort]) && h.length === 1 ? r : null; }, 30_000);
  check(!!newLead, `the follower on port ${followerPort} became leader ${Math.round((Date.now() - killLead) / 1000)} s after the kill (bound: 30 s)`);
  const countBefore = (await core.query(`SELECT count(*)::int AS n FROM ops.pipeline_run WHERE pipeline = 'p24e2e'`)).rows[0].n;
  const more = await until(async () => (await core.query(`SELECT count(*)::int AS n FROM ops.pipeline_run WHERE pipeline = 'p24e2e'`)).rows[0].n > countBefore, 100_000, 2000);
  check(!!more, 'the new leader started the next scheduled run');
  // a run of the AI assessment was left 'running' by the process that was just killed: the restart recovers it without a model call
  const stuckVin = 'P24E2ESTUCK000001';
  await core.query(`DELETE FROM ai_assessments WHERE vin = $1`, [stuckVin]);
  const spend0 = (await core.query('SELECT count(*)::int AS n, coalesce(sum(cost_cents), 0)::int AS c FROM spend_events')).rows[0];
  const stuckId = (await core.query(
    `INSERT INTO ai_assessments (vin, status, steps, created_at) VALUES ($1, 'running', '[{"label":"Sources gathered","detail":"x","state":"done"},{"label":"Guarantee assessment","detail":"m","state":"running"}]'::jsonb, localtimestamp - interval '2 hours') RETURNING id`,
    [stuckVin])).rows[0].id;
  const restart = startApi(leaderPort);
  check(restart.status === 0, `the killed replica was started again on port ${leaderPort}`);
  const recovered = await until(async () => (await core.query('SELECT status, error, finished_at FROM ai_assessments WHERE id = $1', [stuckId])).rows[0].status === 'error', 20_000, 500);
  check(!!recovered, 'the stuck AI assessment (running for 2 hours) was marked error within 20 s of the restart');
  check(logOf(leaderPort).includes(`assessment #${stuckId} (${stuckVin}) was left running by a stopped process`), "the restarted replica's own start-up sweep did it (its log says so)");
  const spend1 = (await core.query('SELECT count(*)::int AS n, coalesce(sum(cost_cents), 0)::int AS c FROM spend_events')).rows[0];
  check(spend0.n === spend1.n && spend0.c === spend1.c, 'no paid call and no spend event: the sweep has no model client', { spend0, spend1 });
  const rec = (await core.query('SELECT status, error FROM ai_assessments WHERE id = $1', [stuckId])).rows[0];
  check(/No new paid call was made/.test(rec.error) && /can be started again/.test(rec.error), 'its error text says what happened and that it can be started again');
  await core.query(`DELETE FROM ai_assessments WHERE vin = $1`, [stuckVin]);
  await sleep(6000);
  const stillLead = await leaderRow(db);
  check(String(stillLead.pid) === String(pids[followerPort]) && (await holders(db)).length === 1, 'the restarted replica does NOT take the lock back: still one leader, the same one');
  check(lines(leaderPort, /is now the scheduler leader/g) === 1, 'and the restarted replica never logged leadership (fresh log lines only)', lines(leaderPort, /is now the scheduler leader/g));

  // ---- demo hold, set with the CLI ---------------------------------------------------------------------------------------------
  console.log('-- the demo hold');
  const dbEnv = { PGHOST: HOST, PGPORT: String(PORT), PGUSER: 'vin_core', PGDATABASE: DB, PGPASSWORD: passwordFor('vin_core') };
  const on = cli(['hold', 'on', '--reason', 'p24 e2e demo'], dbEnv);
  check(on.status === 0 && /demo hold ON/.test(on.stdout), 'scheduler.cli.js hold on', (on.stdout + on.stderr).slice(0, 200));
  const st = cli(['status'], dbEnv);
  check(st.status === 0 && /demo hold: ACTIVE/.test(st.stdout) && /leader: /.test(st.stdout) && /pipeline p24e2e: 2 steps/.test(st.stdout), 'scheduler.cli.js status shows the leader, the hold and the pipeline', st.stdout.slice(0, 400));
  const heldRun = await until(async () => (await core.query(`SELECT run_key, status, note FROM ops.pipeline_run WHERE pipeline = 'p24e2e' AND note = 'demo_hold' ORDER BY id DESC LIMIT 1`)).rows[0] || null, 90_000, 2000);
  check(!!heldRun && heldRun.status === 'skipped', 'a slot that came while the hold was on is recorded as skipped (demo_hold), no job enqueued', heldRun);
  if (heldRun) {
    const id = (await core.query(`SELECT id FROM ops.pipeline_run WHERE pipeline = 'p24e2e' AND run_key = $1`, [heldRun.run_key])).rows[0].id;
    check((await core.query(`SELECT count(*)::int AS n FROM ops.job WHERE dedupe_key LIKE $1`, [`pipeline:${id}:%`])).rows[0].n === 0, 'and it enqueued nothing');
  }
  const off = cli(['hold', 'off'], dbEnv);
  check(off.status === 0 && /demo hold OFF/.test(off.stdout), 'scheduler.cli.js hold off');
  const after = await until(async () => (await core.query(`SELECT run_key FROM ops.pipeline_run WHERE pipeline = 'p24e2e' AND status IN ('running', 'succeeded') AND created_at > now() - interval '70 seconds' LIMIT 1`)).rows[0] || null, 90_000, 2000);
  check(!!after, 'after "hold off" the next slot starts a run again');
  await pipelineCheck('at the end');

  const cancelledAfter = (await core.query(`SELECT id, status, finished_at FROM public.scrape_jobs WHERE id = ANY($1) ORDER BY id`, [cancelledBefore.map((r) => r.id)])).rows;
  check(cancelledAfter.length === cancelledBefore.length && cancelledAfter.every((r, i) => r.status === 'cancelled' && String(r.finished_at) === String(cancelledBefore[i].finished_at)),
    'every job that was cancelled before is still cancelled and untouched after several minutes of reaper and scheduler');

  stopBatch = true;
  await batchLoop;
  await batch.end();
  await core.query(`DELETE FROM app_settings WHERE key IN ('pipelines', 'demoHold')`);
  await core.query(`DELETE FROM ops.pipeline_run WHERE pipeline LIKE 'p24%'`);
  await core.query(`DELETE FROM ops.job WHERE kind LIKE 'p24.%' OR requested_by = 'scheduler'`);
  await core.query(`DELETE FROM ops.worker_heartbeat WHERE worker LIKE 'p24-%'`);
  await core.query(`DELETE FROM public.scrape_jobs WHERE id = $1`, [myauto]);
}

async function main() {
  assert(DB && /^p24_[a-z0-9_]+$/.test(DB), 'P24_DB must name a p24_* scratch database');
  const db = await connectAs('vin_core', DB);
  try {
    if (PHASE === 'api') await apiPhase(db);
    else if (PHASE === 'sched') await schedPhase(db);
    else throw new Error(`unknown PHASE ${PHASE}`);
  } finally {
    await db.query(`DELETE FROM users WHERE email LIKE '%${DOMAIN}'`).catch(() => undefined);
    const left = await db.query(`SELECT count(*)::int AS n FROM users WHERE email LIKE '%${DOMAIN}'`).catch(() => ({ rows: [{ n: -1 }] }));
    check(left.rows[0].n === 0, 'the throw-away users are deleted');
    await db.end();
  }
}
function assert(c, m) { if (!c) throw new Error(m); }
main().then(() => { console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed'); process.exit(failures ? 1 : 0); },
  (e) => { console.log(`FAIL: e2e crashed: ${e && e.stack ? e.stack : e}`); process.exit(2); });

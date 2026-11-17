'use strict';
// INTEGRATION end-to-end checks against the RUNNING STAGE STACK (tools/ci/P2.2.sh starts it with tools/stage/up.sh first).
// HOST ONLY, STAGE DATABASE ONLY. Nothing here touches a live service: the legacy-mode check uses a stub upstream on a stage port.
//
//   STAGE_BASE=http://127.0.0.1:3101 OUT=<dir> BASELINE_DIR=~/platform/baseline BASELINE_TOOLS=<release>/tools/baseline
//   GATEWAY_MODE_SH=<tools/stage/gateway-mode.sh> STUB_PORT=3194 API_LOG=<stage-api-3101.log> WEB_DIR=<frontend-next/dist>
//   PGHOST PGPORT PGUSER PGDATABASE PGPASSWORD (role vin_core, stage database)   node test/stage-integration.js
//
// What it proves, through the one door (:3101) and with a real cookie session per role:
//   A  every role: login, the role matrix of the door (health, ops overview, gateway, monitor), the web app served by Nest
//   B  the golden Camry and more VINs through gateway -> Python -> job queue -> estimate worker -> cache, 202 pending followed through
//      GET /api/jobs/<id>, canonical equality with the baseline, dedupe of identical simultaneous lookups, /api/m/vin/{vin}
//   C  audit: exactly one ops.audit_log row per audited request, there when the answer arrives, and a VIN read is NOT served when its row
//      cannot be written (fail closed through the gateway)
//   D  the old-upstream mode on the same stack (a stub upstream): translation, no credentials upstream, flip back without a restart
//   E  health, metrics and the request log: route templates, no VIN anywhere
//   F  a user disabled in the database is logged out of /api/m within 10 s; 120 per minute per user
// It creates throw-away users (@p22i-e2e.invalid) with random passwords that live in this process's memory only and deletes them at the end
// (and at the start). ops.audit_log is append-only by design: its rows stay (they carry the throw-away addresses). Nothing printed here holds
// a password, token, cookie or key.
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { execFileSync } = require('child_process');
const { Client } = require('pg');
const bcrypt = require('bcryptjs');

const BASE = process.env.STAGE_BASE || 'http://127.0.0.1:3101';
const OUT = process.env.OUT || '/tmp/p22i-out';
const BASELINE = process.env.BASELINE_DIR || '';
const BTOOLS = process.env.BASELINE_TOOLS || '';
const MODE_SH = process.env.GATEWAY_MODE_SH || '';
const STUB_PORT = Number(process.env.STUB_PORT || 3194);
const API_LOG = process.env.API_LOG || '';
const WEB_DIR = process.env.WEB_DIR || '';
const COOKIE = 'vc_session_stage';
const DOMAIN = '@p22i-e2e.invalid';
const GOLD = '4T1BF1FK2EU336816';
const ASOF = '2026-10-20';
const CSRF = { 'x-vc-csrf': '1' };
const PRICE = `/api/m/lab/price?unit=${encodeURIComponent('TOYOTA Camry [XV50]')}&year=2015&mileage=120000&as_of=2026-10-12&lang=en`;

let failures = 0;
const ok = (m) => console.log(`ok:   ${m}`);
const bad = (m) => { failures++; console.log(`FAIL: ${m}`); };
const note = (m) => console.log(`note: ${m}`);
const check = (cond, m, extra) => (cond ? ok(m) : bad(`${m}${extra !== undefined ? ` (${extra})` : ''}`));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const section = (m) => console.log(`\n== ${m}`);

async function call(method, url, { headers = {}, body, base = BASE } = {}) {
  const init = { method, headers: { ...headers }, redirect: 'manual' };
  if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] = 'application/json'; }
  const t0 = Date.now();
  const r = await fetch(base + url, init);
  const buf = Buffer.from(await r.arrayBuffer());
  const text = buf.toString('utf8');
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, headers: r.headers, json, text, buf, ms: Date.now() - t0, rid: r.headers.get('x-request-id') };
}
const cookieValue = (r) => { const m = new RegExp(`${COOKIE}=([^;]+)`).exec(r.headers.get('set-cookie') || ''); return m ? m[1] : null; };
const save = (name, r) => { fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, name), r.buf); };
const canon = (file) => execFileSync('python3', [path.join(BTOOLS, 'compare.py'), 'canon', file], { encoding: 'utf8' }).trim();

async function main() {
  const db = new Client({ application_name: 'p22i-e2e' });
  await db.connect();
  const pw = crypto.randomBytes(18).toString('base64url');
  const hash = bcrypt.hashSync(pw, 10);
  const mk = async (name, role) => {
    const email = `p22i-${name}${DOMAIN}`;
    const r = await db.query('INSERT INTO users (email, password_hash, name, role, is_active) VALUES ($1, $2, $3, $4, true) RETURNING id', [email, hash, `P22i ${name}`, role]);
    return { id: r.rows[0].id, email, role, name };
  };
  const cleanup = () => db.query(`DELETE FROM users WHERE email LIKE '%${DOMAIN}'`);
  await cleanup();
  const U = {
    super: await mk('super', 'superadmin'), admin: await mk('admin', 'admin'), expert: await mk('expert', 'expert'),
    expert2: await mk('expert2', 'expert'), disable: await mk('disable', 'expert'), rate: await mk('rate', 'expert'), audit: await mk('audit', 'expert'),
  };
  const login = async (u) => {
    const r = await call('POST', '/api/auth/login', { body: { email: u.email, password: pw } });
    if (r.status !== 200) throw new Error(`login of ${u.name} failed: ${r.status}`);
    u.cookie = cookieValue(r);
    u.jar = { cookie: `${COOKIE}=${u.cookie}` };
    u.login = r;
  };
  try {
    for (const u of Object.values(U)) await login(u);
    ok(`${Object.keys(U).length} throw-away users (superadmin, admin, experts) signed in through the cookie session`);
    await partA(U, db);
    await partB(U, db);
    await partC(U, db);
    await partD(U, db);
    await partE(U, db);
    await partF(U, db);
  } finally {
    await cleanup().catch(() => undefined);
    await db.end().catch(() => undefined);
  }
  console.log(failures === 0 ? '\nINTEGRATION: ALL OK' : `\nINTEGRATION: ${failures} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

// ------------------------------------------------------------------------------------------------------------------------------ A: the door per role
async function partA(U) {
  section('A. the door, for each role');
  const sc = U.super.login.headers.get('set-cookie') || '';
  check(new RegExp(`^${COOKIE}=`).test(sc) && /HttpOnly/i.test(sc) && /SameSite=Lax/i.test(sc) && !/Secure/i.test(sc), 'the session cookie is vc_session_stage, HttpOnly, SameSite=Lax');
  const live = await call('GET', '/api/health/live');
  check(live.status === 200 && live.json.status === 'ok', 'GET /api/health/live is public and 200');
  const ready = await call('GET', '/api/health/ready');
  check(ready.status === 200 && ready.json.status === 'ok' && ready.json.db === true && ready.json.migrations === true && ready.json.models === true, 'GET /api/health/ready: database, migrations and the models service all true', JSON.stringify(ready.json));
  check(!/[a-z0-9_]+:\/\//i.test(ready.text), 'the public ready body holds booleans only (no address, no version)');

  for (const role of ['super', 'admin', 'expert']) {
    const u = U[role];
    const me = await call('GET', '/api/auth/me', { headers: u.jar });
    check(me.status === 200 && me.json.email === u.email, `${u.role}: /api/auth/me with the cookie only`);
    const meta = await call('GET', '/api/m/lab/meta', { headers: u.jar });
    check(meta.status === 200 && meta.json && typeof meta.json === 'object', `${u.role}: /api/m/lab/meta is 200`, meta.status);
    const price = await call('GET', PRICE, { headers: u.jar });
    check(price.status === 200 && price.headers.get('x-served-from') === 'computed' && /^\d+$/.test(price.headers.get('x-snapshot-set-id') || '') && price.headers.get('x-as-of') === '2026-10-12', `${u.role}: a number route (/api/m/lab/price) is 200 from the merged Python app with the facts headers`, `${price.status} ${price.headers.get('x-served-from')} ${price.headers.get('x-snapshot-set-id')} ${price.headers.get('x-as-of')}`);
    check(!meta.headers.get('set-cookie') && !meta.headers.get('x-powered-by') && /^[0-9a-f-]{36}$/.test(meta.rid || ''), `${u.role}: one request id minted by Nest, no cookie or server banner from Python`);
    const models = await call('GET', '/api/m/models', { headers: u.jar });
    const gloss = await call('GET', '/api/m/glossary', { headers: u.jar });
    check(models.status === 200 && gloss.status === 200, `${u.role}: the catalog (/api/m/models, /api/m/glossary) is served`);
    const adminOnly = role === 'expert' ? 403 : 200;
    const mon = await call('GET', '/api/m/ops/monitor', { headers: u.jar });
    check(mon.status === adminOnly && (adminOnly === 200 || mon.json.code === 'forbidden_role'), `${u.role}: /api/m/ops/monitor is ${adminOnly}`, mon.status);
    const snaps = await call('GET', '/api/m/ops/snapshots', { headers: u.jar });
    check(snaps.status === adminOnly, `${u.role}: /api/m/ops/snapshots is ${adminOnly}`, snaps.status);
    const ov = await call('GET', '/api/ops/overview', { headers: u.jar });
    check(ov.status === adminOnly, `${u.role}: GET /api/ops/overview is ${adminOnly}`, ov.status);
    const ph = await call('GET', '/api/health/platform', { headers: u.jar });
    check(ph.status === adminOnly, `${u.role}: GET /api/health/platform is ${adminOnly}`, ph.status);
    const noCsrf = await call('POST', '/api/m/ops/jobs', { headers: u.jar, body: { kind: 'backtest.market' } });
    check(noCsrf.status === 403 && noCsrf.json.code === 'csrf_required', `${u.role}: a cookie POST to the gateway without X-VC-Csrf is 403 csrf_required`, noCsrf.status);
    if (role === 'expert') {
      save('error-403.json', mon);
      const withCsrf = await call('POST', '/api/m/ops/jobs', { headers: { ...u.jar, ...CSRF }, body: { kind: 'backtest.market' } });
      check(withCsrf.status === 403 && withCsrf.json.code === 'forbidden_role', 'expert: with the header the POST still stops at the role (403 forbidden_role)', withCsrf.status);
    }
    const users = await call('GET', '/api/users', { headers: u.jar });
    check(users.status === adminOnly, `${u.role}: GET /api/users is ${adminOnly} (admin and above)`, users.status);
  }
  const anon = await call('GET', '/api/m/lab/meta');
  check(anon.status === 401 && anon.json.code === 'auth_required', 'no session: /api/m/lab/meta is 401 auth_required');

  const ph = await call('GET', '/api/health/platform', { headers: U.admin.jar });
  check(ph.json && ph.json.gateway && ph.json.gateway.rules.every((r) => r.to === 'models') && !ph.json.gateway.table.error, 'platform health shows the gateway table in force: every family -> models, no refused edit', JSON.stringify(ph.json && ph.json.gateway && ph.json.gateway.rules));
  const ov = await call('GET', '/api/ops/overview', { headers: U.admin.jar });
  const workers = (ov.json && ov.json.workers && ov.json.workers.value) || [];
  const wl = JSON.stringify(workers.map((w) => `${w.worker}:${w.role}:${w.state}`));
  check(/estimate-1/.test(wl) && /batch-1/.test(wl), 'the ops overview lists the estimate and batch workers (heartbeats)', wl.slice(0, 300));
  const alive = (n) => { const w = workers.find((x) => x.worker === n); return !!w && w.state === 'alive'; };
  check(alive('estimate-1') && alive('batch-1'), 'estimate-1 and batch-1 are reported alive', wl.slice(0, 300));
  note(`ops overview attention: ${JSON.stringify((ov.json && ov.json.attention || []).map((a) => `${a.severity}:${a.code}`))}`);

  // the web app served by Nest (a real build when WEB_DIR is set)
  const idx = await call('GET', '/');
  check(idx.status === 200 && /text\/html/.test(idx.headers.get('content-type') || '') && /id="root"/.test(idx.text), 'GET / serves the web app (index.html)');
  check(/no-store/.test(idx.headers.get('cache-control') || ''), 'index.html is Cache-Control: no-store');
  const cfg = await call('GET', '/config.js');
  check(cfg.status === 200 && /no-store/.test(cfg.headers.get('cache-control') || ''), '/config.js is no-store');
  const asset = (idx.text.match(/\/assets\/[A-Za-z0-9._-]+\.js/) || [])[0];
  if (asset) {
    const a = await call('GET', asset);
    check(a.status === 200 && /javascript/.test(a.headers.get('content-type') || '') && !/no-store/.test(a.headers.get('cache-control') || ''), `a hashed asset (${asset}) is served without no-store`);
  } else bad('no /assets/*.js in index.html');
  const spa = await call('GET', '/some/deep/link');
  check(spa.status === 200 && /id="root"/.test(spa.text), 'a deep link outside /api falls back to the SPA');
  const api404 = await call('GET', '/api/does-not-exist', { headers: U.expert.jar });
  check(api404.status === 404 && api404.json && api404.json.code, '/api/** never falls back to the SPA (JSON 404)');
  const m404 = await call('GET', '/api/m/nothing/here', { headers: U.expert.jar });
  check(m404.status === 404 && m404.json && m404.json.code === 'not_found', 'an unknown /api/m path is 404 not_found');
  // the auth limits, on the stack's own Nest: a 2 MB body, and the sixth bad login of one address and e-mail in a minute
  const big = await call('POST', '/api/auth/login', { headers: { 'content-type': 'application/json' }, body: { email: 'x@y.z', password: 'p'.repeat(2 * 1024 * 1024) } });
  check(big.status === 413 && big.json && big.json.code === 'payload_too_large', 'a 2 MB body to /api/auth/login is 413 payload_too_large (the one error body)', big.status);
  const who = `p22i-nobody-${crypto.randomBytes(4).toString('hex')}${DOMAIN}`;
  const codes = [];
  for (let i = 0; i < 6; i++) {
    const r = await call('POST', '/api/auth/login', { body: { email: who, password: `wrong-${i}` } });
    codes.push(`${r.status}${r.json && r.json.code ? `:${r.json.code}` : ''}`);
    if (i === 5) check(r.status === 429 && r.json.code === 'login_throttled' && !!r.headers.get('retry-after'), 'the 6th bad login of one address and e-mail in a minute is 429 login_throttled with Retry-After', codes.join(' '));
  }
  check(codes.slice(0, 5).every((c) => c === '401:invalid_credentials'), 'the first five are plain 401 invalid_credentials', codes.join(' '));
  if (WEB_DIR) {
    const onDisk = fs.readFileSync(path.join(WEB_DIR, 'index.html'), 'utf8');
    check(onDisk === idx.text, 'what Nest serves at / is the index.html of apps/frontend-next/dist');
  }
}

// ------------------------------------------------------------------------------------------------------------------------------ B: price lookups
/** Follow a per-car route to its 200: 202 pending -> GET /api/jobs/<id> until succeeded -> repeat the original GET. */
async function lookup(u, url, { label, saveAs, maxMs = 180000 } = {}) {
  const steps = [];
  const t0 = Date.now();
  let r = await call('GET', url, { headers: u.jar });
  let jobSeen = null;
  const accepted = [];
  while (r.status === 202 && Date.now() - t0 < maxMs) {
    accepted.push(r);
    steps.push(`202:${r.json && r.json.status}${r.json && r.json.reason_code ? `/${r.json.reason_code}` : ''}`);
    if (r.json && r.json.status_url) {
      jobSeen = r.json.status_url;
      const js = await call('GET', r.json.status_url, { headers: u.jar });
      steps.push(`job:${js.json && js.json.status}`);
      if (js.json && js.json.status === 'failed') { bad(`${label}: the job failed: ${JSON.stringify(js.json.error)}`); break; }
    }
    await sleep(Math.min(5000, Math.max(700, ((r.json && r.json.poll_after_ms) || 1500))));
    r = await call('GET', url, { headers: u.jar });
  }
  steps.push(String(r.status));
  note(`${label}: ${steps.join(' ')} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  if (saveAs && r.status === 200) save(saveAs, r);
  return { r, accepted, jobSeen, steps, secs: (Date.now() - t0) / 1000 };
}

async function auditRows(db, rid) {
  const q = await db.query('SELECT actor, actor_role, action, resource_type, resource_id, outcome, detail FROM ops.audit_log WHERE request_id = $1', [rid]);
  return q.rows;
}

async function partB(U, db) {
  section('B. price lookups through the door: gateway -> Python -> job queue -> estimate worker -> cache');
  const gu = U.expert;
  const before = (await db.query("SELECT count(*)::int AS n FROM ops.job WHERE kind = 'price.estimate'")).rows[0].n;
  const url = `/api/m/lab/vinprice?vin=${GOLD}&as_of=${ASOF}&lang=en`;
  const g = await lookup(gu, url, { label: 'golden Camry', saveAs: 'golden.json' });
  check(g.r.status === 200, 'the golden Camry ends in 200', g.r.status);
  if (g.accepted.length) {
    const a = g.accepted.find((x) => x.json && x.json.status === 'pending') || g.accepted[0];
    save('202-accepted.json', a);
    check(a.headers.get('retry-after') && a.json.rid === a.rid, 'a 202 carries Retry-After and this request id');
    if (a.json.status === 'pending') check(/^\/api\/jobs\/j\d+$/.test(a.json.status_url || '') && a.headers.get('location') === a.json.status_url, 'a pending 202 names its job (status_url = Location = /api/jobs/j<n>)', JSON.stringify(a.json).slice(0, 200));
  } else note(`the golden Camry was answered inside the 2.5 s wait (priced by the estimate worker after the cache was emptied, or already cached): ${g.secs.toFixed(1)} s, no 202 this run`);
  if (g.jobSeen) {
    const js = await call('GET', g.jobSeen, { headers: gu.jar });
    save('job-status.json', js);
    check(js.status === 200 && js.json.status === 'succeeded' && js.json.kind === 'price.estimate' && js.json.queue === 'estimate' && /^\/api\//.test(js.json.result_url || ''), 'GET /api/jobs/<id>: succeeded, kind price.estimate, queue estimate, result_url set', JSON.stringify(js.json).slice(0, 300));
    const other = await call('GET', g.jobSeen, { headers: U.expert2.jar });
    check(other.status === 200 || other.status === 404, 'another expert gets the job or a plain 404 (never a 500)', other.status);
  }
  if (g.r.status === 200 && BASELINE) {
    const want = canon(path.join(BASELINE, 'vins100', `${GOLD}.json`));
    const got = canon(path.join(OUT, 'golden.json'));
    check(want === got, `the golden Camry through the whole door equals the P0.7 baseline (canonical sha256 ${got.slice(0, 16)})`, `baseline ${want.slice(0, 16)}`);
  }
  const again = await call('GET', url, { headers: gu.jar });
  check(again.status === 200 && again.headers.get('x-served-from') === 'cache', 'the same request again is a cache hit (X-Served-From: cache)', `${again.status} ${again.headers.get('x-served-from')}`);
  check(!!again.headers.get('x-snapshot-set-id') && !!again.headers.get('x-data-as-of') && again.headers.get('x-as-of') === ASOF, 'the answer carries X-Snapshot-Set-Id, X-Data-As-Of and X-As-Of');
  check(again.ms < 1500, `a cache hit answers fast (${again.ms} ms)`);

  // more cars, equal to the baseline
  const vins = fs.readFileSync(path.join(BTOOLS, 'vins100.txt'), 'utf8').split('\n').filter((l) => l && !l.startsWith('#') && l !== GOLD).slice(0, 3);
  for (const v of vins) {
    const res = await lookup(gu, `/api/m/lab/vinprice?vin=${v}&as_of=${ASOF}&lang=en`, { label: `VIN ${v.slice(0, 3)}...${v.slice(-4)}`, saveAs: `vin-${v}.json` });
    if (res.r.status === 200 && BASELINE) {
      const w = canon(path.join(BASELINE, 'vins100', `${v}.json`));
      const got = canon(path.join(OUT, `vin-${v}.json`));
      check(w === got, `VIN ${v.slice(0, 3)}...${v.slice(-4)} equals the baseline canonically`, `${got.slice(0, 12)} vs ${w.slice(0, 12)}`);
    } else bad(`VIN ${v.slice(0, 3)}...: no 200 (${res.r.status})`);
  }

  // dedupe: identical simultaneous lookups of a car that is not in the cache share ONE job
  const fresh = fs.readFileSync(path.join(BTOOLS, 'vins100.txt'), 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).slice(10, 40);
  // a repair figure nobody asked before makes the lookup a cache miss for certain (the repair is part of the cache key)
  const target = fresh[0];
  const repair = 700 + Math.floor(Math.random() * 90) * 10;
  const durl = `/api/m/lab/vinprice?vin=${target}&as_of=${ASOF}&lang=en&repair=${repair}`;
  const j0 = (await db.query("SELECT count(*)::int AS n FROM ops.job WHERE kind = 'price.estimate'")).rows[0].n;
  const users = [U.expert, U.expert2, U.admin, U.super];
  const first = await Promise.all(users.map((u) => call('GET', durl, { headers: u.jar })));
  const j1 = (await db.query("SELECT count(*)::int AS n FROM ops.job WHERE kind = 'price.estimate'")).rows[0].n;
  note(`4 users asked the same car at once: statuses ${first.map((x) => x.status).join(' ')}; price.estimate jobs created ${j1 - j0}`);
  check(first.every((x) => x.status === 200 || x.status === 202), 'every simultaneous identical lookup is 200 or 202 (never an error)');
  check(j1 - j0 <= 1, 'identical simultaneous lookups cause at most ONE job (dedupe_key)', `${j1 - j0}`);
  const fin = await lookup(U.expert, durl, { label: 'dedupe car after the job' });
  check(fin.r.status === 200, 'and the shared result is served to the next lookup (200)', fin.r.status);
  // a burst of DIFFERENT cars (three users, three cars each: the per-user limit is 3 in flight) is more than one estimate worker answers inside the 2.5 s
  // wait, so some of them come back 202 pending; each is followed through GET /api/jobs/<id> to a 200
  const burstVins = fresh.slice(1, 10);
  const burstRepair = repair + 10;
  const burstUrl = (v) => `/api/m/lab/vinprice?vin=${v}&as_of=${ASOF}&lang=en&repair=${burstRepair}`;
  const burstUsers = [U.expert, U.admin, U.super];
  const jb0 = (await db.query("SELECT count(*)::int AS n FROM ops.job WHERE kind = 'price.estimate'")).rows[0].n;
  const t0 = Date.now();
  const burst = await Promise.all(burstVins.map((v, i) => call('GET', burstUrl(v), { headers: burstUsers[i % 3].jar }).then((r) => ({ v, u: burstUsers[i % 3], r }))));
  const pend = burst.filter((x) => x.r.status === 202);
  note(`burst of 9 different cars: ${burst.map((x) => x.r.status).join(' ')} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  check(burst.every((x) => x.r.status === 200 || x.r.status === 202), 'every car of the burst is 200 or 202 (none "cannot value", none an error)');
  check(pend.length > 0, 'at least one lookup of the burst is 202 pending (one estimate worker, nine jobs)', `${pend.length}`);
  for (const x of pend.slice(0, 3)) {
    const j = x.r.json;
    check(j.status === 'pending' && /^j\d+$/.test(j.job_id) && j.status_url === `/api/jobs/${j.job_id}` && x.r.headers.get('location') === j.status_url && j.queue === 'estimate' && j.kind === 'price.estimate' && /^\/api\/m\/lab\/vinprice\?/.test(j.result_url), 'a pending 202 body names its job, queue, kind and result_url (Location header too)', JSON.stringify(j).slice(0, 220));
  }
  if (pend[0]) {
    save('202-pending.json', pend[0].r);
    const js0 = await call('GET', pend[0].r.json.status_url, { headers: pend[0].u.jar });   // the job while it is queued or running
    save('job-status.json', js0);
    check(js0.status === 200 && ['pending', 'running', 'succeeded'].includes(js0.json.status) && js0.json.kind === 'price.estimate' && js0.json.queue === 'estimate' && js0.json.rid === js0.rid, 'GET /api/jobs/<id> while the job waits: status pending/running, kind price.estimate, queue estimate, this request id', JSON.stringify(js0.json).slice(0, 240));
    const noSession = await call('GET', pend[0].r.json.status_url);
    check(noSession.status === 401, 'a job status needs a session (401 without one)');
  }
  // follow every pending one to the end
  let doneStatusUrl = null;
  for (const x of pend) {
    const fin2 = await lookup(x.u, burstUrl(x.v), { label: `burst car ${x.v.slice(0, 3)}...${x.v.slice(-4)}` });
    check(fin2.r.status === 200, 'the pending lookup ends in 200 after its job succeeded (status_url polled, original URL repeated)', fin2.r.status);
    doneStatusUrl = doneStatusUrl || x.r.json.status_url;
  }
  const jb1 = (await db.query("SELECT count(*)::int AS n FROM ops.job WHERE kind = 'price.estimate'")).rows[0].n;
  check(jb1 - jb0 === burstVins.length, `nine different cars made exactly nine jobs (${jb1 - jb0})`);
  if (doneStatusUrl) {
    const js1 = await call('GET', doneStatusUrl, { headers: U.admin.jar });
    save('job-status-done.json', js1);
    check(js1.status === 200 && js1.json.status === 'succeeded' && /^\/api\/m\/lab\/vinprice\?/.test(js1.json.result_url || '') && !!js1.json.finished_at, 'the finished job says succeeded with finished_at and result_url (an admin also sees requested_by)', JSON.stringify(js1.json).slice(0, 260));
    const jl = await call('GET', '/api/jobs?kind=price.estimate&limit=5', { headers: U.admin.jar });
    check(jl.status === 200 && JSON.stringify(jl.json).includes('price.estimate'), 'GET /api/jobs (admin) lists price.estimate jobs', jl.status);
    const jlx = await call('GET', '/api/jobs?limit=5', { headers: U.expert.jar });
    check(jlx.status === 403, 'GET /api/jobs is refused to an expert (403)', jlx.status);
  }
  // the per-user limit through the real gateway: one user, six slow lookups at once (cache misses wait 2.5 s for a worker): 3 may run, the rest wait 1.5 s for a place and are refused
  const slow = fresh.slice(12, 18).map((v) => `/api/m/lab/vinprice?vin=${v}&as_of=${ASOF}&lang=en&repair=${burstRepair + 10}`);
  const six = await Promise.all(slow.map((p) => call('GET', p, { headers: U.audit.jar })));
  note(`six slow lookups by one user at once: ${six.map((x) => x.status).join(' ')}`);
  const limited = six.filter((x) => x.status === 429);
  check(limited.length >= 1 && limited.every((x) => x.json.code === 'concurrency_limited' && x.json.params && x.json.params.limit === 3 && x.headers.get('retry-after') === '1'), 'a 4th lookup of one user is queued and then refused: 429 concurrency_limited, params.limit 3, Retry-After 1', limited.map((x) => `${x.status}:${x.json && x.json.code}`).join(' '));
  check(six.filter((x) => x.status !== 429).every((x) => x.status === 200 || x.status === 202), 'the other lookups of that user are 200 or 202');
  for (const p of slow) { const f = await lookup(U.audit, p, { label: 'slow car (drain)' }); if (f.r.status !== 200) bad(`a slow lookup did not end in 200 (${f.r.status})`); }
  const total = (await db.query("SELECT count(*)::int AS n FROM ops.job WHERE kind = 'price.estimate'")).rows[0].n;
  note(`price.estimate jobs in the stage database now: ${total} (${total - before} during this run)`);

  // /api/m/vin/{vin}: the Oracle's replacement, in-process resolver
  const vurl = `/api/m/vin/${GOLD}?as_of=${ASOF}&lang=en`;
  const v = await lookup(U.expert, vurl, { label: '/api/m/vin/{vin}', saveAs: 'vin-answer.json' });
  check(v.r.status === 200, '/api/m/vin/{vin} answers 200', v.r.status);
  if (v.r.status === 200) {
    const j = v.r.json || {};
    check(j.profile && j.verdict && j.max_bid && j.meta, 'the one VIN answer has profile, verdict, max_bid and meta', Object.keys(j).join(','));
    check(v.r.headers.get('x-served-from') && v.r.headers.get('x-snapshot-set-id'), 'it carries the facts headers');
    const mb = j.max_bid && j.max_bid.data ? j.max_bid.data.max_bid : undefined;
    const vm = j.verdict && j.verdict.max_bid;
    check(mb === undefined || vm === undefined || mb === vm, 'one max-bid function: verdict.max_bid equals max_bid.data.max_bid', `${vm} vs ${mb}`);
    check(!/walk_away|bid_above_current/.test(JSON.stringify(j.verdict && j.verdict.headline_code || '')) || (j.verdict.live_bid && j.verdict.live_bid.decision_use !== 'ignored'), 'an ignored (stale) bid never drives the headline');
  }
  const pr = await call('GET', `/api/m/vin/${GOLD}/profile?lang=en`, { headers: U.expert.jar });
  check(pr.status === 200, '/api/m/vin/{vin}/profile answers 200', pr.status);
  const nf = await call('GET', '/api/m/vin/1HGCM82633A000000', { headers: U.expert.jar });
  // (the Python router names the VIN in the message and params of its 404: the browser that asked gets its own VIN back; the LOGS must not hold it, checked in E)
  check(nf.status === 404 && nf.json.code === 'vin_not_found' && nf.json.rid === nf.rid, 'an unknown VIN is 404 vin_not_found with this request id', nf.status);
  const badVin = await call('GET', '/api/m/vin/not-a-vin!', { headers: U.expert.jar });
  check(badVin.status === 404 || badVin.status === 422, 'a malformed VIN is refused at the door', badVin.status);
  const asofBad = await call('GET', `/api/m/vin/${GOLD}?as_of=2026-02-30`, { headers: U.expert.jar });
  check(asofBad.status === 422 && asofBad.json.code === 'as_of_invalid', 'a bad as_of is 422 as_of_invalid');
}

// ------------------------------------------------------------------------------------------------------------------------------ C: audit
async function partC(U, db) {
  section('C. audit: one row per audited request, before the answer, and fail closed');
  const u = U.audit;
  const urls = [
    ['lab.vinprice', `/api/m/lab/vinprice?vin=${GOLD}&as_of=${ASOF}&lang=en`],
    ['vin.answer', `/api/m/vin/${GOLD}?as_of=${ASOF}&lang=en`],
    ['vin.profile', `/api/m/vin/${GOLD}/profile?lang=en`],
  ];
  for (const [id, url] of urls) {
    const r = await call('GET', url, { headers: u.jar });
    const rows = await auditRows(db, r.rid); // queried the moment the answer arrived
    check(r.status === 200 || r.status === 202, `${id}: answered ${r.status}`);
    check(rows.length === 1, `${id}: exactly ONE audit row exists when the answer has arrived (matched by X-Request-Id)`, `${rows.length} rows`);
    if (rows[0]) {
      check(rows[0].actor === u.email && rows[0].resource_type === 'vin' && rows[0].resource_id === GOLD && rows[0].outcome === 'ok', `${id}: the row names the user, the VIN (upper case) and outcome ok`, JSON.stringify(rows[0]).slice(0, 200));
      check(!/cookie|authorization|password|token/i.test(JSON.stringify(rows[0].detail)), `${id}: no credential in detail`);
    }
  }
  const meta = await call('GET', '/api/m/lab/meta', { headers: u.jar });
  check((await auditRows(db, meta.rid)).length === 0, 'a route that is not audited (lab.meta) leaves no row');
  const refused = await call('POST', '/api/m/ops/jobs', { headers: { ...u.jar, ...CSRF }, body: { kind: 'backtest.market' } });
  const rr = await auditRows(db, refused.rid);
  check(refused.status === 403 && rr.length === 1 && rr[0].action.includes('enqueue') && rr[0].outcome === 'denied', 'a refused admin write (expert POST /m/ops/jobs) is audited once as denied', `${refused.status} ${JSON.stringify(rr).slice(0, 160)}`);

  // fail closed: a VIN read is not served when its row cannot be stored (the owner revokes INSERT from itself for a moment)
  const had = (await db.query("SELECT has_table_privilege(current_user, 'ops.audit_log', 'INSERT') AS p")).rows[0].p;
  check(had === true, 'precondition: the API role may INSERT into ops.audit_log');
  if (had) {
    await db.query('REVOKE INSERT ON ops.audit_log FROM CURRENT_USER');
    try {
      await sleep(200);
      const r = await call('GET', urls[0][1], { headers: u.jar });
      save('audit-failclosed.json', r);
      check(r.status === 500 && r.json && r.json.code === 'internal_error', 'AUDIT FAIL CLOSED through the gateway: the VIN read is 500 internal_error when its row cannot be written', `${r.status}`);
      check(!/"unit"|"estimate"|"s3"|price/i.test(r.text), 'and the body holds no price data');
      const r2 = await call('GET', urls[1][1], { headers: u.jar });
      check(r2.status === 500, '/api/m/vin/{vin} is refused the same way', r2.status);
      const ok2 = await call('GET', '/api/m/lab/meta', { headers: u.jar });
      check(ok2.status === 200, 'a route that needs no audit row still works meanwhile');
    } finally {
      await db.query('GRANT INSERT ON ops.audit_log TO CURRENT_USER');
    }
    const back = (await db.query("SELECT has_table_privilege(current_user, 'ops.audit_log', 'INSERT') AS p")).rows[0].p;
    check(back === true, 'INSERT on ops.audit_log is granted back');
    await sleep(200);
    const r3 = await call('GET', urls[0][1], { headers: u.jar });
    check(r3.status === 200 && (await auditRows(db, r3.rid)).length === 1, 'after the grant the lookup is served again and audited');
  }
  const dup = await db.query("SELECT request_id, count(*)::int AS n FROM ops.audit_log WHERE actor LIKE $1 AND request_id IS NOT NULL GROUP BY request_id HAVING count(*) > 1", [`%${DOMAIN}`]);
  check(dup.rows.length === 0, 'no request of this run has two audit rows', JSON.stringify(dup.rows.slice(0, 3)));
}

// ------------------------------------------------------------------------------------------------------------------------------ D: old-upstream mode
async function partD(U) {
  section('D. the old-upstream mode on the same stack (stub upstream on a stage port), and the flip back');
  const seen = [];
  const stub = http.createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, headers: req.headers });
    const body = JSON.stringify({ stub: true, path: req.url });
    res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'leak=1', 'access-control-allow-origin': '*' });
    res.end(body);
  });
  await new Promise((r) => stub.listen(STUB_PORT, '127.0.0.1', r));
  const mode = (...args) => execFileSync('bash', [MODE_SH, ...args], { encoding: 'utf8' });
  try {
    mode('legacy-stub', String(STUB_PORT));
    await sleep(1800);
    const meta = await call('GET', '/api/m/lab/meta', { headers: U.expert.jar });
    check(meta.status === 200 && meta.json && meta.json.stub === true && meta.headers.get('x-served-from') === 'legacy_upstream', 'legacy mode: /api/m/lab/meta is translated to the old service and says X-Served-From: legacy_upstream', `${meta.status} ${meta.headers.get('x-served-from')}`);
    check(seen.length > 0 && seen[0].url === '/api/meta' && seen[0].method === 'GET', 'the old service saw GET /api/meta (/m/lab/X -> /api/X)', JSON.stringify(seen[0] && seen[0].url));
    const h = seen[0] ? seen[0].headers : {};
    check(!h.cookie && !h.authorization && !h['x-vc-csrf'] && !h['x-platform-identity'] && !h['x-service-token'], 'no cookie, Authorization, CSRF header or identity assertion reaches an old service');
    check(!meta.headers.get('set-cookie') && !meta.headers.get('access-control-allow-origin'), 'an old service cannot set a cookie or CORS header in the browser');
    const pr = await call('GET', `/api/m/lab/price?unit=${encodeURIComponent('TOYOTA Camry [XV50]')}&year=2015&mileage=120000&as_of=2026-10-12&lang=en`, { headers: U.expert.jar });
    const priceSeen = seen.find((s) => s.url.startsWith('/api/price'));
    check(pr.status === 200 && priceSeen && /[?&]asof=2026-10-12/.test(priceSeen.url) && pr.headers.get('x-snapshot-set-id') === 'legacy' && pr.headers.get('x-as-of') === '2026-10-12', 'as_of is sent in the old spelling (asof) and the answer says snapshot set "legacy"', priceSeen && priceSeen.url);
    const vin = await call('GET', `/api/m/vin/${GOLD}?lang=en`, { headers: U.expert.jar });
    check(vin.status === 200 && seen.some((s) => s.url.startsWith(`/api/vin/${GOLD}`)), '/api/m/vin/{vin} goes to /api/vin/{vin} of the old Oracle route', vin.status);
    const mon = await call('GET', '/api/m/ops/training', { headers: U.admin.jar });
    check(mon.status === 200 && seen.some((s) => s.url === '/api/training'), '/api/m/ops/training goes to /api/training of the old monitor', mon.status);
    const post = await call('POST', '/api/m/ops/jobs', { headers: { ...U.super.jar, ...CSRF }, body: { kind: 'backtest.market' } });
    check(post.status === 503 && post.json.code === 'models_unavailable' && !seen.some((s) => s.method === 'POST'), 'a POST is never sent to an old service: 503 models_unavailable', post.status);
    const fresh = await call('GET', '/api/m/freshness', { headers: U.expert.jar });
    check(fresh.status === 503 && fresh.json.code === 'models_unavailable', 'a route the old services do not have says 503 models_unavailable');
    const ex = await call('GET', '/api/m/ops/monitor', { headers: U.expert.jar });
    check(ex.status === 403, 'the role check is the same in legacy mode (expert: 403)');
    const ph = await call('GET', '/api/health/platform', { headers: U.admin.jar });
    const ups = (ph.json && ph.json.gateway && ph.json.gateway.upstreams) || [];
    check(ups.some((x) => x.kind === 'legacy' && String(x.url).endsWith(`:${STUB_PORT}`)), 'platform health shows the legacy upstreams of the table in force', JSON.stringify(ups).slice(0, 200));
    const nBefore = seen.length;
    mode('models');
    await sleep(1800);
    const back = await call('GET', PRICE, { headers: U.expert.jar });
    check(back.status === 200 && back.headers.get('x-served-from') === 'computed' && /^\d+$/.test(back.headers.get('x-snapshot-set-id') || ''), 'flipped back to the merged app with no restart: X-Served-From: computed and a real snapshot set id', `${back.status} ${back.headers.get('x-served-from')}`);
    check(seen.length === nBefore, 'and the stub was not asked again after the flip');
  } finally {
    mode('models');
    await new Promise((r) => stub.close(r));
    await sleep(1500);
  }
  const fin = await call('GET', '/api/m/lab/meta', { headers: U.expert.jar });
  check(fin.status === 200 && fin.headers.get('x-served-from') !== 'legacy_upstream' && !(fin.json && fin.json.stub), 'the stage table is back in models mode');
}

// ------------------------------------------------------------------------------------------------------------------------------ E: health, metrics, logs
async function partE(U) {
  section('E. metrics and the request log');
  const m = await call('GET', '/metrics');
  check(m.status === 200 && /^# (HELP|TYPE)/m.test(m.text), 'GET /metrics (loopback, no proxy header) is Prometheus text');
  check(m.text.includes('/api/m/lab/vinprice') && m.text.includes('/api/m/vin/{vin}'), 'request counters are labelled by the real gateway route template (/api/m/lab/vinprice, /api/m/vin/{vin})');
  check(!m.text.includes(GOLD) && !/@p22i-e2e/.test(m.text), 'no VIN and no email in any metric label');
  const proxied = await call('GET', '/metrics', { headers: { 'x-forwarded-for': '10.1.2.3' } });
  check(proxied.status === 404, '/metrics is hidden (404) from a request that carries a proxy header');
  const spa = await call('GET', '/metrics');
  check(!/<div id="root"/.test(spa.text), '/metrics is not swallowed by the SPA fallback');
  if (API_LOG && fs.existsSync(API_LOG)) {
    const log = fs.readFileSync(API_LOG, 'utf8');
    check(!log.includes(GOLD) && !log.includes('1HGCM82633A000000'), 'the API log holds no VIN (route templates only; the 5xx lines of the audit fail-closed test included)');
    check(!/@p22i-e2e\.invalid/.test(log.split('\n').filter((l) => l.includes('"msg":"request"')).join('\n')), 'the request log lines hold no email');
    const line = log.split('\n').filter((l) => l.includes('"route":"/api/m/lab/vinprice"')).pop();
    check(!!line, 'a request log line names the route /api/m/lab/vinprice');
    if (line) {
      let o = null; try { o = JSON.parse(line); } catch { /* ignore */ }
      check(o && o.rid && o.status && o.ms !== undefined, 'the line is JSON with rid, status and ms', line.slice(0, 160));
    }
    const jobLine = log.split('\n').filter((l) => l.includes('"job":"j')).pop();
    check(!!jobLine, 'a 202 is logged with its job id (res.locals.jobId)');
    const gw = log.split('\n').filter((l) => l.includes('"ev":"gateway"') || l.includes('\\"ev\\":\\"gateway\\"'));
    note(`gateway log lines: ${gw.length}`);
    // one line is written while app.module.ts is still being imported, before Nest's logger exists (common/web-static.ts, "Serving the web app from ...")
    const nonJson = log.split('\n').filter((l) => l.trim() && !l.trim().startsWith('{') && !l.includes('[WebStatic]'));
    check(nonJson.length === 0, 'every line of the API log is JSON (LOG_FORMAT=json; the one import-time WebStatic line excepted)', nonJson.slice(0, 2).join(' | ').slice(0, 200));
  } else note('API_LOG not set: log checks skipped');
}

// ------------------------------------------------------------------------------------------------------------------------------ F: logout of a disabled user, rate limit
async function partF(U, db) {
  section('F. a disabled user is logged out of /api/m; 120 per minute per user');
  const a = await call('GET', '/api/m/lab/meta', { headers: U.disable.jar });
  check(a.status === 200, 'before: the user reads /api/m/lab/meta');
  await db.query('UPDATE users SET is_active = false WHERE id = $1', [U.disable.id]);
  const t0 = Date.now();
  let secs = null;
  while (Date.now() - t0 < 12000) {
    const x = await call('GET', '/api/m/lab/meta', { headers: U.disable.jar });
    if (x.status === 401) { secs = (Date.now() - t0) / 1000; check(x.json.code === 'account_disabled', 'the answer is 401 account_disabled'); break; }
    await sleep(500);
  }
  check(secs !== null && secs <= 10, `disabling a user in the database logs them out through the gateway within 10 s (measured ${secs === null ? 'never' : secs.toFixed(1)} s)`);

  let first429 = 0;
  let n = 0;
  for (let i = 1; i <= 125; i++) {
    const r = await call('GET', '/api/m/lab/meta', { headers: U.rate.jar });
    n = i;
    if (r.status === 429) { first429 = i; check(r.json.code === 'rate_limited' && !!r.headers.get('retry-after'), 'the 429 is rate_limited with Retry-After'); break; }
  }
  check(first429 === 121, 'the 121st request in a minute is 429 rate_limited (120 are allowed)', `first 429 at request ${first429 || 'none'} of ${n}`);
  const other = await call('GET', '/api/m/lab/meta', { headers: U.expert2.jar });
  check(other.status === 200, 'the limit is per user: another user is not affected');
  const nest = await call('GET', '/api/auth/me', { headers: U.rate.jar });
  check(nest.status === 200, 'the limit applies to /api/m only: the same user can still call /api/auth/me');
}

main().catch((e) => { console.error(`integration crashed: ${e.stack || e.message}`); process.exit(2); });

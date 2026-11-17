'use strict';
// Health: unit tests of readiness, the platform check, metrics, the /metrics gate, the request log line and the JSON logger.
// A fake database and fake collaborators; no Postgres, no network.   node --test src/health/test/unit.test.js   (needs `nest build`)
require('reflect-metadata');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { EventEmitter } = require('events');

const dist = (p) => require(path.join(__dirname, '..', '..', '..', 'dist', p));
const { HealthService } = dist('health/health.service');
const { MetricsService } = dist('health/metrics.service');
const { metricsAllowed, metricsHandler } = dist('health/metrics.route');
const { requestLogMiddleware, routeLabel } = dist('health/request-log.middleware');
const { JsonLogger, maskSecrets } = dist('health/json-logger');
const { currentRid, requestContext } = dist('health/request-context');
const { HealthController } = dist('health/health.controller');
const { discoverMigrations } = dist('platform-db/migrator');
const { REQUIRED_CONTRACTS } = dist('platform-db/contract.service');

const cfg = (o = {}) => ({ get: (k, d) => (o[k] !== undefined ? o[k] : d) });
const SQL_DIR = path.join(__dirname, '..', '..', '..', 'dist', 'platform-db', 'sql');

// ---- readiness ----------------------------------------------------------------------------------------------------------------------
function ledgerDb(o = {}) {
  const files = discoverMigrations(SQL_DIR);
  const rows = files
    .filter((f) => !(o.skip || []).includes(`${f.schema}/${f.id}`))
    .map((f) => ({ schema: f.schema, id: f.id, sha256: (o.drift || []).includes(`${f.schema}/${f.id}`) ? 'f'.repeat(64) : f.sha256, kind: 'sql', applied_at: new Date() }));
  if (o.extra) rows.push({ schema: 'ops', id: '0999_from_a_newer_release', sha256: 'a'.repeat(64), kind: 'sql', applied_at: new Date() });
  rows.push({ schema: 'typeorm', id: '_baseline', sha256: 'b'.repeat(64), kind: 'baseline', applied_at: new Date() });
  const contracts = o.contracts ?? Object.entries(REQUIRED_CONTRACTS).map(([name, version]) => ({ name, version }));
  const calls = { select1: 0, total: 0 };
  return {
    calls,
    files: files.length,
    async query(sql) {
      calls.total++;
      if (/^SELECT 1$/.test(sql.trim())) {
        calls.select1++;
        if (o.down) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
        return [{}];
      }
      if (sql.includes('to_regclass')) return [{ present: true }];
      if (sql.includes('FROM ops.schema_migrations')) return rows;
      if (sql.includes('FROM ops.contract')) return contracts;
      throw new Error(`unexpected: ${sql.slice(0, 50)}`);
    },
  };
}
const probe = (o = {}) => ({ status: async () => ({ configured: true, reachable: true, ready: true, state: 'ready', store_generation: 2, checked_at: 'now', ...o }) });
const health = (db, env = {}, models = probe(), ops = { snapshot: async () => { throw new Error('not used'); } }) => new HealthService(db, cfg(env), ops, models);

test('the build carries the SQL files the readiness check compares with the ledger', () => {
  assert.ok(discoverMigrations(SQL_DIR).length >= 20);
});

test('ready: everything fine is 200 ok with booleans only', async () => {
  const r = await health(ledgerDb()).ready();
  assert.equal(r.httpStatus, 200);
  assert.deepEqual(r.body, { status: 'ok', db: true, migrations: true, models: true });
});

test('ready: the models service does NOT decide the status by default (degraded, still 200), and does with HEALTH_READY_REQUIRES_MODELS=true', async () => {
  const down = probe({ reachable: false, ready: false, reason: 'connection refused or failed' });
  const a = await health(ledgerDb(), {}, down).ready();
  assert.deepEqual([a.httpStatus, a.body], [200, { status: 'degraded', db: true, migrations: true, models: false }]);
  const b = await health(ledgerDb(), { HEALTH_READY_REQUIRES_MODELS: 'true' }, down).ready();
  assert.deepEqual([b.httpStatus, b.body], [503, { status: 'degraded', db: true, migrations: true, models: false }]);
  const c = await health(ledgerDb(), { HEALTH_READY_REQUIRES_MODELS: 'true' }, probe()).ready();
  assert.equal(c.httpStatus, 200);
});

test('ready: a database that does not answer is 503 unavailable and the migrations are not even asked', async () => {
  const db = ledgerDb({ down: true });
  const r = await health(db).ready();
  assert.deepEqual([r.httpStatus, r.body], [503, { status: 'unavailable', db: false, migrations: false, models: true }]);
  assert.equal(db.calls.total, 1);
});

test('ready: pending or drifted migrations and an old contract are 503; a newer database is fine', async () => {
  const first = discoverMigrations(SQL_DIR).filter((f) => f.schema === 'ops').slice(-1)[0];
  const key = `${first.schema}/${first.id}`;
  const pending = await health(ledgerDb({ skip: [key] })).ready();
  assert.deepEqual([pending.httpStatus, pending.body.status, pending.body.migrations], [503, 'unavailable', false]);
  const drift = await health(ledgerDb({ drift: [key] })).ready();
  assert.deepEqual([drift.httpStatus, drift.body.migrations], [503, false]);
  const old = await health(ledgerDb({ contracts: [{ name: 'ops', version: 1 }, { name: 'models', version: 2 }] })).ready();
  assert.deepEqual([old.httpStatus, old.body.migrations], [503, false]);
  const missing = await health(ledgerDb({ contracts: [] })).ready();
  assert.equal(missing.httpStatus, 503);
  const newer = health(ledgerDb({ extra: true }));
  assert.equal((await newer.ready()).httpStatus, 200);
  const m = await newer.migrations();
  assert.deepEqual(m.newer_in_database, ['ops/0999_from_a_newer_release']);
  assert.deepEqual(m.pending, []);
});

test('HEALTH_READY_REQUIRES_MIGRATIONS=false lets an instance serve on a database it does not match, and still reports migrations:false', async () => {
  const first = discoverMigrations(SQL_DIR).filter((f) => f.schema === 'ops').slice(-1)[0];
  const db = ledgerDb({ skip: [`${first.schema}/${first.id}`] });
  const r = await health(db, { HEALTH_READY_REQUIRES_MIGRATIONS: 'false' }).ready();
  assert.deepEqual([r.httpStatus, r.body], [200, { status: 'degraded', db: true, migrations: false, models: true }]);
  const gone = await health(ledgerDb({ down: true }), { HEALTH_READY_REQUIRES_MIGRATIONS: 'false' }).ready();
  assert.equal(gone.httpStatus, 503, 'the database still decides');
});

test('ready: the answers are cached (a probe every second does not become a query every second)', async () => {
  const db = ledgerDb();
  const h = health(db);
  await h.ready();
  const total = db.calls.total;
  await h.ready();
  await h.ready();
  assert.equal(db.calls.total, total);
});

test('migrations(): a ledger that cannot be read is "not current" with a reason, never a throw', async () => {
  const db = { query: async (sql) => { if (/^SELECT 1$/.test(sql.trim())) return [{}]; throw new Error('relation "ops.schema_migrations" does not exist'); } };
  const h = health(db);
  const m = await h.migrations();
  assert.equal(m.current, false);
  assert.match(m.reason, /could not be read/);
  assert.equal((await h.ready()).httpStatus, 503);
});

// ---- platform ------------------------------------------------------------------------------------------------------------------------
const snapshot = (o = {}) => ({
  generated_at: 'now',
  database: { ok: true, latency_ms: 3 },
  queues: { ok: true, value: [] },
  workers: { ok: true, value: [] },
  models: { configured: true, reachable: true, ready: true, state: 'ready', store_generation: 2, checked_at: 'now' },
  serving: { ok: true, value: { serving: null, previous: null } },
  backup: { configured: false },
  nightly: { ok: true, value: { max_age_h: 36, steps: [], recent_runs: [] } },
  audit: { ok: true, value: { rows_24h: 0, last_at: null, written_by_this_process: 0, failed_by_this_process: 0 } },
  attention: [],
  ...o,
});
test('platform(): ok, degraded and down', async () => {
  const mk = (snap, db = ledgerDb()) => health(db, {}, probe(), { snapshot: async () => snap });
  const ok = await mk(snapshot()).platform();
  assert.equal(ok.status, 'ok');
  assert.deepEqual(ok.ready, { status: 'ok', db: true, migrations: true, models: true, models_required: false });
  assert.equal(ok.migrations.current, true);
  assert.equal(ok.overview.attention, undefined, 'attention is a top-level field, not repeated inside overview');
  assert.equal(ok.scheduler_enabled, true);
  assert.ok(ok.checks.every((c) => c.ok));

  const warn = await mk(snapshot({ attention: [{ severity: 'warn', code: 'snapshot_old', message: 'old' }] })).platform();
  assert.equal(warn.status, 'degraded');
  assert.equal(warn.checks.find((c) => c.name === 'snapshot_old').ok, false);

  const modelsDown = await mk(snapshot({ models: { configured: true, reachable: false, ready: false, reason: 'no answer in time', checked_at: 'now' } })).platform();
  assert.equal(modelsDown.status, 'degraded');
  assert.match(modelsDown.checks.find((c) => c.name === 'models').detail, /not reachable: no answer in time/);

  const first = discoverMigrations(SQL_DIR).slice(-1)[0];
  const down = await mk(snapshot(), ledgerDb({ skip: [`${first.schema}/${first.id}`] })).platform();
  assert.equal(down.status, 'down');
  assert.deepEqual(down.migrations.pending, [`${first.schema}/${first.id}`]);

  await assert.rejects(health(ledgerDb(), {}, probe(), { snapshot: async () => { throw Object.assign(new Error('x'), { code: 'ECONNREFUSED' }); } }).platform());
  assert.equal((await health(ledgerDb(), { SCHEDULER_ENABLED: 'false' }, probe(), { snapshot: async () => snapshot() }).platform()).scheduler_enabled, false);
});

test('the health routes: live and ready are public, platform is admin and above', () => {
  const pub = (n) => Reflect.getMetadata('isPublic', HealthController.prototype[n]);
  assert.equal(pub('live'), true);
  assert.equal(pub('ready'), true);
  assert.equal(pub('platform'), undefined);
  assert.deepEqual(Reflect.getMetadata('roles', HealthController.prototype.platform), ['admin', 'superadmin']);
  assert.equal(Reflect.getMetadata('roles', HealthController.prototype.ready), undefined);
  assert.equal(Reflect.getMetadata('path', HealthController), 'health');
});

// ---- metrics ----------------------------------------------------------------------------------------------------------------------------
const opsFor = (snap) => ({ snapshot: async () => { if (snap instanceof Error) throw snap; return snap; } });
test('metrics: request counters and histogram buckets, label escaping, bounded route labels', async () => {
  const m = new MetricsService(opsFor(new Error('db down')), { status: async () => ({ ready: false }) });
  m.observe('GET', '/api/dealers/:id', 200, 0.03);
  m.observe('GET', '/api/dealers/:id', 200, 0.7);
  m.observe('GET', '/api/dealers/:id', 404, 0.001);
  m.observe('POST', '/api/odd"route\\x', 201, 12);
  const text = await m.render();
  assert.match(text, /^vc_http_requests_total\{method="GET",route="\/api\/dealers\/:id",status="200"\} 2$/m);
  assert.match(text, /^vc_http_requests_total\{method="GET",route="\/api\/dealers\/:id",status="404"\} 1$/m);
  assert.match(text, /^vc_http_requests_total\{method="POST",route="\/api\/odd\\"route\\\\x",status="201"\} 1$/m);
  assert.match(text, /^vc_http_request_duration_seconds_bucket\{method="GET",route="\/api\/dealers\/:id",le="0.025"\} 1$/m);
  assert.match(text, /^vc_http_request_duration_seconds_bucket\{method="GET",route="\/api\/dealers\/:id",le="1"\} 3$/m);
  assert.match(text, /^vc_http_request_duration_seconds_bucket\{method="GET",route="\/api\/dealers\/:id",le="\+Inf"\} 3$/m);
  assert.match(text, /^vc_http_request_duration_seconds_count\{method="GET",route="\/api\/dealers\/:id"\} 3$/m);
  assert.match(text, /^vc_http_request_duration_seconds_bucket\{method="POST",route=".*",le="30"\} 1$/m);
  assert.match(text, /^# TYPE vc_http_requests_total counter$/m);
  assert.match(text, /^vc_db_up 0$/m, 'a snapshot that cannot be read says the database is down');
  assert.match(text, /^vc_models_ready 0$/m);
  assert.ok(!/vc_jobs_queued/.test(text));
  assert.ok(text.endsWith('\n'));
  for (let i = 0; i < 320; i++) m.observe('GET', `/r/${i}`, 200, 0.01);
  const many = await m.render();
  assert.ok(many.includes('route="other"'));
  const routes = new Set([...many.matchAll(/vc_http_requests_total\{method="GET",route="([^"]*)"/g)].map((x) => x[1]));
  assert.ok(routes.size <= 302, `routes ${routes.size}`);
});

test('metrics: the gauges come from the platform snapshot', async () => {
  const snap = snapshot({
    database: { ok: true, latency_ms: 12 },
    queues: { ok: true, value: [{ queue: 'batch', queued: 3, scheduled: 0, running: 1, failed_24h: 2, succeeded_24h: 9, oldest_pending_s: 61, longest_running_s: 5, workers_alive: 1 }, { queue: 'scrape', queued: 0, scheduled: 0, running: 0, failed_24h: 0, succeeded_24h: 0, oldest_pending_s: null, longest_running_s: null, workers_alive: 0 }] },
    workers: { ok: true, value: [{ worker: 'a', role: 'batch', state: 'alive' }, { worker: 'b', role: 'batch', state: 'stale' }, { worker: 'c', role: null, state: 'alive' }] },
    serving: { ok: true, value: { serving: { snapshot_set_id: 7, promoted_age_s: 100, data_age_days: 4 }, previous: null } },
    backup: { configured: true, age_s: 5000 },
    nightly: { ok: true, value: { max_age_h: 36, steps: [{ kind: 'derive.chain', state: 'succeeded', stale: false }, { kind: 'freshness.gate', state: 'failed', stale: false }], recent_runs: [] } },
    attention: [{ severity: 'warn', code: 'a', message: '' }, { severity: 'critical', code: 'b', message: '' }, { severity: 'warn', code: 'c', message: '' }],
  });
  const m = new MetricsService(opsFor(snap), { status: async () => ({ ready: true }) }, { stats: { written: 5, failed: 1, suppressed: 2 } });
  const t = await m.render();
  const has = (re) => assert.match(t, re);
  has(/^vc_db_up 1$/m);
  has(/^vc_db_latency_seconds 0\.012$/m);
  has(/^vc_models_ready 1$/m);
  has(/^vc_jobs_queued\{queue="batch"\} 3$/m);
  has(/^vc_jobs_running\{queue="batch"\} 1$/m);
  has(/^vc_jobs_failed_24h\{queue="batch"\} 2$/m);
  has(/^vc_jobs_oldest_pending_seconds\{queue="batch"\} 61$/m);
  has(/^vc_jobs_oldest_pending_seconds\{queue="scrape"\} 0$/m);
  has(/^vc_workers_alive\{role="batch"\} 1$/m);
  has(/^vc_workers_alive\{role="unknown"\} 1$/m);
  has(/^vc_serving_snapshot_promoted_age_seconds\{snapshot_set_id="7"\} 100$/m);
  has(/^vc_serving_snapshot_data_age_days\{snapshot_set_id="7"\} 4$/m);
  has(/^vc_backup_age_seconds 5000$/m);
  has(/^vc_nightly_step_ok\{kind="derive\.chain"\} 1$/m);
  has(/^vc_nightly_step_ok\{kind="freshness\.gate"\} 0$/m);
  has(/^vc_attention_items\{severity="warn"\} 2$/m);
  has(/^vc_attention_items\{severity="critical"\} 1$/m);
  has(/^vc_audit_rows_total\{result="written"\} 5$/m);
  has(/^vc_audit_rows_total\{result="failed"\} 1$/m);
  has(/^vc_audit_rows_total\{result="suppressed"\} 2$/m);
  has(/^vc_process_resident_memory_bytes \d+$/m);
  for (const line of t.split('\n').filter((l) => l && !l.startsWith('#'))) assert.match(line, /^[a-z0-9_]+(\{[^}]*\})? -?[0-9.e+-]+$/, line);
});

test('/metrics gate: no proxy headers, or the token; otherwise it looks like an unknown route', async () => {
  const off = { enabled: true, token: null, allowForwarded: false };
  const req = (headers = {}) => ({ headers, rid: 'r1' });
  assert.equal(metricsAllowed(req(), off), true);
  assert.equal(metricsAllowed(req({ 'x-forwarded-for': '1.2.3.4' }), off), false);
  assert.equal(metricsAllowed(req({ forwarded: 'for=1.2.3.4' }), off), false);
  assert.equal(metricsAllowed(req({ 'x-real-ip': '1.2.3.4' }), off), false);
  assert.equal(metricsAllowed(req({ 'x-forwarded-for': '1.2.3.4' }), { ...off, allowForwarded: true }), true);
  assert.equal(metricsAllowed(req(), { ...off, enabled: false }), false);
  const tok = { enabled: true, token: 't'.repeat(24), allowForwarded: false };
  assert.equal(metricsAllowed(req(), tok), false);
  assert.equal(metricsAllowed(req({ authorization: 'Bearer ' + 't'.repeat(24) }), tok), true);
  assert.equal(metricsAllowed(req({ authorization: 'Bearer ' + 't'.repeat(23) }), tok), false);
  assert.equal(metricsAllowed(req({ authorization: 't'.repeat(24) }), tok), false);
  assert.equal(metricsAllowed(req({ authorization: 'Bearer ' + 't'.repeat(24), 'x-forwarded-for': '9.9.9.9' }), tok), true, 'with a token the proxy headers do not matter');

  const m = new MetricsService(opsFor(snapshot()), { status: async () => ({ ready: true }) });
  const res = () => {
    const r = { headers: {}, code: 0, body: null };
    r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; };
    r.status = (c) => { r.code = c; return r; };
    r.json = (b) => { r.body = b; return r; };
    r.end = (b) => { r.body = b; return r; };
    return r;
  };
  const h = metricsHandler(m, off);
  const okRes = res();
  await h(req(), okRes);
  assert.equal(okRes.code, 200);
  assert.match(okRes.headers['content-type'], /^text\/plain; version=0\.0\.4/);
  assert.match(okRes.body, /vc_db_up 1/);
  const no = res();
  await h(req({ 'x-forwarded-for': '8.8.8.8' }), no);
  assert.deepEqual([no.code, no.body.code, no.body.rid], [404, 'not_found', 'r1']);
});

// ---- request log -----------------------------------------------------------------------------------------------------------------------
function exchange(opts) {
  const lines = [];
  const observed = [];
  const mw = requestLogMiddleware({ enabled: opts.enabled !== false, sink: (l) => lines.push(l), metrics: { observe: (...a) => observed.push(a) } });
  const req = { method: opts.method || 'GET', originalUrl: opts.url, route: opts.route === undefined ? undefined : { path: opts.route }, rid: 'rid-9', user: opts.user, serviceClient: opts.service };
  const res = new EventEmitter();
  res.statusCode = opts.status ?? 200;
  res.locals = opts.locals || {};
  const headers = { ...(opts.headers || {}) };
  res.getHeader = (k) => headers[k.toLowerCase()];
  let during;
  mw(req, res, () => { during = currentRid(); });
  res.emit('finish');
  return { lines: lines.map((l) => JSON.parse(l)), raw: lines, observed, during };
}

test('request log: one JSON line with the contract fields, the template and no query, header or body', () => {
  const x = exchange({
    url: '/api/dealers/42?manager=giorgi&token=abc123&vin=1HGCM82633A004352',
    route: '/api/dealers/:id',
    user: { id: 3, role: 'expert', email: 'private@x.test' },
    headers: { 'x-snapshot-set-id': '7', 'x-served-from': 'cache', 'content-length': '123' },
    locals: { jobId: 'j55' },
  });
  assert.equal(x.during, 'rid-9', 'the request id is in scope while the request is handled');
  assert.equal(x.lines.length, 1);
  const l = x.lines[0];
  assert.deepEqual(
    { rid: l.rid, user: l.user, role: l.role, method: l.method, route: l.route, status: l.status, level: l.level, msg: l.msg, cache: l.cache, job: l.job, snapshot_set_id: l.snapshot_set_id, bytes: l.bytes },
    { rid: 'rid-9', user: 3, role: 'expert', method: 'GET', route: '/api/dealers/:id', status: 200, level: 'info', msg: 'request', cache: 'cache', job: 'j55', snapshot_set_id: '7', bytes: 123 },
  );
  assert.match(l.ts, /^\d{4}-\d\d-\d\dT/);
  assert.equal(typeof l.ms, 'number');
  const raw = x.raw[0];
  for (const secret of ['giorgi', 'abc123', '1HGCM82633A004352', 'private@x.test', 'manager=']) assert.ok(!raw.includes(secret), `${secret} must not be logged`);
  assert.deepEqual(x.observed[0].slice(0, 3), ['GET', '/api/dealers/:id', 200]);
});

test('request log: labels for the gateway, unmatched and static; levels; service callers; origin answers carry no cache field', () => {
  assert.equal(exchange({ url: '/api/m/vin/ABC?x=1', route: '/api/m/*' }).lines[0].route, '/api/m/*');
  assert.equal(exchange({ url: '/api/m/vin/ABC' }).lines[0].route, '/api/m/*');
  assert.equal(exchange({ url: '/api/m/vin/ABC', locals: { routeTemplate: '/api/m/vin/{vin}' } }).lines[0].route, '/api/m/vin/{vin}');
  assert.equal(exchange({ url: '/api/nothing/here', status: 404 }).lines[0].route, 'unmatched');
  assert.equal(exchange({ url: '/assets/index-abc.js' }).lines[0].route, 'static');
  assert.equal(exchange({ url: '/api/x', route: '/api/x', status: 404 }).lines[0].level, 'warn');
  assert.equal(exchange({ url: '/api/x', route: '/api/x', status: 503 }).lines[0].level, 'error');
  const svc = exchange({ method: 'POST', url: '/api/worker-api/claim', route: '/api/worker-api/claim', service: { name: 'worker-scrape' } }).lines[0];
  assert.deepEqual([svc.user, svc.role], ['worker-scrape', 'service']);
  const origin = exchange({ url: '/api/x', route: '/api/x', headers: { 'x-served-from': 'origin' } }).lines[0];
  assert.ok(!('cache' in origin));
  const anon = exchange({ url: '/api/auth/login', route: '/api/auth/login', method: 'POST', status: 401 }).lines[0];
  assert.deepEqual([anon.user, anon.role], [null, null]);
});

test('request log: a successful probe is counted but not logged, a failing one is logged; REQUEST_LOG=false keeps the metrics', () => {
  const ok = exchange({ url: '/api/health/ready', route: '/api/health/ready' });
  assert.equal(ok.lines.length, 0);
  assert.equal(ok.observed.length, 1);
  assert.equal(exchange({ url: '/api/health/live', route: '/api/health/live' }).lines.length, 0);
  assert.equal(exchange({ url: '/api/health/ready', route: '/api/health/ready', status: 503 }).lines.length, 1);
  const off = exchange({ url: '/api/x', route: '/api/x', enabled: false });
  assert.equal(off.lines.length, 0);
  assert.equal(off.observed.length, 1);
});

test('routeLabel', () => {
  const res = (l) => ({ locals: l });
  assert.equal(routeLabel({ route: { path: '/api/x/:id' } }, res({})), '/api/x/:id');
  assert.equal(routeLabel({ originalUrl: '/api/m/a/b' }, res({})), '/api/m/*');
  assert.equal(routeLabel({ originalUrl: '/api/a' }, res({})), 'unmatched');
  assert.equal(routeLabel({ originalUrl: '/' }, res({})), 'static');
  assert.equal(routeLabel({ originalUrl: '/api/m/a' }, res({ routeTemplate: 'x'.repeat(300) })).length, 120);
});

// ---- json logger -----------------------------------------------------------------------------------------------------------------------
test('JsonLogger: one object per line with level, context and the request id; secrets masked; debug off by default', () => {
  const lines = [];
  const lg = new JsonLogger((l) => lines.push(JSON.parse(l)));
  lg.log('hello world', 'Bootstrap');
  lg.warn('careful', 'Ctx');
  lg.debug('quiet', 'Ctx');
  lg.verbose('quiet', 'Ctx');
  lg.error('it broke', 'Error: stack line 1\n at x', 'Errors');
  lg.log({ a: 1 });
  requestContext.run({ rid: 'r-42' }, () => lg.log('inside a request', 'Svc'));
  lg.log('connect to postgres://vin_core:s3cr3t-pw@127.0.0.1:5434/db failed; Authorization: Bearer abcdefghijklmnop.qrs; password=hunter22', 'X');
  assert.deepEqual(lines.map((l) => l.level), ['info', 'warn', 'error', 'info', 'info', 'info']);
  assert.deepEqual([lines[0].msg, lines[0].context], ['hello world', 'Bootstrap']);
  assert.equal(lines[2].context, 'Errors');
  assert.match(lines[2].stack, /^Error: stack line 1/);
  assert.equal(lines[3].msg, '{"a":1}');
  assert.equal(lines[4].rid, 'r-42');
  assert.equal(lines[0].rid, undefined);
  const masked = JSON.stringify(lines[5]);
  for (const s of ['s3cr3t-pw', 'abcdefghijklmnop', 'hunter22']) assert.ok(!masked.includes(s), s);
  assert.match(lines[5].msg, /postgres:\/\/vin_core:\*\*\*@127\.0\.0\.1/);
  assert.equal(maskSecrets('nothing to hide'), 'nothing to hide');
  assert.equal(currentRid(), undefined);
  const verbose = [];
  new JsonLogger((l) => verbose.push(l), new Set(['debug'])).debug('shown');
  assert.equal(verbose.length, 1);
});

'use strict';
// Health wiring tests: the REAL AuditModule, OpsModule and HealthModule, the real guards, exception filter, request id, login and logout
// (AuthController, AuthService, JwtStrategy) booted through the SAME configureApp() as main.ts, with a FAKE database (it records the
// audit INSERTs and answers the overview queries from canned rows) and a local stub in place of the Python app. Test controllers
// stand in for the routes that exist elsewhere in the real API (dealers, vehicles, users, collect).
//   node --test src/health/test/wiring.test.js      (needs `nest build` first)
require('reflect-metadata');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const http = require('http');
const bcrypt = require('bcryptjs');
const { Module, Global, Controller, Get, Post, Patch, Delete, Param, Body, Query } = require('@nestjs/common');
const { NestFactory, APP_GUARD, APP_FILTER } = require('@nestjs/core');
const { ConfigModule } = require('@nestjs/config');
const { JwtModule } = require('@nestjs/jwt');
const { PassportModule } = require('@nestjs/passport');
const { getRepositoryToken, getDataSourceToken } = require('@nestjs/typeorm');

const dist = (p) => require(path.join(__dirname, '..', '..', '..', 'dist', p));
const { AuthController } = dist('auth/auth.controller');
const { AuthService } = dist('auth/auth.service');
const { JwtStrategy } = dist('auth/jwt.strategy');
const { UsersService } = dist('auth/users.service');
const { LoginThrottleService } = dist('auth/login-throttle.service');
const { JwtAuthGuard, RolesGuard } = dist('auth/guards');
const { CsrfGuard } = dist('auth/csrf.guard');
const { Roles } = dist('auth/decorators');
const { User } = dist('entities/user.entity');
const { PlatformExceptionFilter } = dist('common/exception.filter');
const { configureApp } = dist('common/configure-app');
const { AuditModule } = dist('audit/audit.module');
const { OpsModule } = dist('ops/ops.module');
const { HealthModule } = dist('health/health.module');
const { discoverMigrations } = dist('platform-db/migrator');
const { REQUIRED_CONTRACTS } = dist('platform-db/contract.service');

const SECRET = 'p23-test-secret-' + 'x'.repeat(40);
const COOKIE = 'vc_session_test';
const PASSWORD = 'correct horse battery staple 42';
const HASH = bcrypt.hashSync(PASSWORD, 4);
const VIN = '1HGCM82633A004352';
const USERS = [
  { id: 1, email: 'super@p23.test', name: 'Super', role: 'superadmin', isActive: true, passwordHash: HASH },
  { id: 2, email: 'admin@p23.test', name: 'Admin', role: 'admin', isActive: true, passwordHash: HASH },
  { id: 3, email: 'expert@p23.test', name: 'Expert', role: 'expert', isActive: true, passwordHash: HASH },
  ...Array.from({ length: 4 }, (_, i) => ({ id: 10 + i, email: `thr${i}@p23.test`, name: 'T', role: 'expert', isActive: true, passwordHash: HASH })),
];

// ---- the fake database -----------------------------------------------------------------------------------------------------------
const files = discoverMigrations(path.join(__dirname, '..', '..', '..', 'dist', 'platform-db', 'sql'));
const db = {
  audit: [],
  failAudit: false,
  down: false,
  async query(sql, params) {
    if (/^SELECT 1$/.test(sql.trim())) {
      if (this.down) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
      return [{}];
    }
    if (sql.startsWith('INSERT INTO ops.audit_log')) {
      if (this.failAudit) throw new Error('permission denied for table audit_log');
      for (let i = 0; i < params.length; i += 9) {
        const [request_id, actor, actor_role, action, resource_type, resource_id, outcome, ip, detail] = params.slice(i, i + 9);
        this.audit.push({ request_id, actor, actor_role, action, resource_type, resource_id, outcome, ip, detail: JSON.parse(detail) });
      }
      return [];
    }
    if (sql.includes('to_regclass')) return [{ present: true }];
    if (sql.includes('FROM ops.schema_migrations')) {
      return [...files.map((f) => ({ schema: f.schema, id: f.id, sha256: f.sha256, kind: 'sql', applied_at: new Date() })), { schema: 'typeorm', id: '_baseline', sha256: 'b'.repeat(64), kind: 'baseline', applied_at: new Date() }];
    }
    if (sql.includes('FROM ops.contract')) return Object.entries(REQUIRED_CONTRACTS).map(([name, version]) => ({ name, version }));
    if (sql.includes('FROM ops.v_jobs')) return [{ queue: 'batch', queued: 2, scheduled: 0, running: 1, failed_24h: 0, succeeded_24h: 3, oldest_pending_s: 30, longest_running_s: 4 }];
    if (sql.includes('FROM ops.worker_heartbeat')) return [{ worker: 'w1', role: 'batch', host: 'h', queues: ['batch'], capabilities: [], version: null, current_job_id: null, started_at: new Date(), last_seen_at: new Date(), age_s: 5 }];
    if (sql.includes('FROM models.pointer')) return [{ name: 'serving', snapshot_set_id: 1, status: 'serving', promoted_at: new Date(), promoted_age_s: 60, warehouse_date: '2026-10-19', central_date: '2026-10-19', derived_date: '2026-10-18', data_date: '2026-10-18', data_age_days: 1 }];
    if (sql.includes('FROM ops.audit_log')) return [{ rows_24h: this.audit.length, last_at: new Date() }];
    if (sql.includes('FROM models.run')) return [];
    throw new Error(`unexpected statement: ${sql.slice(0, 70)}`);
  },
};
class FakeDbModule {}
Global()(FakeDbModule);
Module({ providers: [{ provide: getDataSourceToken(), useValue: db }], exports: [getDataSourceToken()] })(FakeDbModule);

// ---- test controllers --------------------------------------------------------------------------------------------------------------
function ctl(prefix, routes) {
  class C {}
  Controller(prefix)(C);
  for (const r of routes) {
    C.prototype[r.name] = r.handler;
    const d = Object.getOwnPropertyDescriptor(C.prototype, r.name);
    r.verb(...(r.path === undefined ? [] : [r.path]))(C.prototype, r.name, d);
    if (r.roles) Roles(...r.roles)(C.prototype, r.name, d);
    (r.params || []).forEach((p, i) => p(C.prototype, r.name, i));
  }
  return C;
}
const Dealers = ctl('dealers', [
  { name: 'list', verb: Get, handler: (q) => ({ list: true, q }), params: [Query()] },
  { name: 'meta', verb: Get, path: 'meta', handler: () => ({ meta: true }) },
  { name: 'one', verb: Get, path: ':id', handler: (id) => ({ dealer: id, secretNeverLogged: 'row-data' }), params: [Param('id')] },
]);
const Vehicles = ctl('vehicles', [{ name: 'one', verb: Get, path: ':vin', handler: (vin) => ({ vin, visible: 'vehicle-data' }), params: [Param('vin')] }]);
const Users = ctl('users', [
  { name: 'create', verb: Post, handler: (b) => ({ created: true, n: Object.keys(b || {}).length }), roles: ['admin', 'superadmin'], params: [Body()] },
  { name: 'update', verb: Patch, path: ':id', handler: (id) => ({ updated: id }), roles: ['admin', 'superadmin'], params: [Param('id')] },
  { name: 'remove', verb: Delete, path: ':id', handler: (id) => ({ deleted: id }), params: [Param('id')] },
]);
const Collect = ctl('collect', [{ name: 'vin', verb: Post, path: 'vin', handler: (b) => ({ started: b && b.vin }), params: [Body()] }]);

const fakeUsers = { findByEmailWithHash: async (e) => USERS.find((u) => u.email === String(e).toLowerCase()) || null, touchLogin: async () => undefined };
const fakeRepo = { findOne: async ({ where }) => USERS.find((u) => u.id === where.id) || null };

function bootApp(extra = {}) {
  class AppModule {}
  Module({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ JWT_SECRET: SECRET, COOKIE_NAME: COOKIE, FRONTEND_ORIGIN: 'http://localhost:3141', JWT_EXPIRES_IN: '12h', OPS_CACHE_MS: '0', MODELS_PROBE_TTL_MS: '0', MODELS_PROBE_TIMEOUT_MS: '500', ...extra })] }),
      PassportModule,
      JwtModule.register({ secret: SECRET, signOptions: { algorithm: 'HS256', expiresIn: '12h' } }),
      FakeDbModule,
      AuditModule,
      OpsModule,
      HealthModule,
    ],
    controllers: [AuthController, Dealers, Vehicles, Users, Collect],
    providers: [
      AuthService,
      JwtStrategy,
      LoginThrottleService,
      { provide: UsersService, useValue: fakeUsers },
      { provide: getRepositoryToken(User), useValue: fakeRepo },
      { provide: APP_FILTER, useClass: PlatformExceptionFilter },
      { provide: APP_GUARD, useClass: CsrfGuard },
      { provide: APP_GUARD, useClass: JwtAuthGuard },
      { provide: APP_GUARD, useClass: RolesGuard },
    ],
  })(AppModule);
  return NestFactory.create(AppModule, { bodyParser: false, logger: false }).then(async (app) => {
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    return { app, base: `http://127.0.0.1:${app.getHttpServer().address().port}` };
  });
}

function stub(readiness) {
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      if (req.url !== '/readyz') { res.statusCode = 404; res.end('{}'); return; }
      res.statusCode = readiness.ready ? 200 : 503;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(readiness.ready ? { status: 'ready', state: 'ready', reason: null, store_generation: 1, last_assertion_skew_s: 0.01 } : { status: 'not_ready', state: 'loading', reason: 'store_loading', store_generation: 0, last_assertion_skew_s: null }));
    });
    s.listen(0, '127.0.0.1', () => resolve(s));
  });
}

// request log lines are captured from stdout (and not echoed): they are the only JSON lines with msg "request"
const requestLines = [];
const origWrite = process.stdout.write.bind(process.stdout);
process.stdout.write = (chunk, ...rest) => {
  const s = String(chunk);
  if (s.startsWith('{"ts":') && s.includes('"msg":"request"')) {
    for (const line of s.split('\n').filter(Boolean)) requestLines.push(JSON.parse(line));
    return true;
  }
  return origWrite(chunk, ...rest);
};

let main;
let models;
const readiness = { ready: true };
test.before(async () => {
  models = await stub(readiness);
  // the fake database has no estimate worker state; the estimate-worker alarm has its own unit tests (ops), so it is switched off here
  main = await bootApp({ MODELS_URL: `http://127.0.0.1:${models.address().port}`, OPS_ESTIMATE_WORKERS_REQUIRED: 'false' });
});
test.after(async () => {
  process.stdout.write = origWrite;
  await main.app.close();
  models.close();
});

async function call(method, url, { headers = {}, body, base } = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] = 'application/json'; }
  const r = await fetch((base || main.base) + url, init);
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, headers: r.headers, json, text, rid: r.headers.get('x-request-id') };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function rowsFor(rid, want = 1) {
  for (let i = 0; i < 60; i++) {
    const rows = db.audit.filter((r) => r.request_id === rid);
    if (rows.length >= want) return rows;
    await sleep(25);
  }
  return db.audit.filter((r) => r.request_id === rid);
}
const login = (email, password = PASSWORD) => call('POST', '/api/auth/login', { body: { email, password } });
const tokens = {};
test('sign in the three roles', async () => {
  for (const [k, e] of [['super', 'super@p23.test'], ['admin', 'admin@p23.test'], ['expert', 'expert@p23.test']]) {
    const r = await login(e);
    assert.equal(r.status, 200);
    tokens[k] = r.json.accessToken;
    const rows = await rowsFor(r.rid);
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0].action, rows[0].outcome, rows[0].actor, rows[0].actor_role, rows[0].resource_type], ['auth.login', 'ok', e, USERS.find((u) => u.email === e).role, 'session']);
    assert.ok(!JSON.stringify(rows).includes(tokens[k]), 'the token is not stored');
    assert.ok(!JSON.stringify(rows).includes(PASSWORD));
  }
});
const bearer = (k) => ({ authorization: `Bearer ${tokens[k]}` });

test('a VIN read: the row exists when the answer arrives, carries the rid, the VIN, the user and the route', async () => {
  const r = await call('GET', `/api/vehicles/${VIN.toLowerCase()}?foo=bar`, { headers: bearer('expert') });
  assert.equal(r.status, 200);
  assert.equal(r.json.visible, 'vehicle-data');
  const rows = db.audit.filter((x) => x.request_id === r.rid);
  assert.equal(rows.length, 1, 'written before the response, no waiting');
  assert.deepEqual([rows[0].action, rows[0].resource_type, rows[0].resource_id, rows[0].actor, rows[0].actor_role, rows[0].outcome], ['vehicles.get', 'vin', VIN, 'expert@p23.test', 'expert', 'ok']);
  assert.equal(rows[0].detail.route, '/api/vehicles/:vin');
  assert.equal(rows[0].detail.user_id, 3);
  assert.match(rows[0].ip, /127\.0\.0\.1$/);
});

test('dealer reads: a list records filter names (staff logins as "[used]"), one dealer its id, /dealers/meta nothing', async () => {
  const meta = await call('GET', '/api/dealers/meta', { headers: bearer('expert') });
  assert.equal(meta.status, 200);
  assert.equal(db.audit.filter((x) => x.request_id === meta.rid).length, 0);
  const one = await call('GET', '/api/dealers/D-17', { headers: bearer('expert') });
  const [o] = await rowsFor(one.rid);
  assert.deepEqual([o.action, o.resource_type, o.resource_id], ['dealers.get', 'dealer', 'D-17']);
  const list = await call('GET', '/api/dealers?city=Tbilisi&manager=giorgi.k', { headers: bearer('expert') });
  const [l] = await rowsFor(list.rid);
  assert.deepEqual([l.action, l.resource_type, l.detail.filters], ['dealers.list', 'dealer_list', { city: 'Tbilisi', manager: '[used]' }]);
  assert.ok(!JSON.stringify(l).includes('giorgi.k'));
  assert.ok(!JSON.stringify(db.audit).includes('row-data'), 'response data is never stored');
});

test('admin writes record key names only; a refusal by the role guard leaves a denied row; a delete by an admin is denied too', async () => {
  const mk = await call('POST', '/api/users', { headers: bearer('admin'), body: { email: 'n@x.test', password: 'plain-text-pw-123', role: 'expert' } });
  assert.equal(mk.status, 201);
  const [c] = await rowsFor(mk.rid);
  assert.deepEqual([c.action, c.resource_type, c.outcome, c.detail.keys], ['users.create', 'users', 'ok', ['email', 'password', 'role']]);
  assert.ok(!JSON.stringify(db.audit).includes('plain-text-pw-123'));
  assert.ok(!JSON.stringify(db.audit).includes('n@x.test'));

  const no = await call('PATCH', '/api/users/9', { headers: bearer('expert'), body: { role: 'superadmin' } });
  assert.deepEqual([no.status, no.json.code], [403, 'forbidden_role']);
  const [d] = await rowsFor(no.rid);
  assert.deepEqual([d.action, d.outcome, d.actor, d.actor_role, d.resource_id, d.detail.status], ['users.update', 'denied', 'expert@p23.test', 'expert', '9', 403]);
  assert.deepEqual(d.detail.keys, ['role']);

  const del = await call('DELETE', '/api/users/9', { headers: bearer('admin') });
  assert.deepEqual([del.status, del.json.code], [403, 'delete_requires_superadmin']);
  const [dd] = await rowsFor(del.rid);
  assert.deepEqual([dd.action, dd.outcome], ['users.delete', 'denied']);
  const ok = await call('DELETE', '/api/users/9', { headers: bearer('super') });
  assert.equal(ok.status, 200);
  assert.equal((await rowsFor(ok.rid))[0].outcome, 'ok');

  const noToken = await call('PATCH', '/api/users/9', { body: {} });
  assert.equal(noToken.status, 401);
  await sleep(100);
  assert.equal(db.audit.filter((x) => x.request_id === noToken.rid).length, 0, 'a 401 has no user to name and is not an audit row');
});

test('a cookie session without X-VC-Csrf is refused and recorded as denied', async () => {
  const cookie = `${COOKIE}=${tokens.admin}`;
  const r = await call('POST', '/api/users', { headers: { cookie }, body: { email: 'a@b.test', password: 'x' } });
  assert.deepEqual([r.status, r.json.code], [403, 'csrf_required']);
  const [row] = await rowsFor(r.rid);
  assert.deepEqual([row.action, row.outcome, row.actor], ['users.create', 'denied', 'admin@p23.test']);
});

test('failed logins: invalid_credentials rows, then the lock answers 429 and writes ONE row however often it is hit', async () => {
  const attempts = [];
  for (let i = 0; i < 9; i++) attempts.push(await login('thr0@p23.test', 'wrong-password'));
  assert.deepEqual(attempts.map((a) => a.status), [401, 401, 401, 401, 401, 429, 429, 429, 429]);
  await sleep(150);
  const rows = db.audit.filter((r) => r.actor === 'thr0@p23.test');
  assert.equal(rows.filter((r) => r.detail.code === 'invalid_credentials').length, 5);
  assert.equal(rows.filter((r) => r.detail.code === 'login_throttled').length, 1, 'locked attempts are coalesced to one row per minute');
  assert.ok(rows.every((r) => r.outcome === 'denied' && r.action === 'auth.login'));
  assert.ok(!JSON.stringify(rows).includes('wrong-password'));
  const unknown = await login('nobody@p23.test', 'x');
  const [u] = await rowsFor(unknown.rid);
  // An e-mail that is not an account is stored as a hash, never as the address
  assert.deepEqual([u.actor, u.outcome, u.detail.code], [dist('audit/audit-entries').unknownEmailHash('nobody@p23.test'), 'denied', 'invalid_credentials']);
  const bad = await call('POST', '/api/auth/login', { body: { email: 'not-an-email', password: '' } });
  assert.equal(bad.status, 422);
  const [b] = await rowsFor(bad.rid);
  assert.deepEqual([b.outcome, b.detail.code], ['error', 'validation_failed']);
});

test('logout: the actor is the (unverified) claim of the session cookie', async () => {
  const r = await call('POST', '/api/auth/logout', { headers: { cookie: `${COOKIE}=${tokens.expert}`, 'x-vc-csrf': '1' } });
  assert.equal(r.status, 200);
  const [row] = await rowsFor(r.rid);
  assert.deepEqual([row.action, row.actor, row.outcome, row.detail.identity], ['auth.logout', 'expert@p23.test', 'ok', 'unverified_token']);
  const anon = await call('POST', '/api/auth/logout');
  assert.equal(anon.status, 200);
  assert.equal((await rowsFor(anon.rid))[0].actor, null);
});

test('the request log: one JSON line per request with rid, route template, user and status; nothing from the URL query or body', async () => {
  requestLines.length = 0;
  const r = await call('GET', `/api/vehicles/${VIN}?token=SUPERSECRET`, { headers: bearer('expert') });
  const l = requestLines.find((x) => x.rid === r.rid);
  assert.ok(l, 'a line with the response request id');
  assert.deepEqual([l.method, l.route, l.status, l.user, l.role, l.msg], ['GET', '/api/vehicles/:vin', 200, 3, 'expert', 'request']);
  assert.equal(typeof l.ms, 'number');
  assert.ok(!JSON.stringify(requestLines).includes('SUPERSECRET'));
  assert.ok(!JSON.stringify(requestLines).includes(VIN), 'the VIN is in the audit row, not in the request log');
  const nf = await call('GET', '/api/nothing/here', { headers: bearer('expert') });
  assert.equal(requestLines.find((x) => x.rid === nf.rid).route, 'unmatched');
  const live = await call('GET', '/api/health/live');
  assert.equal(requestLines.find((x) => x.rid === live.rid), undefined, 'a successful probe is not logged');
});

test('health: live and ready are public; ready carries booleans only; platform and overview are admin and above', async () => {
  const live = await call('GET', '/api/health/live');
  assert.deepEqual([live.status, live.json], [200, { status: 'ok' }]);
  const ready = await call('GET', '/api/health/ready');
  assert.deepEqual([ready.status, ready.json], [200, { status: 'ok', db: true, migrations: true, models: true }]);
  assert.equal(ready.headers.get('cache-control'), 'no-store');
  for (const url of ['/api/health/platform', '/api/ops/overview']) {
    assert.equal((await call('GET', url)).status, 401, `${url} without a session`);
    const exp = await call('GET', url, { headers: bearer('expert') });
    assert.deepEqual([exp.status, exp.json.code], [403, 'forbidden_role'], `${url} as expert`);
  }
  const plat = await call('GET', '/api/health/platform', { headers: bearer('admin') });
  assert.equal(plat.status, 200);
  assert.equal(plat.json.status, 'ok', JSON.stringify(plat.json).slice(0, 1500));
  assert.equal(plat.json.migrations.current, true);
  assert.equal(plat.json.overview.models.ready, true);
  assert.equal(plat.json.overview.queues.value[0].queue, 'batch');
  const ov = await call('GET', '/api/ops/overview', { headers: bearer('super') });
  assert.equal(ov.status, 200);
  assert.equal(ov.json.queues.value[0].workers_alive, 1);
  assert.equal(ov.json.serving.value.serving.snapshot_set_id, 1);
  assert.equal(ov.json.workers.value[0].info, undefined);
  assert.equal(ov.headers.get('cache-control'), 'no-store');
  assert.match(ov.rid, /^[0-9a-f-]{36}$/);
});

test('/metrics: Prometheus text on the service port, outside /api, hidden from anything that came through a proxy', async () => {
  const m = await call('GET', '/metrics');
  assert.equal(m.status, 200);
  assert.match(m.headers.get('content-type'), /^text\/plain; version=0\.0\.4/);
  assert.match(m.text, /^vc_http_requests_total\{method="GET",route="\/api\/vehicles\/:vin",status="200"\} \d+$/m);
  assert.match(m.text, /^vc_db_up 1$/m);
  assert.match(m.text, /^vc_jobs_queued\{queue="batch"\} 2$/m);
  assert.match(m.text, /^vc_models_ready 1$/m);
  assert.ok(!m.text.includes(VIN), 'no VIN is ever a label');
  assert.ok(!m.text.includes('SUPERSECRET'));
  const proxied = await call('GET', '/metrics', { headers: { 'x-forwarded-for': '203.0.113.9' } });
  assert.deepEqual([proxied.status, proxied.json.code], [404, 'not_found']);
  assert.equal((await call('GET', '/api/metrics', { headers: bearer('admin') })).status, 404, 'there is no /api/metrics');
});

test('models down: ready stays 200 (degraded) by default, becomes 503 with HEALTH_READY_REQUIRES_MODELS=true; the database decides the rest', async () => {
  const strict = await bootApp({ MODELS_URL: `http://127.0.0.1:${models.address().port}`, HEALTH_READY_REQUIRES_MODELS: 'true' });
  try {
    readiness.ready = false;
    const lenient = await call('GET', '/api/health/ready');
    assert.deepEqual([lenient.status, lenient.json], [200, { status: 'degraded', db: true, migrations: true, models: false }]);
    const st = await call('GET', '/api/health/ready', { base: strict.base });
    assert.deepEqual([st.status, st.json], [503, { status: 'degraded', db: true, migrations: true, models: false }]);
    const plat = await call('GET', '/api/health/platform', { headers: bearer('admin') });
    assert.equal(plat.json.status, 'degraded');
    assert.ok(plat.json.attention.some((a) => a.code === 'models_not_ready'));
    assert.equal(plat.json.ready.models_required, false);
    const ov = await call('GET', '/api/ops/overview', { headers: bearer('admin') });
    assert.equal(ov.status, 200, 'the overview does not need the Python app');
    assert.equal(ov.json.models.ready, false);
    assert.equal(ov.json.models.state, 'loading');
    readiness.ready = true;
    assert.equal((await call('GET', '/api/health/ready', { base: strict.base })).status, 200);
  } finally {
    readiness.ready = true;
    await strict.app.close();
  }
});

test('database down: ready is 503 unavailable, the overview is 503 db_unavailable, never a 500', async () => {
  await sleep(2100); // the database answer is cached for 2 s
  db.down = true;
  try {
    const ready = await call('GET', '/api/health/ready');
    assert.deepEqual([ready.status, ready.json.status, ready.json.db], [503, 'unavailable', false]);
    const ov = await call('GET', '/api/ops/overview', { headers: bearer('admin') });
    assert.deepEqual([ov.status, ov.json.code], [503, 'db_unavailable']);
    assert.equal(ov.json.rid, ov.rid);
    const m = await call('GET', '/metrics');
    assert.equal(m.status, 200);
    assert.match(m.text, /^vc_db_up 0$/m);
  } finally {
    db.down = false;
  }
});

// last: it leaves a failed-write count behind, which the overview rightly reports
test('when the audit row cannot be stored a VIN or dealer READ is refused, a write is not, and the error is the standard body', async () => {
  db.failAudit = true;
  try {
    const read = await call('GET', `/api/vehicles/${VIN}`, { headers: bearer('expert') });
    assert.equal(read.status, 500);
    assert.deepEqual([read.json.code, read.json.rid], ['internal_error', read.rid]);
    assert.ok(!read.text.includes('vehicle-data'), 'the data was not returned');
    const dealer = await call('GET', '/api/dealers/D-1', { headers: bearer('expert') });
    assert.equal(dealer.status, 500);
    const write = await call('POST', '/api/collect/vin', { headers: bearer('expert'), body: { vin: VIN } });
    assert.equal(write.status, 201, 'the collect already started; it is not turned into an error the caller would repeat');
    const plain = await call('GET', '/api/dealers/meta', { headers: bearer('expert') });
    assert.equal(plain.status, 200, 'routes that are not audited are not affected');
    const m = await call('GET', '/metrics');
    assert.match(m.text, /vc_audit_rows_total\{result="failed"\} [1-9]/);
    const ov = await call('GET', '/api/ops/overview', { headers: bearer('admin') });
    assert.ok(ov.json.attention.some((a) => a.code === 'audit_write_failures' && a.severity === 'critical'));
  } finally {
    db.failAudit = false;
  }
  const again = await call('GET', `/api/vehicles/${VIN}`, { headers: bearer('expert') });
  assert.equal(again.status, 200);
});

'use strict';
// HTTP-level tests of the VIN report API (UX backend pass, 2026-10-21): the REAL ReportsController and ReportsService behind the REAL
// global guards (CsrfGuard, JwtAuthGuard, RolesGuard, GatewayRateLimitGuard, PaidOffGuard), filter and configureApp(), with an
// in-memory report store, a stub provider port and a runner that never runs (rows stay queued, so cancel has something to stop).
// Covers: POST /api/reports/:id/cancel over HTTP (owner, CSRF, other expert, admin, already finished), the strict VIN rule, the
// same-day reuse of a free report, the paid-off refusal AFTER authentication and roles, and the JWT environment claim.
//   node --test src/reports/test/http.test.js      (needs `nest build` first)
require('reflect-metadata');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const crypto = require('crypto');
const jsonwebtoken = require('jsonwebtoken');
const { Module, Controller, Post } = require('@nestjs/common');
const { NestFactory, APP_GUARD, APP_FILTER } = require('@nestjs/core');
const { ConfigModule } = require('@nestjs/config');
const { JwtModule } = require('@nestjs/jwt');
const { PassportModule } = require('@nestjs/passport');
const { ThrottlerModule } = require('@nestjs/throttler');
const { getRepositoryToken } = require('@nestjs/typeorm');

const dist = (p) => require(path.join(__dirname, '..', '..', '..', 'dist', p));
const { JwtStrategy } = dist('auth/jwt.strategy');
const { JwtAuthGuard, RolesGuard, } = dist('auth/guards');
const { CsrfGuard } = dist('auth/csrf.guard');
const { Roles } = dist('auth/decorators');
const { User } = dist('entities/user.entity');
const { PlatformExceptionFilter } = dist('common/exception.filter');
const { GatewayRateLimitGuard, THROTTLER_OPTIONS } = dist('common/rate-limit');
const { PaidOffGuard } = dist('common/demo-paid-off');
const { configureApp } = dist('common/configure-app');
const { ReportsController } = dist('reports/reports.controller');
const { ReportsService } = dist('reports/reports.service');
const { ReportRunner, REPORT_STORE, REPORT_PORT } = dist('reports/report-runner');
const { AuditService } = dist('audit/audit.service');

const SECRET = 'reports-http-secret-' + 'x'.repeat(40);
const COOKIE = 'vc_session_stage';
const VIN = '4T1BF1FK2EU336816';
const LEGACY = 'AB12345'; // a short legacy VIN this platform holds auction data for

const USERS = [
  { id: 1, email: 'super@rep.test', name: 'S', role: 'superadmin', isActive: true, passwordHash: 'x' },
  { id: 2, email: 'admin@rep.test', name: 'A', role: 'admin', isActive: true, passwordHash: 'x' },
  { id: 3, email: 'expert@rep.test', name: 'E', role: 'expert', isActive: true, passwordHash: 'x' },
  { id: 5, email: 'expert2@rep.test', name: 'E2', role: 'expert', isActive: true, passwordHash: 'x' },
];

function memStore() {
  const rows = new Map();
  const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
  return {
    rows,
    async insert(r) {
      const row = { ...clone(r), id: crypto.randomUUID(), results: {}, summary: null, snapshot_set_id: null, spend_cents: 0,
        created_at: new Date().toISOString(), started_at: null, finished_at: null, cancel_requested_at: null,
        expires_at: new Date(Date.now() + 90 * 86400000).toISOString() };
      rows.set(row.id, row);
      return clone(row);
    },
    async get(id) { return clone(rows.get(id) ?? null); },
    async findIdem(creatorId, key, mins, o) {
      const ok = o && o.finished ? ['queued', 'running', 'done', 'partial'] : ['queued', 'running', 'done'];
      const lim = Date.now() - mins * 60000;
      return clone([...rows.values()].filter((r) => r.idem_key === key && r.created_by_id === creatorId && Date.parse(r.created_at) > lim && ok.includes(r.status)).pop() ?? null);
    },
    async countActive(id) { return [...rows.values()].filter((r) => r.created_by_id === id && ['queued', 'running'].includes(r.status)).length; },
    async countSince(id) { return [...rows.values()].filter((r) => r.created_by_id === id).length; },
    async list() { return { items: [], total: 0 }; },
    async patch(id, p) {
      const r = rows.get(id);
      if (!r) return;
      for (const k of ['status', 'module_state', 'results', 'summary']) if (p[k] !== undefined) r[k] = clone(p[k]);
      if (p.finished) r.finished_at = new Date().toISOString();
    },
    async requestCancel(id) {
      const r = rows.get(id);
      if (!r || !['queued', 'running'].includes(r.status)) return null;
      r.cancel_requested_at = r.cancel_requested_at ?? new Date().toISOString();
      return clone(r);
    },
    async cancelRequested(id) { return !!rows.get(id)?.cancel_requested_at; },
    async unfinished() { return []; },
    async purgeExpired() { return 0; },
  };
}
const store = memStore();
const port = {
  collectStatus: () => ({ apiauctions: false, carfax: false, autohelperbot: false, ai: false, demo_paid_off: true }),
  legacyVinHeld: async (vin) => vin === LEGACY,
};
const audits = [];
const fakeAudit = { failClosed: true, record: async (e) => { audits.push(e); return true; } };

// An admin-only scrape route, like ScrapersController's POST /api/scrape/:source.
class ScrapeRoutes { copart() { return { queued: true }; } }
Controller('scrape')(ScrapeRoutes);
{ const d = Object.getOwnPropertyDescriptor(ScrapeRoutes.prototype, 'copart'); Post('copart')(ScrapeRoutes.prototype, 'copart', d); Roles('admin', 'superadmin')(ScrapeRoutes.prototype, 'copart', d); }

class TestModule {}
Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ JWT_SECRET: SECRET, COOKIE_NAME: COOKIE, FRONTEND_ORIGIN: 'http://localhost:3101' })] }),
    PassportModule,
    JwtModule.register({ secret: SECRET, signOptions: { algorithm: 'HS256', expiresIn: '1h' } }),
    ThrottlerModule.forRoot(THROTTLER_OPTIONS),
  ],
  controllers: [ReportsController, ScrapeRoutes],
  providers: [
    JwtStrategy,
    ReportsService,
    { provide: REPORT_STORE, useValue: store },
    { provide: REPORT_PORT, useValue: port },
    { provide: ReportRunner, useValue: { enqueue() {}, recover: async () => 0, cancelLocal() {} } },
    { provide: AuditService, useValue: fakeAudit },
    { provide: getRepositoryToken(User), useValue: { findOne: async ({ where }) => USERS.find((u) => u.id === where.id) || null } },
    { provide: APP_FILTER, useClass: PlatformExceptionFilter },
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: GatewayRateLimitGuard },
    { provide: APP_GUARD, useClass: PaidOffGuard },
  ],
})(TestModule);

let app;
let base;
const savedPaidOff = process.env.DEMO_PAID_OFF;
test.before(async () => {
  process.env.REPORTS_RECOVER = 'false';
  app = await NestFactory.create(TestModule, { bodyParser: false, logger: false });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
});
test.after(async () => {
  if (savedPaidOff === undefined) delete process.env.DEMO_PAID_OFF; else process.env.DEMO_PAID_OFF = savedPaidOff;
  await app.close();
});

const tok = (id, extra = {}) => {
  const u = USERS.find((x) => x.id === id);
  // A token with its own exp (the expired one below) must not also get expiresIn: jsonwebtoken refuses both.
  const opts = extra.exp === undefined ? { algorithm: 'HS256', expiresIn: 600 } : { algorithm: 'HS256' };
  return jsonwebtoken.sign({ sub: u.id, email: u.email, role: u.role, name: u.name, ...extra }, SECRET, opts);
};
const bearer = (t) => ({ authorization: `Bearer ${t}` });
async function call(method, url, { headers = {}, body } = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] = 'application/json'; }
  const r = await fetch(base + url, init);
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, headers: r.headers, json };
}
const FREE = ['facts.vehicle', 'price.resale', 'price.verdict'];
const create = (t, vin = VIN, extra = {}) => call('POST', '/api/reports', { headers: bearer(t), body: { vin, modules: FREE, lang: 'en', ...extra } });

test('VIN rule: 17 characters without I, O, Q; a short VIN only when auction data is held for it', async () => {
  const e = tok(3);
  for (const bad of ['4T1BF1FK2EU33681', 'IOQBF1FK2EU336816', 'NOTAVIN123']) {
    const r = await create(e, bad);
    assert.equal(r.status, 400, bad);
    assert.equal(r.json.code, 'invalid_vin', 'the contract code is the error code (2026-10-21)');
    assert.equal(r.json.params.reason, 'invalid_vin', bad);
  }
  assert.equal(store.rows.size, 0, 'no report row for a bad VIN');
  const legacy = await create(e, LEGACY);
  assert.equal(legacy.status, 202, 'a held legacy VIN runs');
  const est = await call('POST', '/api/reports/estimate', { headers: bearer(e), body: { vin: 'IOQBF1FK2EU336816', modules: FREE } });
  assert.equal(est.status, 400);
  assert.equal(est.json.params.reason, 'invalid_vin');
});

test('a free report is reused for the same user and day (200 reused), not started again on every view', async () => {
  const e = tok(5);
  const a = await create(e);
  assert.equal(a.status, 202);
  assert.match(a.headers.get('location'), /^\/api\/reports\/[0-9a-f-]{36}$/);
  store.rows.get(a.json.id).status = 'partial'; // finished with a paid part not configured: still reused
  const b = await create(e);
  assert.equal(b.status, 200);
  assert.equal(b.json.reused, true);
  assert.equal(b.json.id, a.json.id);
});

test('POST /api/reports/:id/cancel over HTTP: owner 202 cancelled, CSRF with a cookie, 404 for another expert, 409 already_finished, admin may', async () => {
  const owner = tok(3);
  const other = tok(5);
  const admin = tok(2);
  const r = await create(owner, VIN, { modules: ['facts.vehicle', 'market.trend'] });
  assert.equal(r.status, 202);
  const id = r.json.id;

  assert.equal((await call('POST', `/api/reports/${id}/cancel`)).status, 401, 'no session');
  const csrf = await call('POST', `/api/reports/${id}/cancel`, { headers: { cookie: `${COOKIE}=${owner}` } });
  assert.equal(csrf.status, 403);
  assert.equal(csrf.json.code, 'csrf_required');
  const foreign = await call('POST', `/api/reports/${id}/cancel`, { headers: bearer(other) });
  assert.equal(foreign.status, 404, 'another expert cannot even learn it exists');
  assert.equal(foreign.json.code, 'not_found');
  assert.equal((await call('POST', '/api/reports/not-a-uuid/cancel', { headers: bearer(owner) })).status, 404);

  const ok = await call('POST', `/api/reports/${id}/cancel`, { headers: { cookie: `${COOKIE}=${owner}`, 'x-vc-csrf': '1' } });
  assert.equal(ok.status, 202);
  assert.deepEqual(ok.json, { id, status: 'cancelled' });
  const row = store.rows.get(id);
  assert.equal(row.status, 'cancelled');
  assert.ok(Object.values(row.module_state).every((m) => m.status === 'skipped' && m.reason === 'cancelled'));
  assert.ok(audits.some((a) => a.action === 'reports.cancel' && a.detail.report_id === id));

  const again = await call('POST', `/api/reports/${id}/cancel`, { headers: bearer(owner) });
  assert.equal(again.status, 409);
  assert.equal(again.json.params.reason, 'already_finished');
  assert.equal(again.json.code, 'already_finished');

  const r2 = await create(owner, VIN, { modules: ['facts.vehicle', 'market.signals'] });
  const byAdmin = await call('POST', `/api/reports/${r2.json.id}/cancel`, { headers: bearer(admin) });
  assert.equal(byAdmin.status, 202);
  assert.equal(byAdmin.json.status, 'cancelled');
});

test('GET /api/reports/:id: plain source names with a Georgian draft; the route id only for admins', async () => {
  const owner = tok(3);
  const r = await create(owner, VIN, { modules: ['facts.vehicle', 'price.resale', 'dealers.lots'] });
  const mine = await call('GET', `/api/reports/${r.json.id}`, { headers: bearer(owner) });
  assert.equal(mine.status, 200);
  const st = mine.json.modules['price.resale'];
  assert.equal(st.source, 'Price engine: resale forecast');
  assert.ok(st.source_ka);
  assert.equal(st.route_id, undefined, 'an expert sees no internal route id');
  const asAdmin = await call('GET', `/api/reports/${r.json.id}`, { headers: bearer(tok(2)) });
  assert.equal(asAdmin.json.modules['price.resale'].route_id, 'lab.vinprice');
});

test('DEMO_PAID_OFF: 401 and 403 come before the 503 provider_not_configured', async () => {
  process.env.DEMO_PAID_OFF = 'true';
  try {
    const anon = await call('POST', '/api/scrape/copart');
    assert.equal(anon.status, 401, 'an anonymous caller learns nothing about the instance');
    const expert = await call('POST', '/api/scrape/copart', { headers: bearer(tok(3)) });
    assert.equal(expert.status, 403);
    assert.equal(expert.json.code, 'forbidden_role');
    const admin = await call('POST', '/api/scrape/copart', { headers: bearer(tok(2)) });
    assert.equal(admin.status, 503);
    assert.equal(admin.json.code, 'provider_not_configured');
  } finally {
    delete process.env.DEMO_PAID_OFF;
  }
  assert.equal((await call('POST', '/api/scrape/copart', { headers: bearer(tok(2)) })).status, 201, 'paid-off unset: the route runs');
});

test('JWT environment claim: an instance without an issuer refuses a token minted by stage or the demo', async () => {
  const demo = tok(3, { iss: 'vin-central-demo' });
  const r = await call('GET', '/api/reports', { headers: bearer(demo) });
  assert.equal(r.status, 401);
  assert.equal(r.json.code, 'session_expired');
  assert.equal((await call('GET', '/api/reports', { headers: bearer(tok(3)) })).status, 200);
});

test('re-probe (b): every /api answer, signed in or not, says Cache-Control: no-store', async () => {
  const ok = await call('GET', '/api/reports', { headers: bearer(tok(3)) });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  const created = await create(tok(3), VIN, { modules: ['facts.vehicle'] });
  assert.equal(created.headers.get('cache-control'), 'no-store');
  const anon = await call('GET', '/api/reports');
  assert.equal(anon.status, 401);
  assert.equal(anon.headers.get('cache-control'), 'no-store');
});

test('re-probe (c): an unknown /api path answers 401 to an anonymous caller, 404 to a caller with a credential', async () => {
  for (const [m, u] of [['GET', '/api/nonexistent'], ['GET', '/api/audit'], ['POST', '/api/no/such/route'], ['DELETE', '/api/x']]) {
    const r = await call(m, u);
    assert.equal(r.status, 401, `${m} ${u}`);
    assert.equal(r.json.code, 'auth_required');
    assert.ok(!/Cannot/.test(r.json.message), 'the router message (which names the path) is not sent');
  }
  const signed = await call('GET', '/api/nonexistent', { headers: bearer(tok(3)) });
  assert.equal(signed.status, 404, 'a signed-in caller is not told to sign in again');
  assert.equal(signed.json.code, 'not_found');
  const withCookie = await call('GET', '/api/nonexistent', { headers: { cookie: `${COOKIE}=${tok(3)}` } });
  assert.equal(withCookie.status, 404);
  // A credential that does not verify is no credential (it used to turn the 401 back into a 404)
  const forged = jsonwebtoken.sign({ sub: 3, role: 'superadmin' }, 'not-the-secret-' + 'y'.repeat(40), { algorithm: 'HS256', expiresIn: 600 });
  const expired = tok(3, { exp: Math.floor(Date.now() / 1000) - 60 });
  for (const [label, headers] of [
    ['fake cookie', { cookie: `${COOKIE}=x` }],
    ['fake bearer', bearer('x')],
    ['forged bearer', bearer(forged)],
    ['expired bearer', bearer(expired)],
    ['forged cookie', { cookie: `${COOKIE}=${forged}` }],
    ['service token header', { 'x-service-token': 'nope' }],
    ['worker token header', { 'x-worker-token': 'nope' }],
  ]) {
    const r = await call('GET', '/api/nonexistent', { headers });
    assert.equal(r.status, 401, label);
    assert.equal(r.json.code, 'auth_required', label);
  }
  // a known route keeps its own answer
  assert.equal((await call('GET', '/api/reports')).json.code, 'auth_required');
});

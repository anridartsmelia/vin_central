'use strict';
// Audit: unit tests of the rule table, the row builder, the writer (fake database), the interceptor and the denied-request
// middleware. No database, no network.   node --test src/audit/test/unit.test.js      (needs `nest build` first)
require('reflect-metadata');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { EventEmitter } = require('events');
const { of, throwError, lastValueFrom } = require('rxjs');
const { HttpException } = require('@nestjs/common');

const dist = (p) => require(path.join(__dirname, '..', '..', '..', 'dist', p));
const rules = dist('audit/audit-rules');
const ent = dist('audit/audit-entries');
const svc = dist('audit/audit.service');
const icp = dist('audit/audit.interceptor');
const denied = dist('audit/audit-denied.middleware');
const { apiError } = dist('common/api-error');

const hitFor = (req) => rules.matchAuditRule(req);
const VIN = '1HGCM82633A004352';

// ---- the table ------------------------------------------------------------------------------------------------------------------
test('rule table: unique ids, unique method+path, known classes', () => {
  const ids = new Set();
  const shapes = new Set();
  for (const r of rules.AUDIT_RULES) {
    assert.ok(!ids.has(r.id), `duplicate id ${r.id}`);
    ids.add(r.id);
    const k = rules.shapeKey(r.method, `/api${r.path}`);
    assert.ok(!shapes.has(k), `duplicate shape ${k}`);
    shapes.add(k);
    assert.ok(['vin', 'dealer', 'login', 'admin_write'].includes(r.cls), r.id);
    assert.match(r.method, /^(GET|POST|PATCH|PUT|DELETE)$/);
  }
  assert.ok(rules.AUDIT_RULES.length >= 40);
  assert.deepEqual(rules.AUDIT_RULES.filter((r) => r.extra).map((r) => r.id).sort(), ['gathering.dead_letters', 'jobs.get', 'ops.enqueue'],
    'the deliberate additions: ops.enqueue, and the security sprint reads jobs.get and gathering.dead_letters');
});

test('shapeKey ignores parameter names and the trailing slash', () => {
  assert.equal(rules.shapeKey('get', '/api/dealers/:id/'), 'GET /api/dealers/:');
  assert.equal(rules.shapeKey('GET', '/api/m/vin/{vin}/profile'), 'GET /api/m/vin/:/profile');
});

test('native routes are matched by the Express route template, so /dealers/meta is not /dealers/:id', () => {
  const get = (route, params = {}) => hitFor({ method: 'GET', route: { path: route }, params, originalUrl: route });
  assert.equal(get('/api/dealers/:id', { id: '42' }).rule.id, 'dealers.get');
  assert.equal(get('/api/dealers/:id', { id: '42' }).params.id, '42');
  assert.equal(get('/api/dealers').rule.id, 'dealers.list');
  assert.equal(get('/api/dealers/meta'), undefined);
  assert.equal(get('/api/dealers/segments'), undefined);
  assert.equal(get('/api/vehicles/:vin', { vin: VIN }).rule.id, 'vehicles.get');
  assert.equal(get('/api/vehicles/:vin/runs').rule.id, 'vehicles.runs');
  assert.equal(get('/api/vehicles'), undefined);
  assert.equal(get('/api/users'), undefined, 'GET /users is audit none');
  assert.equal(hitFor({ method: 'POST', route: { path: '/api/users' } }).rule.id, 'users.create');
  assert.equal(hitFor({ method: 'PATCH', route: { path: '/api/users/:id' } }).rule.id, 'users.update');
  assert.equal(hitFor({ method: 'DELETE', route: { path: '/api/users/:id' } }).rule.id, 'users.delete');
  assert.equal(hitFor({ method: 'GET', route: { path: '/api/users/:id' } }), undefined, 'the method is part of the key');
  assert.equal(hitFor({ method: 'POST', route: { path: '/api/auth/login' } }).rule.cls, 'login');
  assert.equal(hitFor({ method: 'POST', route: { path: '/api/auth/logout' } }).rule.cls, 'login');
  assert.equal(hitFor({ method: 'POST', route: { path: '/api/scrape/:source' }, params: { source: 'copart' } }).rule.id, 'scrape.trigger');
});

test('HEAD is the GET: the same rule, so a HEAD read leaves the same row (Phase 2 review)', () => {
  assert.equal(hitFor({ method: 'HEAD', originalUrl: `/api/m/vin/${VIN}?as_of=2026-01-01`, route: { path: '/api/m/*' } }).rule.id, 'vin.answer');
  assert.equal(hitFor({ method: 'head', route: { path: '/api/vehicles/:vin' }, params: { vin: VIN } }).rule.id, 'vehicles.get');
  assert.equal(hitFor({ method: 'HEAD', route: { path: '/api/users/:id' } }), undefined, 'GET /users/:id is audit none, so is its HEAD');
  assert.equal(hitFor({ method: 'HEAD', route: { path: '/api/auth/login' } }), undefined, 'a HEAD is never the POST login');
});

test('the typed e-mail of a failed login: an address-shaped string is kept, anything else becomes a marker (nothing free-form in an append-only table)', () => {
  assert.equal(ent.typedEmail('Someone@Example.COM'), 'someone@example.com');
  assert.equal(ent.typedEmail('p2fix-x@p2fix-e2e.invalid'), 'p2fix-x@p2fix-e2e.invalid');
  assert.equal(ent.typedEmail('hunter2-not-an-email'), ent.INVALID_EMAIL_MARKER, 'a password pasted into the e-mail box');
  assert.equal(ent.typedEmail('has space@x.test'), ent.INVALID_EMAIL_MARKER);
  assert.equal(ent.typedEmail('<script>@x.test'), ent.INVALID_EMAIL_MARKER);
  assert.equal(ent.typedEmail('a@b'), ent.INVALID_EMAIL_MARKER);
  assert.equal(ent.typedEmail(`${'a'.repeat(300)}@x.test`), ent.INVALID_EMAIL_MARKER);
  assert.equal(ent.typedEmail(12345), ent.INVALID_EMAIL_MARKER);
  assert.equal(ent.typedEmail(undefined), null);
  assert.equal(ent.typedEmail(''), null);
  assert.equal(ent.typedEmail({ $ne: 1 }), ent.INVALID_EMAIL_MARKER, 'an object is not an address');
});

test('gateway routes are matched on the URL (the gateway is a catch-all)', () => {
  const g = (method, url, route) => hitFor({ method, originalUrl: url, route });
  const a = g('GET', `/api/m/vin/${VIN}/profile?as_of=2026-01-01`);
  assert.equal(a.rule.id, 'vin.profile');
  assert.equal(a.params.vin, VIN);
  assert.equal(g('GET', `/api/m/vin/${VIN}`, { path: '/api/m/*' }).rule.id, 'vin.answer', 'a wildcard route template falls through to the URL');
  assert.equal(g('GET', `/api/m/vin/${VIN}/prices`).rule.id, 'vin.prices');
  assert.equal(g('GET', '/api/m/lab/vinprice?vin=' + VIN).rule.id, 'lab.vinprice');
  assert.equal(g('POST', '/api/m/ops/promote').rule.id, 'ops.promote');
  assert.equal(g('POST', '/api/m/ops/rollback').rule.cls, 'admin_write');
  assert.equal(g('POST', '/api/m/ops/jobs').rule.id, 'ops.enqueue');
  assert.equal(g('GET', '/api/m/ops/promote'), undefined);
  assert.equal(g('GET', '/api/m/lab/price?make=x'), undefined);
  assert.equal(g('GET', '/api/m/vin/a/b/c/d'), undefined);
  assert.equal(g('GET', '/api/m/vin/'), undefined);
  assert.equal(g('GET', '/api/health/live'), undefined);
  assert.equal(g('GET', '/api/mx/vin/' + VIN), undefined, '/api/m/ only');
});

// ---- extraction and rows --------------------------------------------------------------------------------------------------------
test('extractVins: parameter, query, body, vins[]; upper case, de-duplicated, capped, strings only', () => {
  const hit = { rule: { cls: 'vin', param: 'vin', id: 'x', method: 'POST', path: '/x' }, params: { vin: VIN.toLowerCase() } };
  assert.deepEqual(ent.extractVins({ query: { vin: [VIN, 'zzz'] }, body: { vin: VIN, vins: ['abc', 7, null, { a: 1 }] } }, hit), [VIN, 'ZZZ', 'ABC']);
  assert.deepEqual(ent.extractVins({}, { rule: hit.rule, params: {} }), []);
  const many = { body: { vins: Array.from({ length: 80 }, (_, i) => `V${String(i).padStart(16, '0')}`) } };
  assert.equal(ent.extractVins(many, { rule: hit.rule, params: {} }).length, 50);
  assert.deepEqual(ent.extractVins({ body: { vin: `${VIN}\u0000\n` } }, { rule: hit.rule, params: {} }), [VIN], 'control characters are removed');
});

test('vin rows: one per VIN, resource_type vin, route and request id, no body values', () => {
  const req = { rid: 'rid-1', ip: '10.0.0.5', user: { id: 7, email: 'e@x.test', role: 'expert' }, body: { vins: [VIN, 'BADVIN'], secret_note: 'do not store' } };
  const hit = hitFor({ method: 'POST', route: { path: '/api/collect/submit' } });
  const rows = ent.buildEntries(req, hit, { outcome: 'ok' });
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.resourceId), [VIN, 'BADVIN']);
  assert.ok(rows.every((r) => r.resourceType === 'vin' && r.action === 'collect.submit' && r.rid === 'rid-1' && r.actor === 'e@x.test' && r.actorRole === 'expert' && r.ip === '10.0.0.5'));
  assert.equal(rows[0].detail.route, '/api/collect/submit');
  assert.equal(rows[0].detail.user_id, 7);
  assert.equal(rows[1].detail.vin_valid, false);
  assert.ok(!JSON.stringify(rows).includes('do not store'));
});

test('a vin route with no VIN names the id (an AI assessment) instead', () => {
  const hit = hitFor({ method: 'GET', route: { path: '/api/ai/assessments/:id' }, params: { id: '55' } });
  const [row] = ent.buildEntries({ rid: 'r', user: { email: 'a@x.test', role: 'admin' } }, hit, { outcome: 'ok' });
  assert.equal(row.resourceType, 'ai');
  assert.equal(row.resourceId, '55');
});

test('dealer rows: the id, or the filter names for a list, never a staff login value', () => {
  const user = { id: 3, email: 'e@x.test', role: 'expert' };
  const one = ent.buildEntries({ rid: 'r', user }, hitFor({ method: 'GET', route: { path: '/api/dealers/:id' }, params: { id: 'D-17' } }), { outcome: 'ok' });
  assert.equal(one[0].resourceType, 'dealer');
  assert.equal(one[0].resourceId, 'D-17');
  const list = ent.buildEntries(
    { rid: 'r', user, query: { city: 'Tbilisi', manager: 'giorgi.k', expert_login: 'x', page: '2' } },
    hitFor({ method: 'GET', route: { path: '/api/dealers' } }),
    { outcome: 'ok' },
  );
  assert.equal(list[0].resourceType, 'dealer_list');
  assert.equal(list[0].detail.filters.city, 'Tbilisi');
  assert.equal(list[0].detail.filters.manager, '[used]');
  assert.equal(list[0].detail.filters.expert_login, '[used]');
  assert.ok(!JSON.stringify(list).includes('giorgi.k'));
});

test('admin_write rows carry the KEYS that were sent, never the values', () => {
  const hit = hitFor({ method: 'POST', route: { path: '/api/users' } });
  const rows = ent.buildEntries(
    { rid: 'r', user: { id: 1, email: 'boss@x.test', role: 'superadmin' }, body: { email: 'new@x.test', password: 'hunter2-hunter2', role: 'admin' }, query: { dry: '1' } },
    hit,
    { outcome: 'ok' },
  );
  assert.deepEqual(rows[0].detail.keys, ['email', 'password', 'role']);
  assert.deepEqual(rows[0].detail.query_keys, ['dry']);
  assert.ok(!JSON.stringify(rows).includes('hunter2'));
  assert.ok(!JSON.stringify(rows).includes('new@x.test'));
  const upd = ent.buildEntries({ rid: 'r', user: { email: 'a@x.test', role: 'admin' }, body: {} }, hitFor({ method: 'PATCH', route: { path: '/api/users/:id' }, params: { id: '9' } }), { outcome: 'denied', status: 403 });
  assert.equal(upd[0].resourceType, 'users');
  assert.equal(upd[0].resourceId, '9');
  assert.equal(upd[0].outcome, 'denied');
  assert.equal(upd[0].detail.status, 403);
});

test('login rows: the typed email for a failure, the account for a success; logout names the unverified claim', () => {
  const hit = hitFor({ method: 'POST', route: { path: '/api/auth/login' } });
  // The typed address is stored only when it is a real account; otherwise a one-way hash
  const fail = ent.buildEntries({ rid: 'r', ip: '1.2.3.4', body: { email: '  Someone@X.test ', password: 'nope-nope' }, loginKnownAccount: true }, hit, { outcome: 'denied', status: 401, code: 'invalid_credentials' });
  assert.equal(fail[0].actor, 'someone@x.test');
  const stranger = ent.buildEntries({ rid: 'r', ip: '1.2.3.4', body: { email: 'Nobody@X.test', password: 'nope-nope' } }, hit, { outcome: 'denied', status: 401, code: 'invalid_credentials' });
  assert.equal(stranger[0].actor, ent.unknownEmailHash('nobody@x.test'));
  assert.match(stranger[0].actor, /^unknown-account:sha256:[0-9a-f]{16}$/);
  assert.ok(!JSON.stringify(stranger[0]).toLowerCase().includes('nobody@x.test'), 'the address of a non-account is not stored');
  assert.equal(fail[0].outcome, 'denied');
  assert.equal(fail[0].detail.code, 'invalid_credentials');
  assert.equal(fail[0].resourceType, 'session');
  assert.ok(!JSON.stringify(fail).includes('nope-nope'));
  const ok = ent.buildEntries({ rid: 'r', body: { email: 'typed@x.test' } }, hit, { outcome: 'ok', data: { accessToken: 'AAA.BBB.CCC', user: { id: 4, email: 'Real@X.test', role: 'admin' } } });
  assert.equal(ok[0].actor, 'real@x.test');
  assert.equal(ok[0].actorRole, 'admin');
  assert.equal(ok[0].detail.user_id, 4);
  assert.ok(!JSON.stringify(ok).includes('AAA.BBB'));

  const payload = Buffer.from(JSON.stringify({ sub: 4, email: 'out@x.test', role: 'expert' })).toString('base64url');
  const who = ent.unverifiedIdentity(`h.${payload}.s`);
  assert.deepEqual(who, { email: 'out@x.test', role: 'expert', id: 4, unverified: true });
  assert.equal(ent.unverifiedIdentity('garbage'), undefined);
  assert.equal(ent.unverifiedIdentity(null), undefined);
  const lo = ent.buildEntries({ rid: 'r', user: who }, hitFor({ method: 'POST', route: { path: '/api/auth/logout' } }), { outcome: 'ok' });
  assert.equal(lo[0].actor, 'out@x.test');
  assert.equal(lo[0].detail.identity, 'unverified_token');
});

test('outcomeForStatus', () => {
  const f = ent.outcomeForStatus;
  assert.deepEqual([f(200), f(401), f(403), f(429), f(404), f(422), f(500), f(503)], ['ok', 'denied', 'denied', 'denied', 'error', 'error', 'error', 'error']);
});

// ---- detail scrubbing ---------------------------------------------------------------------------------------------------------------
test('scrubDetail: secrets replaced, long strings and arrays cut, depth limited, size bounded', () => {
  const d = svc.scrubDetail({ password: 'p', Authorization: 'Bearer x', api_key: 'k', csrf: '1', cookie: 'c', session: 's', ok: 'fine', long: 'x'.repeat(400), arr: Array.from({ length: 80 }, (_, i) => i), deep: { a: { b: { c: { d: 1 } } } }, n: NaN, big: 10n });
  assert.equal(d.password, '[redacted]');
  assert.equal(d.Authorization, '[redacted]');
  assert.equal(d.api_key, '[redacted]');
  assert.equal(d.csrf, '[redacted]');
  assert.equal(d.cookie, '[redacted]');
  assert.equal(d.session, '[redacted]');
  assert.equal(d.ok, 'fine');
  assert.equal(d.long.length, 303);
  assert.equal(d.arr.length, 50);
  assert.equal(d.deep.a.b.c, '[nested]');
  assert.equal(d.n, null);
  assert.equal(d.big, '10');
  const huge = svc.boundedDetail(Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`k${i}`, 'y'.repeat(290)])));
  assert.equal(huge.truncated, true);
  assert.ok(huge.keys.length <= 40);
  assert.deepEqual(svc.boundedDetail(undefined), {});
});

test('cleanText removes control characters, trims, cuts, and turns empty into null', () => {
  assert.equal(svc.cleanText('  a\u0000b\nc\u007f ', 10), 'abc');
  assert.equal(svc.cleanText('x'.repeat(20), 5), 'xxxxx');
  assert.equal(svc.cleanText('   ', 5), null);
  assert.equal(svc.cleanText(undefined, 5), null);
  assert.equal(svc.cleanText(12, 5), '12');
});

// ---- the writer ---------------------------------------------------------------------------------------------------------------
function fakeDb(opts = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (opts.fail) throw new Error(opts.fail);
      return [];
    },
  };
}
const cfg = (o = {}) => ({ get: (k) => o[k] });

test('AuditService.record inserts one parameterised multi-row statement and counts', async () => {
  const db = fakeDb();
  const a = new svc.AuditService(db, cfg());
  assert.equal(a.failClosed, true);
  const ok = await a.recordMany([
    { rid: 'r1', actor: 'a@x.test', actorRole: 'admin', action: 'users.update', resourceType: 'users', resourceId: '9', outcome: 'ok', ip: '1.1.1.1', detail: { keys: ['name'], password: 'zzz' } },
    { rid: 'r1', action: 'vehicles.get', resourceType: 'vin', resourceId: VIN },
  ]);
  assert.equal(ok, true);
  assert.equal(db.calls.length, 1);
  assert.match(db.calls[0].sql, /^INSERT INTO ops\.audit_log \(request_id, actor, actor_role, action, resource_type, resource_id, outcome, ip, detail\) VALUES \(\$1.*\$9::jsonb\), \(\$10/s);
  assert.equal(db.calls[0].params.length, 18);
  assert.equal(JSON.parse(db.calls[0].params[8]).password, '[redacted]');
  assert.equal(db.calls[0].params[15], 'ok', 'a missing outcome is ok');
  assert.equal(a.stats.written, 2);
  assert.ok(a.stats.lastWriteAt);
  assert.ok(!JSON.stringify(db.calls[0].sql).includes('zzz'), 'values are parameters, never in the SQL text');
});

test('AuditService: a failed insert returns false and is counted; AUDIT_FAIL_CLOSED=false is read', async () => {
  const a = new svc.AuditService(fakeDb({ fail: 'connection terminated' }), cfg({ AUDIT_FAIL_CLOSED: 'false' }));
  assert.equal(a.failClosed, false);
  assert.equal(await a.record({ action: 'x' }), false);
  assert.equal(a.stats.failed, 1);
  assert.equal(a.stats.written, 0);
  assert.ok(a.stats.lastFailureAt);
  assert.equal(await a.recordMany([]), true);
});

test('AuditService coalescing: one row per key and window, the next row says how many were left out', async () => {
  const db = fakeDb();
  const a = new svc.AuditService(db, cfg());
  const e = () => ({ action: 'auth.login', outcome: 'denied', detail: { code: 'login_throttled' }, coalesce: { key: 'k1', windowMs: 80 } });
  assert.equal(await a.record(e()), true);
  assert.equal(await a.record(e()), true);
  assert.equal(await a.record(e()), true);
  assert.equal(db.calls.length, 1);
  assert.equal(a.stats.suppressed, 2);
  await new Promise((r) => setTimeout(r, 120));
  await a.record(e());
  assert.equal(db.calls.length, 2);
  assert.equal(JSON.parse(db.calls[1].params[8]).suppressed, 2);
  await a.record({ ...e(), coalesce: { key: 'other', windowMs: 80 } });
  assert.equal(db.calls.length, 3, 'another key is independent');
});

// ---- the interceptor ----------------------------------------------------------------------------------------------------------------
function ctxFor(req) {
  return { getType: () => 'http', switchToHttp: () => ({ getRequest: () => req, getResponse: () => ({}) }) };
}
function fakeAudit(opts = {}) {
  const rows = [];
  return {
    rows,
    failClosed: opts.failClosed !== false,
    stats: { written: 0, failed: 0 },
    async recordMany(es) {
      rows.push(...es);
      return opts.store !== false;
    },
  };
}
const interceptor = (audit) => new icp.AuditInterceptor(audit, cfg({ COOKIE_NAME: 'vc_session_test' }));

test('interceptor: a successful audited read writes its row before the value is returned', async () => {
  const audit = fakeAudit();
  const req = { method: 'GET', route: { path: '/api/vehicles/:vin' }, params: { vin: VIN }, rid: 'R1', ip: '9.9.9.9', user: { id: 2, email: 'x@x.test', role: 'expert' }, query: {} };
  const out = await lastValueFrom(interceptor(audit).intercept(ctxFor(req), { handle: () => of({ vin: VIN }) }));
  assert.deepEqual(out, { vin: VIN });
  assert.equal(audit.rows.length, 1);
  assert.equal(audit.rows[0].resourceId, VIN);
  assert.equal(audit.rows[0].outcome, 'ok');
  assert.equal(req.auditDone, true);
});

test('interceptor: a route that is not audited costs nothing', async () => {
  const audit = fakeAudit();
  const req = { method: 'GET', route: { path: '/api/dealers/meta' }, params: {}, rid: 'R' };
  assert.deepEqual(await lastValueFrom(interceptor(audit).intercept(ctxFor(req), { handle: () => of(1) })), 1);
  assert.equal(audit.rows.length, 0);
  const notHttp = { getType: () => 'rpc' };
  assert.equal(await lastValueFrom(interceptor(audit).intercept(notHttp, { handle: () => of(2) })), 2);
});

test('interceptor: a handler error is audited by its status and rethrown unchanged', async () => {
  const audit = fakeAudit();
  const req = { method: 'POST', route: { path: '/api/auth/login' }, rid: 'R2', ip: '5.5.5.5', body: { email: 'Who@x.test', password: 'pw-pw-pw' }, loginKnownAccount: true };
  const err = apiError(401, 'invalid_credentials', 'Invalid email or password.');
  await assert.rejects(lastValueFrom(interceptor(audit).intercept(ctxFor(req), { handle: () => throwError(() => err) })), (e) => e === err);
  assert.equal(audit.rows.length, 1);
  assert.equal(audit.rows[0].outcome, 'denied');
  assert.equal(audit.rows[0].actor, 'who@x.test');
  assert.equal(audit.rows[0].detail.code, 'invalid_credentials');
  assert.equal(audit.rows[0].detail.status, 401);
  assert.equal(audit.rows[0].coalesce, undefined);

  const a2 = fakeAudit();
  const thr = apiError(429, 'login_throttled', 'Too many attempts.', { retryAfterS: 30 });
  // a fresh request object: the first one carries auditDone, which stops a second writer
  assert.equal(req.auditDone, true);
  const req2 = { method: 'POST', route: { path: '/api/auth/login' }, rid: 'R2b', ip: '5.5.5.5', body: { email: 'Who@x.test', password: 'pw-pw-pw' }, loginKnownAccount: true };
  await assert.rejects(lastValueFrom(interceptor(a2).intercept(ctxFor(req2), { handle: () => throwError(() => thr) })));
  assert.deepEqual(Object.keys(a2.rows[0].coalesce), ['key', 'windowMs'], 'locked-login rows are coalesced');
  assert.match(a2.rows[0].coalesce.key, /^login_throttled\|5\.5\.5\.5\|who@x\.test$/);

  const a3 = fakeAudit();
  await assert.rejects(lastValueFrom(interceptor(a3).intercept(ctxFor({ method: 'GET', route: { path: '/api/vehicles/:vin' }, params: { vin: VIN }, user: { email: 'e@x.test' } }), { handle: () => throwError(() => new Error('boom')) })));
  assert.equal(a3.rows[0].outcome, 'error');
  assert.equal(a3.rows[0].detail.status, 500);
});

test('interceptor: a VIN or dealer READ whose row cannot be stored is refused (fail closed); a write is not', async () => {
  const bad = fakeAudit({ store: false });
  const read = { method: 'GET', route: { path: '/api/dealers/:id' }, params: { id: '1' }, user: { email: 'e@x.test', role: 'expert' } };
  await assert.rejects(lastValueFrom(interceptor(bad).intercept(ctxFor(read), { handle: () => of({ secret: 'rows' }) })), (e) => {
    assert.ok(e instanceof HttpException);
    assert.equal(e.getStatus(), 500);
    assert.equal(e.getResponse().code, 'internal_error');
    assert.ok(!JSON.stringify(e.getResponse()).includes('rows'));
    return true;
  });
  const write = { method: 'POST', route: { path: '/api/collect/vin' }, body: { vin: VIN }, user: { email: 'e@x.test' } };
  assert.deepEqual(await lastValueFrom(interceptor(bad).intercept(ctxFor(write), { handle: () => of({ started: true }) })), { started: true });
  const open = fakeAudit({ store: false, failClosed: false });
  assert.deepEqual(await lastValueFrom(interceptor(open).intercept(ctxFor(read), { handle: () => of({ ok: 1 }) })), { ok: 1 });
});

test('interceptor: logout is public, so the actor is the token claim, marked unverified', async () => {
  const audit = fakeAudit();
  const payload = Buffer.from(JSON.stringify({ sub: 11, email: 'Gone@x.test', role: 'expert' })).toString('base64url');
  const req = { method: 'POST', route: { path: '/api/auth/logout' }, rid: 'R3', headers: {}, cookies: { vc_session_test: `h.${payload}.s` } };
  await lastValueFrom(interceptor(audit).intercept(ctxFor(req), { handle: () => of({ ok: true }) }));
  assert.equal(audit.rows[0].actor, 'Gone@x.test');
  assert.equal(audit.rows[0].detail.identity, 'unverified_token');
  const none = fakeAudit();
  await lastValueFrom(interceptor(none).intercept(ctxFor({ method: 'POST', route: { path: '/api/auth/logout' }, headers: {}, cookies: {} }), { handle: () => of({ ok: true }) }));
  assert.equal(none.rows[0].actor, null);
});

// ---- the recorder (for handlers that stream) ------------------------------------------------------------------------------------------
const rec = dist('audit/audit-recorder');
test('recorder: null for a route that is not audited, one write per request, and the interceptor then adds nothing', async () => {
  const audit = fakeAudit();
  const recorder = new rec.AuditRecorder(audit, cfg({ COOKIE_NAME: 'vc_session_test' }));
  assert.equal(recorder.failClosed, true);
  assert.equal(await recorder.record({ method: 'GET', originalUrl: '/api/m/lab/price?x=1' }, { outcome: 'ok' }), null);
  assert.equal(audit.rows.length, 0);

  const req = { method: 'GET', originalUrl: `/api/m/vin/${VIN}/profile`, rid: 'G1', ip: '3.3.3.3', user: { id: 2, email: 'x@x.test', role: 'expert' }, query: { as_of: '2026-01-01' } };
  assert.equal(await recorder.record(req, { outcome: 'ok' }), true);
  assert.equal(await recorder.record(req, { outcome: 'ok' }), true, 'a second call is a no-op');
  assert.equal(audit.rows.length, 1);
  assert.deepEqual([audit.rows[0].action, audit.rows[0].resourceId, audit.rows[0].rid], ['vin.profile', VIN, 'G1']);
  // the gateway handler returns after streaming; the interceptor must not write again
  const out = await lastValueFrom(interceptor(audit).intercept(ctxFor(req), { handle: () => of(undefined) }));
  assert.equal(out, undefined);
  assert.equal(audit.rows.length, 1);

  const bad = new rec.AuditRecorder(fakeAudit({ store: false }), cfg({}));
  assert.equal(await bad.record({ method: 'GET', originalUrl: `/api/m/vin/${VIN}`, user: { email: 'e@x.test' } }, { outcome: 'ok' }), false, 'a false result is the handler\'s cue to refuse');
});

// ---- the denied-request middleware --------------------------------------------------------------------------------------------------------
function run403(audit, req, status = 403) {
  const res = new EventEmitter();
  res.statusCode = status;
  const mw = denied.auditDeniedMiddleware(audit, 'vc_session_test');
  let called = false;
  mw(req, res, () => {
    called = true;
  });
  assert.equal(called, true, 'the middleware always calls next');
  res.emit('finish');
}
test('denied middleware: a guard 403 on an audited route leaves a denied row for the user', () => {
  const audit = fakeAudit();
  run403(audit, { method: 'PATCH', route: { path: '/api/users/:id' }, params: { id: '3' }, rid: 'R4', ip: '2.2.2.2', user: { id: 5, email: 'ex@x.test', role: 'expert' }, body: { role: 'superadmin' } });
  assert.equal(audit.rows.length, 1);
  assert.equal(audit.rows[0].outcome, 'denied');
  assert.equal(audit.rows[0].action, 'users.update');
  assert.equal(audit.rows[0].actor, 'ex@x.test');
  assert.deepEqual(audit.rows[0].detail.keys, ['role']);
  assert.equal(audit.rows[0].detail.status, 403);
});
test('denied middleware: a refusal before the JWT guard (CSRF) names the token\'s claim, marked unverified; login never uses a token', () => {
  const payload = Buffer.from(JSON.stringify({ sub: 2, email: 'admin@x.test', role: 'admin' })).toString('base64url');
  const audit = fakeAudit();
  run403(audit, { method: 'POST', route: { path: '/api/users' }, params: {}, rid: 'R5', headers: {}, cookies: { vc_session_test: `h.${payload}.s` }, body: { email: 'x' } });
  assert.deepEqual([audit.rows[0].actor, audit.rows[0].actorRole, audit.rows[0].detail.identity, audit.rows[0].outcome], ['admin@x.test', 'admin', 'unverified_token', 'denied']);
  const login = fakeAudit();
  run403(login, { method: 'POST', route: { path: '/api/auth/login' }, params: {}, rid: 'R6', headers: { authorization: `Bearer h.${payload}.s` }, cookies: {}, body: { email: 'Typed@x.test' } });
  assert.equal(login.rows[0].actor, ent.unknownEmailHash('typed@x.test'), 'refused before the controller ran: not known to be an account, so hashed');
  assert.equal(login.rows[0].detail.identity, undefined);
  const anon = fakeAudit();
  run403(anon, { method: 'POST', route: { path: '/api/users' }, params: {}, headers: {}, cookies: {}, body: {} });
  assert.equal(anon.rows[0].actor, null);
});
test('denied middleware: nothing for 401, for other statuses, for routes that are not audited, or when a row exists already', () => {
  const base = { method: 'PATCH', route: { path: '/api/users/:id' }, params: { id: '3' }, rid: 'R', user: { email: 'e@x.test' } };
  const a1 = fakeAudit();
  run403(a1, base, 401);
  run403(a1, base, 200);
  run403(a1, base, 500);
  run403(a1, { method: 'GET', route: { path: '/api/users' }, user: { email: 'e@x.test' } });
  run403(a1, { ...base, auditDone: true });
  assert.equal(a1.rows.length, 0);
});

'use strict';
// Auth wiring tests: the REAL guards, filter, throttler, body parsers, cookie parser, validation pipe and controllers (AuthController,
// AuthService, JwtStrategy, ServiceTokenGuard) booted through the SAME configureApp() as main.ts, with a fake user store and a fake
// ops.service_client lookup in place of the database. A tiny controller supplies the routes the real API has no equivalent of
// (/api/m/ping for the gateway limiter, a DELETE, a Roles route, a worker-complete route for the 50 MB limit).
//   node --test src/auth/test/app.test.js      (needs `nest build` first)
require('reflect-metadata');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const http = require('http');
const bcrypt = require('bcryptjs');
const jsonwebtoken = require('jsonwebtoken');
const { Module, Controller, Get, Post, Delete, Param, Body, UseGuards } = require('@nestjs/common');
const { NestFactory, APP_GUARD, APP_FILTER } = require('@nestjs/core');
const { ConfigModule } = require('@nestjs/config');
const { JwtModule } = require('@nestjs/jwt');
const { PassportModule } = require('@nestjs/passport');
const { ThrottlerModule } = require('@nestjs/throttler');
const { getRepositoryToken } = require('@nestjs/typeorm');

const dist = (p) => require(path.join(__dirname, '..', '..', '..', 'dist', p));
const { AuthController } = dist('auth/auth.controller');
const { AuthService } = dist('auth/auth.service');
const { JwtStrategy } = dist('auth/jwt.strategy');
const { UsersService } = dist('auth/users.service');
const { LoginThrottleService } = dist('auth/login-throttle.service');
const { JwtAuthGuard, RolesGuard } = dist('auth/guards');
const { CsrfGuard } = dist('auth/csrf.guard');
const { Roles, Public, CurrentUser, ServiceClient } = dist('auth/decorators');
const { ServiceAuth } = dist('auth/service-token.guard');
const svc = dist('auth/service-token.service');
const { User } = dist('entities/user.entity');
const { PlatformExceptionFilter } = dist('common/exception.filter');
const { GatewayRateLimitGuard, THROTTLER_OPTIONS } = dist('common/rate-limit');
const { configureApp } = dist('common/configure-app');

const SECRET = 'p22-test-secret-' + 'x'.repeat(40);
const COOKIE = 'vc_session_stage';
const ORIGIN = 'http://localhost:3101';
const PASSWORD = 'correct horse battery staple 42';
const HASH = bcrypt.hashSync(PASSWORD, 4);

const USERS = [
  { id: 1, email: 'super@p22.test', name: 'Super', role: 'superadmin', isActive: true, passwordHash: HASH },
  { id: 2, email: 'admin@p22.test', name: 'Admin', role: 'admin', isActive: true, passwordHash: HASH },
  { id: 3, email: 'expert@p22.test', name: 'Expert', role: 'expert', isActive: true, passwordHash: HASH },
  { id: 4, email: 'off@p22.test', name: 'Off', role: 'expert', isActive: false, passwordHash: HASH },
  { id: 5, email: 'expert2@p22.test', name: 'Expert Two', role: 'expert', isActive: true, passwordHash: HASH },
];
const TOKENS = {
  ['worker-token-' + 'a'.repeat(40)]: { id: 1, name: 'worker-scrape', scopes: ['worker:claim'], capabilities: ['scrape.copart', 'office-vpn'], queues: ['scrape'], legacy: false },
  ['models-token-' + 'b'.repeat(40)]: { id: 2, name: 'models-api', scopes: ['internal:spend'], capabilities: [], queues: [], legacy: false },
};
const legacy = { enabled: false };

// ---- the routes only this test has ---------------------------------------------------------------------------------------------
class TestRoutes {
  ping(u) { return { ok: true, user: u.id }; }
  post(body) { return { echo: body && body.n }; }
  del() { return { deleted: true }; }
  admin() { return { admin: true }; }
  boom() { throw new Error('select * from users where password=hunter2 /home/someone/secret.js'); }
  pub() { return { public: true }; }
}
Controller('t')(TestRoutes);
const methodDec = (name, ...decs) => { const d = Object.getOwnPropertyDescriptor(TestRoutes.prototype, name); decs.forEach((x) => x(TestRoutes.prototype, name, d)); };
methodDec('post', Post('post'));
methodDec('del', Delete('del'));
methodDec('admin', Get('admin'), Roles('admin', 'superadmin'));
methodDec('boom', Get('boom'));
methodDec('pub', Get('pub'), Public());
Body()(TestRoutes.prototype, 'post', 0);
CurrentUser()(TestRoutes.prototype, 'ping', 0);
class MRoutes { ping(u) { return { ok: true, user: u.id }; } }
Controller('m')(MRoutes);
{ const d = Object.getOwnPropertyDescriptor(MRoutes.prototype, 'ping'); Get('ping')(MRoutes.prototype, 'ping', d); CurrentUser()(MRoutes.prototype, 'ping', 0); }
// the test controller's "ping" belongs to MRoutes; TestRoutes.ping stays unrouted
class WorkerRoutes {
  claim(client) { return { client: client.name, legacy: client.legacy, capabilities: client.capabilities }; }
  complete(id, body) { return { id, bytes: JSON.stringify(body).length }; }
  spend() { return { spent: true }; }
}
Controller('worker-api')(WorkerRoutes);
{
  const m = (n, ...decs) => { const d = Object.getOwnPropertyDescriptor(WorkerRoutes.prototype, n); decs.forEach((x) => x(WorkerRoutes.prototype, n, d)); };
  m('claim', ServiceAuth('worker:claim'), Post('claim'));
  ServiceClient()(WorkerRoutes.prototype, 'claim', 0);
  m('complete', ServiceAuth('worker:claim'), Post('jobs/:id/complete'));
  Param('id')(WorkerRoutes.prototype, 'complete', 0);
  Body()(WorkerRoutes.prototype, 'complete', 1);
  m('spend', ServiceAuth('internal:spend'), Post('spend'));
}
const fakeUsersService = {
  findByEmailWithHash: async (email) => USERS.find((u) => u.email.toLowerCase() === String(email).toLowerCase()) || null,
  touchLogin: async () => undefined,
};
const fakeUsersRepo = { findOne: async ({ where }) => USERS.find((u) => u.id === where.id) || null };
const fakeServiceTokens = {
  authenticate: async (t) => TOKENS[t] || null,
  legacyClient: (t) => (legacy.enabled && t === 'legacy-token' ? svc.LEGACY_CLIENT : null),
};

class TestModule {}
Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: true,
      load: [() => ({ JWT_SECRET: SECRET, COOKIE_NAME: COOKIE, FRONTEND_ORIGIN: ORIGIN, JWT_EXPIRES_IN: '12h' })],
    }),
    PassportModule,
    JwtModule.register({ secret: SECRET, signOptions: { algorithm: 'HS256', expiresIn: '12h' } }),
    ThrottlerModule.forRoot(THROTTLER_OPTIONS),
  ],
  controllers: [AuthController, TestRoutes, MRoutes, WorkerRoutes],
  providers: [
    AuthService,
    JwtStrategy,
    LoginThrottleService,
    { provide: UsersService, useValue: fakeUsersService },
    { provide: getRepositoryToken(User), useValue: fakeUsersRepo },
    { provide: svc.ServiceTokenService, useValue: fakeServiceTokens },
    { provide: APP_FILTER, useClass: PlatformExceptionFilter },
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: GatewayRateLimitGuard },
  ],
})(TestModule);

let app;
let base;
test.before(async () => {
  app = await NestFactory.create(TestModule, { bodyParser: false, logger: false });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
});
test.after(async () => { await app.close(); });

async function call(method, url, { headers = {}, body, raw } = {}) {
  const init = { method, headers: { ...headers } };
  if (raw !== undefined) { init.body = raw; init.headers['content-type'] ??= 'application/json'; }
  else if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] ??= 'application/json'; }
  const r = await fetch(base + url, init);
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, headers: r.headers, json, text };
}
function rawPost(pathname, headers, bodyStr) {
  return new Promise((resolve) => {
    const u = new URL(base);
    const buf = Buffer.from(bodyStr);
    const req = http.request({ method: 'POST', host: u.hostname, port: u.port, path: pathname, headers: { ...headers, 'content-length': buf.length } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* not json */ }
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('error', (error) => resolve({ status: 0, json: null, error: error.code || String(error) }));
    req.end(buf);
  });
}
const cookieOf = (r) => { const m = /vc_session_stage=([^;]+)/.exec(r.headers.get('set-cookie') || ''); return m ? m[1] : null; };
const bearer = (t) => ({ authorization: `Bearer ${t}` });
const jar = (t) => ({ cookie: `${COOKIE}=${t}` });
// Every request comes from loopback, and the throttle is keyed on ip+email, so each test uses its own emails.
const login = (email, password = PASSWORD, headers = {}) => call('POST', '/api/auth/login', { body: { email, password }, headers });
const tokenFor = async (email) => (await login(email)).json.accessToken;

test('login sets the session cookie AND still returns the token; the cookie has the contract attributes', async () => {
  const r = await login('expert@p22.test');
  assert.equal(r.status, 200);
  assert.ok(r.json.accessToken && r.json.user && r.json.user.role === 'expert');
  assert.equal(r.json.user.passwordHash, undefined);
  const sc = r.headers.get('set-cookie');
  assert.match(sc, /^vc_session_stage=/);
  assert.match(sc, /HttpOnly/i);
  assert.match(sc, /SameSite=Lax/i);
  assert.match(sc, /Path=\//);
  assert.match(sc, /Max-Age=43200/);
  assert.doesNotMatch(sc, /Secure/i, 'COOKIE_SECURE is not true here');
  assert.equal(cookieOf(r), r.json.accessToken, 'the cookie carries the same JWT');
  assert.match(r.headers.get('x-request-id'), /^[0-9a-f-]{36}$/);
  assert.equal(r.headers.get('x-powered-by'), null);
});

test('who am I: cookie, Bearer, neither; Bearer wins over the cookie; the cookie of another environment is ignored', async () => {
  const expert = await tokenFor('expert@p22.test');
  const admin = await tokenFor('admin@p22.test');
  const viaCookie = await call('GET', '/api/auth/me', { headers: jar(expert) });
  assert.equal(viaCookie.status, 200);
  assert.equal(viaCookie.json.email, 'expert@p22.test');
  const viaBearer = await call('GET', '/api/auth/me', { headers: bearer(admin) });
  assert.equal(viaBearer.json.email, 'admin@p22.test');
  const both = await call('GET', '/api/auth/me', { headers: { ...bearer(admin), ...jar(expert) } });
  assert.equal(both.json.email, 'admin@p22.test', 'Bearer wins');
  const badBearerGoodCookie = await call('GET', '/api/auth/me', { headers: { authorization: 'Bearer not.a.jwt', ...jar(expert) } });
  assert.equal(badBearerGoodCookie.status, 401, 'a bad Bearer is not rescued by the cookie');
  const none = await call('GET', '/api/auth/me');
  assert.equal(none.status, 401);
  assert.equal(none.json.code, 'auth_required');
  assert.equal(none.json.rid, none.headers.get('x-request-id'));
  const other = await call('GET', '/api/auth/me', { headers: { cookie: `vc_session=${expert}` } });
  assert.equal(other.status, 401, 'the live cookie name is not read by the stage app');
});

test('401 codes: expired, wrong algorithm, none, deactivated', async () => {
  const exp = jsonwebtoken.sign({ sub: 3, email: 'expert@p22.test', role: 'expert', name: 'E' }, SECRET, { algorithm: 'HS256', expiresIn: -30 });
  const e = await call('GET', '/api/auth/me', { headers: bearer(exp) });
  assert.equal(e.status, 401);
  assert.equal(e.json.code, 'session_expired');
  const hs512 = jsonwebtoken.sign({ sub: 3, email: 'expert@p22.test', role: 'expert', name: 'E' }, SECRET, { algorithm: 'HS512', expiresIn: 60 });
  const a = await call('GET', '/api/auth/me', { headers: bearer(hs512) });
  assert.equal(a.status, 401, 'HS512 is refused although the secret is right');
  assert.equal(a.json.code, 'auth_required');
  const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from('{"sub":1,"role":"superadmin"}').toString('base64url')}.`;
  assert.equal((await call('GET', '/api/auth/me', { headers: bearer(none) })).status, 401);
  const wrongKey = jsonwebtoken.sign({ sub: 1, email: 'super@p22.test', role: 'superadmin', name: 'S' }, 'another-secret-' + 'y'.repeat(40), { algorithm: 'HS256', expiresIn: 60 });
  assert.equal((await call('GET', '/api/auth/me', { headers: bearer(wrongKey) })).status, 401);
  const disabled = jsonwebtoken.sign({ sub: 4, email: 'off@p22.test', role: 'expert', name: 'O' }, SECRET, { algorithm: 'HS256', expiresIn: 60 });
  const d = await call('GET', '/api/auth/me', { headers: bearer(disabled) });
  assert.equal(d.status, 401);
  assert.equal(d.json.code, 'account_disabled');
  const gone = jsonwebtoken.sign({ sub: 99, email: 'gone@p22.test', role: 'admin', name: 'G' }, SECRET, { algorithm: 'HS256', expiresIn: 60 });
  assert.equal((await call('GET', '/api/auth/me', { headers: bearer(gone) })).json.code, 'account_disabled', 'a deleted user is as dead as a disabled one');
});

test('CSRF: a cookie-authenticated POST needs X-VC-Csrf; Bearer does not; login does not; logout does', async () => {
  const t = await tokenFor('expert@p22.test');
  const no = await call('POST', '/api/t/post', { headers: jar(t), body: { n: 1 } });
  assert.equal(no.status, 403);
  assert.equal(no.json.code, 'csrf_required');
  const yes = await call('POST', '/api/t/post', { headers: { ...jar(t), 'x-vc-csrf': '1' }, body: { n: 1 } });
  assert.equal(yes.status, 201);
  assert.deepEqual(yes.json, { echo: 1 });
  const bearerOnly = await call('POST', '/api/t/post', { headers: bearer(t), body: { n: 2 } });
  assert.equal(bearerOnly.status, 201);
  const get = await call('GET', '/api/auth/me', { headers: jar(t) });
  assert.equal(get.status, 200, 'GET needs no header');
  const empty = await call('POST', '/api/t/post', { headers: { ...jar(t), 'x-vc-csrf': '' }, body: { n: 1 } });
  assert.equal(empty.status, 403);
  // a stale cookie in the jar must not make signing in impossible
  const relog = await call('POST', '/api/auth/login', { headers: jar('stale.cookie.value'), body: { email: 'expert@p22.test', password: PASSWORD } });
  assert.equal(relog.status, 200);
  // logout: header required while a cookie is present; clears the cookie
  const lo1 = await call('POST', '/api/auth/logout', { headers: jar(t) });
  assert.equal(lo1.status, 403);
  assert.equal(lo1.json.code, 'csrf_required');
  const lo2 = await call('POST', '/api/auth/logout', { headers: { ...jar(t), 'x-vc-csrf': '1' } });
  assert.equal(lo2.status, 200);
  const cleared = lo2.headers.get('set-cookie');
  assert.match(cleared, /^vc_session_stage=;/);
  assert.match(cleared, /Expires=Thu, 01 Jan 1970/);
  assert.match(cleared, /HttpOnly/i);
  assert.match(cleared, /Path=\//);
  // a public route with a cookie but no header is still a state-changing cookie request
  assert.equal((await call('GET', '/api/t/pub')).status, 200);
});

test('roles and the global DELETE rule answer with their own codes', async () => {
  const expert = await tokenFor('expert@p22.test');
  const admin = await tokenFor('admin@p22.test');
  const sup = await tokenFor('super@p22.test');
  const r1 = await call('GET', '/api/t/admin', { headers: bearer(expert) });
  assert.equal(r1.status, 403);
  assert.equal(r1.json.code, 'forbidden_role');
  assert.match(r1.json.message, /Requires role: admin or superadmin\. You are expert\./);
  assert.deepEqual(r1.json.params, { required: ['admin', 'superadmin'], yourRole: 'expert' });
  assert.equal((await call('GET', '/api/t/admin', { headers: bearer(admin) })).status, 200);
  const d1 = await call('DELETE', '/api/t/del', { headers: bearer(admin) });
  assert.equal(d1.status, 403);
  assert.equal(d1.json.code, 'delete_requires_superadmin');
  assert.equal((await call('DELETE', '/api/t/del', { headers: bearer(sup) })).status, 200);
});

test('login: 5 failures lock the pair, the 6th is 429 with Retry-After, even with the right password; other emails and successes are unaffected', async () => {
  const email = 'expert2@p22.test';
  for (let i = 0; i < 5; i++) {
    const r = await login(email, 'wrong password ' + i);
    assert.equal(r.status, 401, `attempt ${i + 1}`);
    assert.equal(r.json.code, 'invalid_credentials');
  }
  const sixth = await login(email, 'wrong again');
  assert.equal(sixth.status, 429);
  assert.equal(sixth.json.code, 'login_throttled');
  assert.ok(sixth.json.retry_after_s >= 1);
  assert.equal(sixth.headers.get('retry-after'), String(sixth.json.retry_after_s));
  assert.match(sixth.json.message, /Too many attempts/);
  const right = await login(email);
  assert.equal(right.status, 429, 'a locked pair is not even checked, so a correct guess teaches nothing');
  // another email from the same address is fine
  assert.equal((await login('expert@p22.test')).status, 200);
  // successes never count: 12 good logins in a row from this address
  for (let i = 0; i < 12; i++) assert.equal((await login('admin@p22.test')).status, 200);
});

test('login: unknown email and wrong password are the same answer; disabled is revealed only after the right password', async () => {
  const a = await login('nobody@p22.test', 'x');
  const b = await login('super@p22.test', 'definitely wrong');
  assert.equal(a.status, 401); assert.equal(b.status, 401);
  assert.deepEqual({ ...a.json, rid: 0 }, { ...b.json, rid: 0 });
  assert.equal((await login('off@p22.test', 'wrong')).json.code, 'invalid_credentials');
  const off = await login('off@p22.test');
  assert.equal(off.status, 401);
  assert.equal(off.json.code, 'account_disabled');
});

test('validation answers 422 validation_failed with a joined message and details', async () => {
  const r = await call('POST', '/api/auth/login', { body: { email: 'not-an-email', password: 'x' } });
  assert.equal(r.status, 422);
  assert.equal(r.json.code, 'validation_failed');
  assert.equal(r.json.error, 'Unprocessable Entity');
  assert.equal(r.json.message, 'A valid email is required.');
  assert.deepEqual(r.json.details, [{ field: 'email', issue: 'is_email', message: 'A valid email is required.' }]);
  const extra = await call('POST', '/api/auth/login', { body: { email: 'a@b.test', password: 'x', admin: true } });
  assert.equal(extra.status, 422);
  assert.equal(extra.json.details[0].field, 'admin');
});

test('body limits: 1 MB everywhere (413 with the error body), 50 MB only on worker complete, malformed JSON is a 400 with the error body', async () => {
  const two = JSON.stringify({ email: 'a@b.test', password: 'x'.repeat(2 * 1024 * 1024) });
  const r = await call('POST', '/api/auth/login', { raw: two });
  assert.equal(r.status, 413);
  assert.equal(r.json.code, 'payload_too_large');
  assert.equal(r.json.statusCode, 413);
  assert.match(r.json.rid, /^[0-9a-f-]{36}$/);
  assert.equal(r.headers.get('x-request-id'), r.json.rid);
  const under = JSON.stringify({ email: 'a@b.test', password: 'x'.repeat(900 * 1024) });
  const u = await call('POST', '/api/auth/login', { raw: under });
  assert.notEqual(u.status, 413, '900 kB is under the limit');
  // worker complete: 2 MB passes, 51 MB does not
  const tok = { 'x-service-token': Object.keys(TOKENS)[0] };
  const ok2 = await call('POST', '/api/worker-api/jobs/7/complete', { headers: tok, raw: JSON.stringify({ payload: 'p'.repeat(2 * 1024 * 1024) }) });
  assert.equal(ok2.status, 201);
  assert.ok(ok2.json.bytes > 2 * 1024 * 1024);
  // 51 MB: a plain http client, because the server answers before it has read the body and fetch may report the closed
  // connection instead of the status.
  const big = await rawPost('/api/worker-api/jobs/7/complete', { ...tok, 'content-type': 'application/json' }, JSON.stringify({ payload: 'p'.repeat(51 * 1024 * 1024) }));
  assert.equal(big.status, 413, JSON.stringify(big.error || ''));
  assert.equal(big.json.code, 'payload_too_large');
  // another worker route is still 1 MB
  const run = await call('POST', '/api/worker-api/claim', { headers: tok, raw: JSON.stringify({ workerId: 'w', pad: 'p'.repeat(2 * 1024 * 1024) }) });
  assert.equal(run.status, 413);
  const bad = await call('POST', '/api/auth/login', { raw: '{"email": ' });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.code, 'bad_request');
  assert.equal(bad.json.message, 'The request body is not valid JSON.');
});

test('unknown route, a thrown Error and a client-supplied request id', async () => {
  const nf = await call('GET', '/api/nope/x', { headers: bearer(await tokenFor('admin@p22.test')) });
  assert.equal(nf.status, 404);
  assert.equal(nf.json.code, 'not_found');
  assert.equal(nf.json.error, 'Not Found');
  const boom = await call('GET', '/api/t/boom', { headers: bearer(await tokenFor('admin@p22.test')) });
  assert.equal(boom.status, 500);
  assert.equal(boom.json.code, 'internal_error');
  assert.equal(boom.json.message, 'Something went wrong on our side.');
  assert.ok(!boom.text.includes('hunter2') && !boom.text.includes('/home/someone'), 'nothing of the Error reaches the body');
  const mine = await call('GET', '/api/t/pub', { headers: { 'x-request-id': 'attacker-chosen-id' } });
  assert.notEqual(mine.headers.get('x-request-id'), 'attacker-chosen-id');
  const a = await call('GET', '/api/t/pub'); const b = await call('GET', '/api/t/pub');
  assert.notEqual(a.headers.get('x-request-id'), b.headers.get('x-request-id'));
});

test('CORS: the exact platform origin only, credentials on, X-VC-Csrf allowed', async () => {
  const ok = await call('OPTIONS', '/api/t/post', { headers: { origin: ORIGIN, 'access-control-request-method': 'POST', 'access-control-request-headers': 'x-vc-csrf,content-type' } });
  assert.equal(ok.headers.get('access-control-allow-origin'), ORIGIN);
  assert.equal(ok.headers.get('access-control-allow-credentials'), 'true');
  assert.match(ok.headers.get('access-control-allow-headers'), /X-VC-Csrf/i);
  const evil = await call('OPTIONS', '/api/t/post', { headers: { origin: 'http://localhost:5999', 'access-control-request-method': 'POST', 'access-control-request-headers': 'x-vc-csrf' } });
  assert.equal(evil.headers.get('access-control-allow-origin'), null, 'another localhost port is not the platform');
  const evil2 = await call('GET', '/api/t/pub', { headers: { origin: 'https://evil.example' } });
  assert.equal(evil2.headers.get('access-control-allow-origin'), null);
});

test('service tokens: scope, class and legacy flag', async () => {
  const w = { 'x-service-token': Object.keys(TOKENS)[0] };
  const m = { 'x-service-token': Object.keys(TOKENS)[1] };
  const none = await call('POST', '/api/worker-api/claim', { body: { workerId: 'w' } });
  assert.equal(none.status, 401);
  assert.equal(none.json.code, 'service_token_invalid');
  const wrong = await call('POST', '/api/worker-api/claim', { headers: { 'x-service-token': 'nope' }, body: { workerId: 'w' } });
  assert.equal(wrong.json.code, 'service_token_invalid');
  // a user's JWT never opens a service route
  const jwt = await tokenFor('super@p22.test');
  const viaJwt = await call('POST', '/api/worker-api/claim', { headers: bearer(jwt), body: { workerId: 'w' } });
  assert.equal(viaJwt.status, 401);
  assert.equal(viaJwt.json.code, 'service_token_invalid');
  const ok = await call('POST', '/api/worker-api/claim', { headers: w, body: { workerId: 'w' } });
  assert.equal(ok.status, 201);
  assert.deepEqual(ok.json, { client: 'worker-scrape', legacy: false, capabilities: ['scrape.copart', 'office-vpn'] });
  // scope: the models-api token has internal:spend, not worker:claim; the scraper token is the other way round
  const noScope = await call('POST', '/api/worker-api/claim', { headers: m, body: { workerId: 'w' } });
  assert.equal(noScope.status, 403);
  assert.equal(noScope.json.code, 'service_scope');
  assert.equal((await call('POST', '/api/worker-api/spend', { headers: m, body: {} })).status, 201);
  assert.equal((await call('POST', '/api/worker-api/spend', { headers: w, body: {} })).json.code, 'service_scope');
  // a service token is not a browser session
  const asUser = await call('GET', '/api/auth/me', { headers: w });
  assert.equal(asUser.status, 401);
  assert.equal(asUser.json.code, 'auth_required');
  // legacy shared token: refused unless the flag is on, and then only with worker:claim
  const lg = { 'x-worker-token': 'legacy-token' };
  assert.equal((await call('POST', '/api/worker-api/claim', { headers: lg, body: { workerId: 'w' } })).json.code, 'service_token_invalid');
  legacy.enabled = true;
  try {
    const l = await call('POST', '/api/worker-api/claim', { headers: lg, body: { workerId: 'w' } });
    assert.equal(l.status, 201);
    assert.equal(l.json.legacy, true);
    assert.equal((await call('POST', '/api/worker-api/spend', { headers: lg, body: {} })).json.code, 'service_scope');
    assert.equal((await call('POST', '/api/worker-api/claim', { headers: { 'x-worker-token': 'wrong' }, body: { workerId: 'w' } })).json.code, 'service_token_invalid');
  } finally {
    legacy.enabled = false;
  }
});

test('/api/m is limited to 120 per minute PER USER; other routes and other users are not', async () => {
  const a = bearer(await tokenFor('super@p22.test'));
  const b = bearer(await tokenFor('admin@p22.test'));
  let last;
  for (let i = 1; i <= 120; i++) { last = await call('GET', '/api/m/ping', { headers: a }); if (last.status !== 200) break; }
  assert.equal(last.status, 200, '120 requests are allowed');
  assert.equal(last.json.user, 1);
  const over = await call('GET', '/api/m/ping', { headers: a });
  assert.equal(over.status, 429);
  assert.equal(over.json.code, 'rate_limited');
  assert.ok(over.json.retry_after_s >= 1 && over.json.retry_after_s <= 60);
  assert.equal(over.headers.get('retry-after'), String(over.json.retry_after_s));
  assert.equal((await call('GET', '/api/m/ping', { headers: b })).status, 200, 'another user has their own budget');
  assert.equal((await call('GET', '/api/auth/me', { headers: a })).status, 200, 'routes outside /api/m are not limited');
  assert.equal((await call('GET', '/api/m/ping')).status, 401, 'unauthenticated requests are answered 401 before the limiter');
});

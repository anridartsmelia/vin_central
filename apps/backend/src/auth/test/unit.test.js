'use strict';
// Auth pure tests: no server, no database. Run on the host from the build context (tools/ci/P2.2.sh):
//   node --test src/auth/test/unit.test.js        (needs `nest build` first: the tests load dist/)
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { HttpException, BadRequestException, NotFoundException, ForbiddenException } = require('@nestjs/common');

const dist = (p) => require(path.join(__dirname, '..', '..', '..', 'dist', p));
const session = dist('auth/session');
const csrf = dist('auth/csrf.guard');
const { renderError, defaultCodeForStatus, isDbUnavailable } = dist('common/exception.filter');
const { apiError, ERROR_CODES } = dist('common/api-error');
const bodyLimits = dist('common/body-limits');
const cfg = dist('common/configure-app');
const rate = dist('common/rate-limit');
const web = dist('common/web-static');
const svc = dist('auth/service-token.service');
const cli = dist('auth/service-clients.cli');
const { LoginThrottleService, LOGIN_RULES } = dist('auth/login-throttle.service');

const conf = (o) => ({ get: (k, d) => (o[k] !== undefined ? o[k] : d) });
const req = (o = {}) => ({ method: 'POST', headers: {}, cookies: {}, ...o });

test('session config: name, secure flag and the rules a browser would silently break', () => {
  assert.deepEqual(session.readSessionConfig(conf({})), { cookieName: 'vc_session', secure: false });
  assert.deepEqual(session.readSessionConfig(conf({ COOKIE_NAME: 'vc_session_stage', COOKIE_SECURE: 'false' })), { cookieName: 'vc_session_stage', secure: false });
  assert.deepEqual(session.readSessionConfig(conf({ COOKIE_NAME: '__Host-vc_session', COOKIE_SECURE: 'true' })), { cookieName: '__Host-vc_session', secure: true });
  assert.throws(() => session.readSessionConfig(conf({ COOKIE_NAME: '__Host-vc_session' })), /COOKIE_SECURE=true/);
  assert.throws(() => session.readSessionConfig(conf({ COOKIE_NAME: 'bad name;' })), /valid cookie name/);
  assert.throws(() => session.readSessionConfig(conf({ COOKIE_SECURE: 'yes' })), /"true" or "false"/);
});

test('token extraction: Bearer wins over the cookie, cookie is the fallback, nothing is null', () => {
  const ex = session.extractSessionJwt('vc_session_stage');
  assert.equal(ex(req({ headers: { authorization: 'Bearer abc.def.ghi' }, cookies: { vc_session_stage: 'cookie.jwt.x' } })), 'abc.def.ghi');
  assert.equal(ex(req({ headers: {}, cookies: { vc_session_stage: 'cookie.jwt.x' } })), 'cookie.jwt.x');
  assert.equal(ex(req({ headers: { authorization: 'Basic Zm9v' }, cookies: { vc_session_stage: 'cookie.jwt.x' } })), 'cookie.jwt.x');
  // the cookie of ANOTHER environment is not read
  assert.equal(ex(req({ cookies: { vc_session: 'live.jwt.x' } })), null);
  assert.equal(ex(req()), null);
});

test('the user re-check is well inside the 10 s the contract promises', () => {
  assert.ok(dist('auth/jwt.strategy').SESSION_CACHE_MS <= 5000);
});

test('jwtLifetimeSeconds reads iat and exp from the token', () => {
  const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  assert.equal(session.jwtLifetimeSeconds(`${b({ alg: 'HS256' })}.${b({ iat: 1000, exp: 44200 })}.sig`), 43200);
  assert.equal(session.jwtLifetimeSeconds('garbage'), null);
});

test('csrf decision table', () => {
  const c = 'vc_session_stage';
  const cookie = { vc_session_stage: 'j.w.t' };
  assert.equal(csrf.csrfDecision(req({ method: 'GET', cookies: cookie }), c), 'ok');
  assert.equal(csrf.csrfDecision(req({ method: 'HEAD', cookies: cookie }), c), 'ok');
  assert.equal(csrf.csrfDecision(req({ method: 'OPTIONS', cookies: cookie }), c), 'ok');
  assert.equal(csrf.csrfDecision(req({ method: 'POST', cookies: cookie }), c), 'missing');
  assert.equal(csrf.csrfDecision(req({ method: 'DELETE', cookies: cookie }), c), 'missing');
  assert.equal(csrf.csrfDecision(req({ method: 'PATCH', cookies: cookie, headers: { 'x-vc-csrf': '' } }), c), 'missing');
  assert.equal(csrf.csrfDecision(req({ method: 'PATCH', cookies: cookie, headers: { 'x-vc-csrf': '  ' } }), c), 'missing');
  assert.equal(csrf.csrfDecision(req({ method: 'POST', cookies: cookie, headers: { 'x-vc-csrf': '1' } }), c), 'ok');
  // Bearer is exempt; so is a request with no session cookie (the JWT guard answers it)
  assert.equal(csrf.csrfDecision(req({ method: 'POST', cookies: cookie, headers: { authorization: 'Bearer a.b.c' } }), c), 'ok');
  assert.equal(csrf.csrfDecision(req({ method: 'POST' }), c), 'ok');
  // another environment's cookie is not a session here
  assert.equal(csrf.csrfDecision(req({ method: 'POST', cookies: { vc_session: 'x' } }), c), 'ok');
});

test('error body: HttpException keeps its status and message, adds code and rid', () => {
  const r = renderError(new NotFoundException('Cannot GET /api/x'), 'rid-12345678');
  assert.equal(r.status, 404);
  assert.deepEqual(r.body, { statusCode: 404, error: 'Not Found', message: 'Cannot GET /api/x', code: 'not_found', rid: 'rid-12345678' });
  const f = renderError(new ForbiddenException('nope'), 'rid-12345678');
  assert.equal(f.body.code, 'forbidden_role');
  const c = renderError(new HttpException('exists', 409), 'rid-12345678');
  assert.equal(c.body.statusCode, 409);
  assert.equal(c.body.code, 'bad_request', '409 has no code of its own in the closed set');
});

test('error body: an own code, params and details are carried; an unknown code is not', () => {
  const a = renderError(apiError(403, 'csrf_required', 'need header', { params: { x: 1 } }), 'rid-12345678');
  assert.equal(a.body.code, 'csrf_required');
  assert.deepEqual(a.body.params, { x: 1 });
  const bogus = renderError(new HttpException({ code: 'made_up_code', message: 'm' }, 400), 'rid-12345678');
  assert.equal(bogus.body.code, 'bad_request');
  const v = renderError(apiError(422, 'validation_failed', 'x', { details: [{ field: 'email', issue: 'is_email', message: 'A valid email is required.' }, { nope: 1 }] }), 'rid-12345678');
  assert.deepEqual(v.body.details, [{ field: 'email', issue: 'is_email', message: 'A valid email is required.' }]);
});

test('error body: a ValidationPipe-style array message is joined into one sentence and listed in details', () => {
  const r = renderError(new BadRequestException(['a must be a string', 'b must be a number']), 'rid-12345678');
  assert.equal(r.body.message, 'a must be a string; b must be a number');
  assert.equal(r.body.details.length, 2);
});

test('error body: 429 always carries retry_after_s and the Retry-After header; 503 busy too', () => {
  const t = renderError(new HttpException('slow down', 429), 'rid-12345678');
  assert.equal(t.body.code, 'rate_limited');
  assert.equal(t.body.retry_after_s, 60);
  assert.equal(t.headers['Retry-After'], '60');
  const l = renderError(apiError(429, 'login_throttled', 'wait', { retryAfterS: 8.2 }), 'rid-12345678');
  assert.equal(l.body.retry_after_s, 9);
  assert.equal(l.headers['Retry-After'], '9');
  const b = renderError(new HttpException('full', 503), 'rid-12345678');
  assert.equal(b.body.code, 'busy');
  assert.equal(b.body.retry_after_s, 5);
});

test('error body: anything else is a fixed 500 sentence; a body-parser error is a client error; a DB outage is 503', () => {
  const e = renderError(new Error('select * from users where password = secret at /home/someone/x.js:1'), 'rid-12345678');
  assert.equal(e.status, 500);
  assert.equal(e.body.code, 'internal_error');
  assert.equal(e.body.message, 'Something went wrong on our side.');
  assert.ok(!JSON.stringify(e.body).includes('select'), 'no SQL, path or secret in the body');
  const big = renderError(Object.assign(new Error('request entity too large'), { status: 413, expose: true, type: 'entity.too.large' }), 'rid-12345678');
  assert.equal(big.status, 413);
  assert.equal(big.body.code, 'payload_too_large');
  const bad = renderError(Object.assign(new SyntaxError('Unexpected token'), { status: 400, expose: true, type: 'entity.parse.failed' }), 'rid-12345678');
  assert.equal(bad.body.code, 'bad_request');
  assert.equal(bad.body.message, 'The request body is not valid JSON.');
  const db = renderError(Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5434'), { code: 'ECONNREFUSED' }), 'rid-12345678');
  assert.equal(db.status, 503);
  assert.equal(db.body.code, 'db_unavailable');
  assert.ok(db.body.retry_after_s >= 1);
  assert.equal(isDbUnavailable(Object.assign(new Error('x'), { code: '23505' })), false);
  assert.equal(isDbUnavailable(Object.assign(new Error('x'), { code: '57P01' })), true);
});

test('every code the catalogue names exists, and every default maps into the closed set', () => {
  for (const s of [400, 401, 403, 404, 405, 409, 413, 422, 429, 500, 502, 503, 504]) assert.ok(ERROR_CODES.includes(defaultCodeForStatus(s)), `status ${s}`);
  assert.equal(ERROR_CODES.length, 39);
});

test('body limits: 1 MB everywhere, 50 MB only for POST worker-api jobs complete', () => {
  assert.equal(bodyLimits.bodyLimitFor('POST', '/api/auth/login'), '1mb');
  assert.equal(bodyLimits.bodyLimitFor('POST', '/api/worker-api/jobs/12/complete'), '50mb');
  assert.equal(bodyLimits.bodyLimitFor('POST', '/api/worker-api/jobs/12/complete/'), '50mb');
  assert.equal(bodyLimits.bodyLimitFor('GET', '/api/worker-api/jobs/12/complete'), '1mb');
  assert.equal(bodyLimits.bodyLimitFor('POST', '/api/worker-api/jobs/12/running'), '1mb');
  assert.equal(bodyLimits.bodyLimitFor('POST', '/api/worker-api/jobs/1/2/complete'), '1mb');
  assert.equal(bodyLimits.bodyLimitFor('POST', '/api/vehicles/complete'), '1mb');
});

test('app configuration helpers', () => {
  assert.equal(cfg.parseTrustProxy(''), undefined);
  assert.equal(cfg.parseTrustProxy('2'), 2);
  assert.equal(cfg.parseTrustProxy('true'), true);
  assert.equal(cfg.parseTrustProxy('loopback, 10.0.0.0/8'), 'loopback, 10.0.0.0/8');
  assert.deepEqual(cfg.parseOrigins('http://localhost:3101, http://localhost:3102/'), ['http://localhost:3101', 'http://localhost:3102']);
  assert.throws(() => cfg.parseOrigins('*'), /never "\*"/);
  assert.throws(() => cfg.parseOrigins('http://a.test,null'), /never "\*"/);
  const errs = [{ property: 'email', constraints: { isEmail: 'A valid email is required.' } }, { property: 'o', children: [{ property: 'minLength', constraints: { minLength: 'too short' } }] }];
  assert.deepEqual(cfg.validationDetails(errs), [
    { field: 'email', issue: 'is_email', message: 'A valid email is required.' },
    { field: 'o.minLength', issue: 'min_length', message: 'too short' },
  ]);
});

test('rate limit: only /api/m is limited', () => {
  assert.equal(rate.isGatewayPath('/api/m/lab/vinprice?vin=x'), true);
  assert.equal(rate.isGatewayPath('/api/m'), true);
  assert.equal(rate.isGatewayPath('/api/models'), false);
  assert.equal(rate.isGatewayPath('/api/mine/m/x'), false);
  assert.equal(rate.isGatewayPath('/api/auth/login'), false);
  assert.equal(rate.M_RATE_LIMIT, 120);
});

test('rate limit (re-probe f): light catalog/precomputed GETs use the read budget; per-car, audited, ops and writes keep 120', () => {
  assert.ok(rate.M_READ_RATE_LIMIT >= 600);
  const light = rate.isLightGatewayRead;
  assert.equal(light('GET', '/api/m/models/vinprice?x=1'), true, 'a model card');
  assert.equal(light('GET', '/api/m/models'), true);
  assert.equal(light('GET', '/api/m/glossary'), true);
  assert.equal(light('GET', '/api/m/lab/vinprice/meta'), true);
  assert.equal(light('GET', '/api/m/lab/forward'), true, 'precomputed forecast');
  assert.equal(light('HEAD', '/api/m/models'), true);
  assert.equal(light('GET', '/api/m/lab/vinprice/estimate'), false, 'heavy, per car');
  assert.equal(light('GET', '/api/m/ops/monitor'), false, 'ops class');
  assert.equal(light('POST', '/api/m/models'), false, 'not a read');
  assert.equal(light('GET', '/api/m/ping'), false, 'unknown to the table: the contract budget');
  assert.equal(light('GET', '/api/reports'), false, 'not the gateway');
  const names = rate.THROTTLER_OPTIONS.throttlers.map((t) => `${t.name}:${t.limit}`);
  assert.deepEqual(names, ['m:120', `mread:${rate.M_READ_RATE_LIMIT}`]);
  const ctx = (method, originalUrl) => ({ switchToHttp: () => ({ getRequest: () => ({ method, originalUrl }) }) });
  const [m, mread] = rate.THROTTLER_OPTIONS.throttlers;
  assert.equal(m.skipIf(ctx('GET', '/api/m/models')), true, 'a light read does not use the 120 budget');
  assert.equal(mread.skipIf(ctx('GET', '/api/m/models')), false);
  assert.equal(m.skipIf(ctx('GET', '/api/m/lab/vinprice/estimate')), false);
  assert.equal(mread.skipIf(ctx('GET', '/api/m/lab/vinprice/estimate')), true);
  assert.equal(m.skipIf(ctx('GET', '/api/reports')), true);
  assert.equal(mread.skipIf(ctx('GET', '/api/reports')), true);
});

test('unknown /api route (re-probe c): 401 unless the caller has a session JWT that verifies', () => {
  const { anonymousUnknownApiRoute, sessionJwtVerifier } = dist('common/exception.filter');
  const nf = new NotFoundException('Cannot GET /api/nonexistent');
  const req = (o = {}) => ({ originalUrl: '/api/nonexistent?x=1', headers: {}, cookies: {}, ...o });
  const good = (t) => t === 'good';
  assert.equal(anonymousUnknownApiRoute(nf, req(), 'vc_session', good), true);
  // presence is not enough: a credential that does not verify is no credential
  assert.equal(anonymousUnknownApiRoute(nf, req({ headers: { authorization: 'Bearer x' } }), 'vc_session', good), true);
  assert.equal(anonymousUnknownApiRoute(nf, req({ headers: { authorization: 'Basic abc' } }), 'vc_session', good), true);
  assert.equal(anonymousUnknownApiRoute(nf, req({ headers: { 'x-service-token': 'x' } }), 'vc_session', good), true);
  assert.equal(anonymousUnknownApiRoute(nf, req({ headers: { 'x-worker-token': 'x' } }), 'vc_session', good), true);
  assert.equal(anonymousUnknownApiRoute(nf, req({ cookies: { vc_session: 'x' } }), 'vc_session', good), true);
  assert.equal(anonymousUnknownApiRoute(nf, req({ cookies: { vc_session: 'good' } }), 'vc_session'), true, 'no verifier: nothing verifies');
  assert.equal(anonymousUnknownApiRoute(nf, req({ cookies: { vc_session: 'good' } }), 'vc_session', () => { throw new Error('x'); }), true);
  // a session that verifies keeps the 404
  assert.equal(anonymousUnknownApiRoute(nf, req({ headers: { authorization: 'Bearer good' } }), 'vc_session', good), false);
  assert.equal(anonymousUnknownApiRoute(nf, req({ cookies: { vc_session: 'good' } }), 'vc_session', good), false);
  assert.equal(anonymousUnknownApiRoute(nf, req({ headers: { authorization: 'Bearer x' }, cookies: { vc_session: 'good' } }), 'vc_session', good), true, 'Bearer wins, as in JwtStrategy');
  assert.equal(anonymousUnknownApiRoute(nf, req({ originalUrl: '/no-api' }), 'vc_session', good), false, 'only /api');
  assert.equal(anonymousUnknownApiRoute(new NotFoundException('Report not found'), req(), 'vc_session', good), false, 'a handler 404 is kept');
  assert.equal(anonymousUnknownApiRoute(new ForbiddenException('Cannot GET /api/x'), req(), 'vc_session', good), false);

  // the real verifier: secret, HS256 only, expiry, issuer
  const jwt = require('jsonwebtoken');
  const secret = 'unit-verifier-secret-' + 'z'.repeat(40);
  const cfg = (o) => ({ get: (k) => o[k] });
  const v = sessionJwtVerifier(cfg({ JWT_SECRET: secret, VIN_STAGE: '', VIN_DEMO: '', JWT_ISSUER: '' }));
  assert.equal(v(jwt.sign({ sub: 1 }, secret, { algorithm: 'HS256', expiresIn: 60 })), true);
  assert.equal(v(jwt.sign({ sub: 1 }, secret + 'x', { algorithm: 'HS256', expiresIn: 60 })), false, 'wrong secret');
  assert.equal(v(jwt.sign({ sub: 1 }, secret, { algorithm: 'HS512', expiresIn: 60 })), false, 'wrong algorithm');
  assert.equal(v(jwt.sign({ sub: 1, exp: Math.floor(Date.now() / 1000) - 10 }, secret, { algorithm: 'HS256' })), false, 'expired');
  assert.equal(v(jwt.sign({ sub: 1, iss: 'vin-central-demo' }, secret, { algorithm: 'HS256', expiresIn: 60 })), false, 'no own issuer: a token naming one is refused');
  assert.equal(v('x'), false);
  const vs = sessionJwtVerifier(cfg({ JWT_SECRET: secret, VIN_STAGE: '1', VIN_DEMO: '', JWT_ISSUER: '' }));
  assert.equal(vs(jwt.sign({ sub: 1, iss: 'vin-central-stage' }, secret, { algorithm: 'HS256', expiresIn: 60 })), true);
  assert.equal(vs(jwt.sign({ sub: 1 }, secret, { algorithm: 'HS256', expiresIn: 60 })), false, 'stage: a token without the stage issuer is refused');
  assert.equal(sessionJwtVerifier(cfg({ JWT_SECRET: '' }))('anything'), false, 'no secret: nothing verifies');
});

test('gateway Cache-Control (re-probe b): a Python policy is kept but never public', () => {
  const { privateCacheControl } = dist('gateway/gateway.service');
  assert.equal(privateCacheControl('public, max-age=60'), 'private, max-age=60');
  assert.equal(privateCacheControl('max-age=60, s-maxage=600'), 'private, max-age=60');
  assert.equal(privateCacheControl('no-store'), 'no-store');
  assert.equal(privateCacheControl('private, no-cache'), 'private, no-cache');
  assert.equal(privateCacheControl(['no-cache', 'public']), 'private, no-cache');
});

test('web static: Cache-Control as nginx.conf, refuses a bad SERVE_WEB_DIR, adds nothing when unset', () => {
  const sent = {};
  const res = { setHeader: (k, v) => { sent[k] = v; } };
  web.setWebHeaders(res, '/x/dist/index.html');
  assert.equal(sent['Cache-Control'], 'no-store, no-cache, must-revalidate');
  const sent2 = {};
  web.setWebHeaders({ setHeader: (k, v) => { sent2[k] = v; } }, '/x/dist/config.js');
  assert.equal(sent2['Cache-Control'], 'no-store, no-cache, must-revalidate');
  const sent3 = {};
  web.setWebHeaders({ setHeader: (k, v) => { sent3[k] = v; } }, '/x/dist/assets/index-abc123.js');
  assert.deepEqual(sent3, {}, 'hashed assets get no Cache-Control from us (nginx sends none either)');
  assert.deepEqual(web.webStaticImports({}), []);
  assert.deepEqual(web.webStaticImports({ SERVE_WEB_DIR: '  ' }), []);
  assert.throws(() => web.webStaticImports({ SERVE_WEB_DIR: '/no/such/dir' }), /Refusing to start/);
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'p22-web-'));
  try {
    assert.throws(() => web.webStaticImports({ SERVE_WEB_DIR: d }), /index\.html/);
    fs.writeFileSync(path.join(d, 'index.html'), '<html></html>');
    assert.equal(web.webStaticImports({ SERVE_WEB_DIR: d }).length, 1);
  } finally {
    fs.rmSync(d, { recursive: true, force: true });
  }
  assert.ok(web.SPA_FALLBACK_EXCLUDE.includes('/api/(.*)'));
});

test('login throttle: the 6th failure is refused; a success is not counted; windows slide; pair beats nothing else', () => {
  const t = new LoginThrottleService();
  try {
    const now = 1_000_000;
    for (let i = 0; i < 4; i++) { t.assertAllowed('1.1.1.1', 'a@x.test', now + i); t.recordFailure('1.1.1.1', 'a@x.test', now + i); }
    t.assertAllowed('1.1.1.1', 'a@x.test', now + 5);       // 4 failures: still allowed
    t.recordFailure('1.1.1.1', 'a@x.test', now + 6);        // the 5th failure locks the pair
    assert.throws(() => t.assertAllowed('1.1.1.1', 'a@x.test', now + 7), (e) => {
      const b = e.getResponse();
      assert.equal(e.getStatus(), 429);
      assert.equal(b.code, 'login_throttled');
      assert.ok(b.retry_after_s >= 299 && b.retry_after_s <= 300);
      return true;
    });
    // the same email from another address, and another email from the same address, are NOT locked by the pair rule
    t.assertAllowed('2.2.2.2', 'a@x.test', now + 8);
    t.assertAllowed('1.1.1.1', 'b@x.test', now + 8);
    // the email is case-insensitive
    assert.throws(() => t.assertAllowed('1.1.1.1', ' A@X.test ', now + 9), /Too many attempts/);
    // lock expires
    t.assertAllowed('1.1.1.1', 'a@x.test', now + 6 + 300_001);
    // failures outside the window do not add up
    const t2 = new LoginThrottleService();
    for (let i = 0; i < 10; i++) { t2.recordFailure('3.3.3.3', 'c@x.test', now + i * 20_000); t2.assertAllowed('3.3.3.3', 'c@x.test', now + i * 20_000 + 1); }
    t2.onModuleDestroy();
  } finally {
    t.onModuleDestroy();
  }
});

test('login throttle: one address spraying many emails is stopped by the ip counter; one email from many addresses is slowed by the email counter', () => {
  const t = new LoginThrottleService();
  try {
    const now = 5_000_000;
    for (let i = 0; i < LOGIN_RULES.ip.limit; i++) t.recordFailure('9.9.9.9', `u${i}@x.test`, now + i);
    assert.throws(() => t.assertAllowed('9.9.9.9', 'fresh@x.test', now + 100), /Too many attempts/);
    t.assertAllowed('8.8.8.8', 'fresh@x.test', now + 100);
    // One email failing from many addresses is SLOWED, never locked (a lock anyone can trigger is a denial of service)
    for (let i = 0; i < LOGIN_RULES.email.limit; i++) t.recordFailure(`7.7.7.${i}`, 'victim@x.test', now + i);
    const delay = t.assertAllowed('6.6.6.6', 'victim@x.test', now + 100);
    assert.ok(delay > 0 && delay <= LoginThrottleService.SLOW_MAX_MS, `delay ${delay}`);
    for (let i = 0; i < 50; i++) t.recordFailure(`7.7.8.${i}`, 'victim@x.test', now + 200 + i);
    assert.equal(t.assertAllowed('6.6.6.6', 'victim@x.test', now + 300), LoginThrottleService.SLOW_MAX_MS, 'the slow-down is capped');
    // the owner's usual address is not slowed at all
    t.recordSuccess('5.5.5.5', 'victim@x.test', now - 1000);
    assert.equal(t.assertAllowed('5.5.5.5', 'victim@x.test', now + 300), 0);
    // and an address that is locked for spraying still lets a known user of that address in (shared proxy address)
    t.recordSuccess('4.4.4.4', 'known@x.test', now - 1000);
    for (let i = 0; i < LOGIN_RULES.ip.limit; i++) t.recordFailure('4.4.4.4', `s${i}@x.test`, now + i);
    assert.throws(() => t.assertAllowed('4.4.4.4', 'stranger@x.test', now + 100), /Too many attempts/);
    assert.equal(t.assertAllowed('4.4.4.4', 'known@x.test', now + 100), 0);
  } finally {
    t.onModuleDestroy();
  }
});

test('login throttle memory stays bounded', () => {
  const t = new LoginThrottleService();
  try {
    for (let i = 0; i < 60_000; i++) t.recordFailure('5.5.5.5', `spray${i}@x.test`, 1_000 + i);
    assert.ok(t.size() <= 25_000, `size ${t.size()}`);
  } finally {
    t.onModuleDestroy();
  }
});

test('service tokens: hashing, legacy comparison, class table and CLI validation', () => {
  assert.equal(svc.sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(svc.workerTokenMatches('s3cret', 's3cret'), true);
  assert.equal(svc.workerTokenMatches('s3cret', 's3cre'), false);
  assert.equal(svc.workerTokenMatches('', ''), false, 'an unset legacy token never matches');
  assert.equal(svc.workerTokenMatches('s3cret', undefined), false);
  assert.equal(svc.workerTokenMatches('s3cret', ['s3cret']), false);
  // re-exported from the controller for old imports
  assert.equal(dist('workers/worker-jobs.controller').workerTokenMatches, svc.workerTokenMatches);
  assert.equal(cli.validateToken(undefined), 'is not set');
  assert.match(cli.validateToken('short'), /shorter than 32/);
  assert.match(cli.validateToken('x'.repeat(31) + ' '), /spaces|shorter/);
  assert.equal(cli.validateToken('a'.repeat(64)), null);
  assert.equal(cli.validateScopes(['worker:claim', 'internal:spend']), null);
  assert.match(cli.validateScopes(['worker.claim']), /unknown scope/);
  for (const [name, d] of Object.entries(cli.CLASS_DEFAULTS)) {
    assert.equal(cli.validateScopes(d.scopes), null, name);
    assert.match(d.env, /^SERVICE_TOKEN_/);
  }
  assert.deepEqual(Object.keys(cli.CLASS_DEFAULTS).sort(), ['models-api', 'worker-batch', 'worker-gpu', 'worker-scrape']);
  assert.ok(cli.CLASS_DEFAULTS['worker-scrape'].capabilities.includes('office-vpn'));
});

// ---------------------------------------------------------------------------------------------------------------- review fixes
test('session config: a production deployment must decide COOKIE_SECURE (stage and development are exempt)', () => {
  // VIN_STAGE: '' on purpose: the host's CI exports VIN_STAGE=1 for everything it runs, and an empty string from the config wins over the process environment
  assert.throws(() => session.readSessionConfig(conf({ NODE_ENV: 'production', VIN_STAGE: '' })), /COOKIE_SECURE is not set in a production environment/);
  assert.deepEqual(session.readSessionConfig(conf({ NODE_ENV: 'production', VIN_STAGE: '', COOKIE_SECURE: 'true' })), { cookieName: 'vc_session', secure: true });
  assert.deepEqual(session.readSessionConfig(conf({ NODE_ENV: 'production', VIN_STAGE: '', COOKIE_SECURE: 'false' })), { cookieName: 'vc_session', secure: false }, 'an explicit false (plain http on purpose) is allowed');
  assert.deepEqual(session.readSessionConfig(conf({ NODE_ENV: 'production', VIN_STAGE: '1' })), { cookieName: 'vc_session', secure: false }, 'stage is exempt');
  assert.deepEqual(session.readSessionConfig(conf({ NODE_ENV: 'development' })), { cookieName: 'vc_session', secure: false });
});

test('login throttle: an address that signed in as an e-mail is not locked out of it by strangers (the e-mail counter), a new address still is', () => {
  const t = new LoginThrottleService();
  try {
    const now = 9_000_000;
    t.recordSuccess('10.0.0.1', 'owner@x.test', now);
    for (let i = 0; i < LOGIN_RULES.email.limit; i++) t.recordFailure(`7.7.7.${i}`, 'owner@x.test', now + i);   // strangers hammer the account
    // The e-mail counter SLOWS a stranger (no lock anyone could trigger)
    assert.ok(t.assertAllowed('6.6.6.6', 'owner@x.test', now + 100) > 0, 'a stranger is slowed by the e-mail counter');
    t.assertAllowed('10.0.0.1', 'owner@x.test', now + 100);                                                       // the owner's usual address is not
    t.assertAllowed('10.0.0.1', ' OWNER@x.test ', now + 100);
    // but the address's OWN failures still count: a trusted address guessing is stopped by the pair rule
    for (let i = 0; i < LOGIN_RULES.pair.limit; i++) t.recordFailure('10.0.0.1', 'owner@x.test', now + 200 + i);
    assert.throws(() => t.assertAllowed('10.0.0.1', 'owner@x.test', now + 300), /Too many attempts/);
    // trust expires and is pruned
    assert.equal(t.trusted.size, 1);
    t.prune(now + LoginThrottleService.TRUST_MS + 1);
    assert.equal(t.trusted.size, 0);
  } finally {
    t.onModuleDestroy();
  }
});

test('JWT: password fingerprint changes with the password; the issuer is validated and optional', () => {
  const j = dist('auth/jwt.strategy');
  assert.equal(j.passwordFingerprint('hash-a'), j.passwordFingerprint('hash-a'));
  assert.notEqual(j.passwordFingerprint('hash-a'), j.passwordFingerprint('hash-b'));
  assert.match(j.passwordFingerprint('hash-a'), /^[0-9a-f]{16}$/);
  assert.ok(!j.passwordFingerprint('hash-a').includes('hash'), 'nothing of the hash is in the fingerprint');
  assert.equal(j.jwtIssuer(conf({})), undefined);
  assert.equal(j.jwtIssuer(conf({ JWT_ISSUER: ' vin-central-stage ' })), 'vin-central-stage');
  assert.throws(() => j.jwtIssuer(conf({ JWT_ISSUER: 'bad issuer;' })), /JWT_ISSUER may hold/);
});

test('JWT strategy: a token issued before the password changed is refused; one without the claim (older build) is accepted', async () => {
  const j = dist('auth/jwt.strategy');
  const row = { id: 7, email: 'u@x.test', role: 'expert', name: 'U', isActive: true, passwordHash: 'hash-1' };
  const repo = { findOne: async () => row };
  const strat = new j.JwtStrategy(conf({ JWT_SECRET: 's'.repeat(40) }), repo);
  const pv1 = j.passwordFingerprint('hash-1');
  const ok = await strat.validate({ sub: 7, email: 'u@x.test', role: 'expert', name: 'U', pv: pv1 });
  assert.equal(ok.id, 7);
  const old = await strat.validate({ sub: 7, email: 'u@x.test', role: 'expert', name: 'U' });
  assert.equal(old.id, 7, 'a token of an older build has no pv and still works until it expires');
  row.passwordHash = 'hash-2';                      // the password was changed
  strat.invalidate(7);                              // the replica that made the change forgets the cached row at once
  await assert.rejects(() => strat.validate({ sub: 7, email: 'u@x.test', role: 'expert', name: 'U', pv: pv1 }), (e) => e.getStatus() === 401 && e.getResponse().code === 'session_expired');
  const fresh = await strat.validate({ sub: 7, email: 'u@x.test', role: 'expert', name: 'U', pv: j.passwordFingerprint('hash-2') });
  assert.equal(fresh.id, 7);
  // another replica sees it within the cache window too (the cached entry holds the NEW fingerprint after its next read)
  assert.equal(JSON.stringify(fresh).includes('hash'), false, 'the hash never leaves the strategy');
});

test('users: only a superadmin makes, changes or takes over a superadmin', async () => {
  const { UsersService } = dist('auth/users.service');
  const rows = [
    { id: 1, email: 's@x.test', role: 'superadmin', isActive: true, passwordHash: 'h', name: 'S' },
    { id: 2, email: 'a@x.test', role: 'admin', isActive: true, passwordHash: 'h', name: 'A' },
    { id: 3, email: 'e@x.test', role: 'expert', isActive: true, passwordHash: 'h', name: 'E' },
  ];
  const repo = {
    findOne: async ({ where }) => rows.find((r) => (where.id !== undefined ? r.id === where.id : r.email === where.email)) || null,
    count: async () => rows.length,
    create: (o) => ({ id: 99, ...o }),
    save: async (o) => o,
  };
  const users = new UsersService(repo, conf({}), { invalidate() {} });
  const forbidden = (e) => e.getStatus() === 403 && e.getResponse().code === 'forbidden_role';
  await assert.rejects(() => users.create({ email: 'n@x.test', password: 'long-enough-pw', role: 'superadmin' }, 'admin'), forbidden);
  await assert.rejects(() => users.update(3, { role: 'superadmin' }, 2, 'admin'), forbidden);
  await assert.rejects(() => users.update(1, { password: 'another-long-pw' }, 2, 'admin'), forbidden);
  await assert.rejects(() => users.update(1, { name: 'x' }, 2, 'admin'), forbidden);
  await assert.rejects(() => users.update(1, { isActive: false }, 2, 'admin'), forbidden);
  await assert.rejects(() => users.update(1, { role: 'expert' }, 2, 'admin'), forbidden);
  await assert.rejects(() => users.create({ email: 'n@x.test', password: 'long-enough-pw', role: 'superadmin' }, 'expert'), forbidden);
  // what an admin may still do
  assert.equal((await users.create({ email: 'n2@x.test', password: 'long-enough-pw', role: 'admin' }, 'admin')).role, 'admin');
  assert.equal((await users.update(3, { role: 'admin' }, 2, 'admin')).role, 'admin');
  // An admin cannot demote, disable or reset another admin (user 3 is an admin now); a rename is fine
  await assert.rejects(() => users.update(3, { role: 'expert' }, 2, 'admin'), forbidden);
  await assert.rejects(() => users.update(3, { isActive: false }, 2, 'admin'), forbidden);
  await assert.rejects(() => users.update(3, { password: 'another-long-pw' }, 2, 'admin'), forbidden);
  assert.equal((await users.update(3, { name: 'E2' }, 2, 'admin')).name, 'E2');
  // the superadmin and the boot-time seed keep every power
  assert.equal((await users.create({ email: 'n3@x.test', password: 'long-enough-pw', role: 'superadmin' }, 'superadmin')).role, 'superadmin');
  assert.equal((await users.create({ email: 'n4@x.test', password: 'long-enough-pw', role: 'superadmin' }, 'system')).role, 'superadmin');
  assert.equal((await users.update(1, { name: 'S2' }, 1, 'superadmin')).name, 'S2');
});

test('body limits: the 50 MB parser is for an authenticated worker only', async () => {
  const bl = dist('common/body-limits');
  const mk = (verdict) => bl.bodyParserMiddleware(verdict === undefined ? undefined : async () => verdict);
  const reqFor = (len) => {
    const { Readable } = require('stream');
    const body = Buffer.from(JSON.stringify({ pad: 'x'.repeat(len) }));
    const r = Readable.from([body]);
    r.method = 'POST'; r.url = '/api/worker-api/jobs/1/complete'; r.originalUrl = r.url;
    r.headers = { 'content-type': 'application/json', 'content-length': String(body.length) };
    return r;
  };
  const run = (mw, len) => new Promise((resolve) => {
    const res = { headersSent: false, statusCode: 0, setHeader() {}, status(c) { this.statusCode = c; return this; }, json(b) { resolve({ status: this.statusCode, body: b }); }, end() { resolve({ status: this.statusCode }); }, getHeader() { return undefined; } };
    mw(reqFor(len), res, (err) => resolve(err ? { status: err.status || 500, err: String(err.type || err.message) } : { status: 'next' }));
  });
  const big = 2 * 1024 * 1024;
  assert.equal((await run(mk(true), big)).status, 'next', 'an authenticated worker may send 2 MB');
  const anon = await run(mk(false), big);
  assert.notEqual(anon.status, 'next', 'an unauthenticated caller is held to 1 MB');
  assert.equal((await run(mk(undefined), big)).status !== 'next', true, 'with no token service nobody is trusted with the large body');
  assert.equal((await run(mk(false), 1000)).status, 'next', 'a small body is parsed for everyone');
});

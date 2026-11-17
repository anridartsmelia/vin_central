'use strict';
// Shared wiring tests: tiny upstream servers, an in-process Nest app built from the REAL gateway, guards, filter, throttler,
// body parsers and auth controller (the same configureApp as main.ts) with a fake user table, and a few request helpers.
require('reflect-metadata');
const path = require('path');
const http = require('http');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { Module, Global } = require('@nestjs/common');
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
const { User } = dist('entities/user.entity');
const { PlatformExceptionFilter } = dist('common/exception.filter');
const { GatewayRateLimitGuard, THROTTLER_OPTIONS } = dist('common/rate-limit');
const { configureApp } = dist('common/configure-app');
const { GatewayModule } = dist('gateway/gateway.module');

const SECRET = 'p21-test-secret-' + 'x'.repeat(40);
const COOKIE = 'vc_session_stage';
const ORIGIN = 'http://localhost:3101';
const PASSWORD = 'correct horse battery staple 42';
const HASH = bcrypt.hashSync(PASSWORD, 4);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------------------------------------------------------ keys
function newKey() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return { b64: Buffer.from(privateKey.export({ type: 'pkcs8', format: 'pem' })).toString('base64'), publicKey };
}

/** Verifies an assertion the way identity-assertion.md section 2.2 says (the parts a Node test can check). Throws on any failure. */
function verifyAssertion(token, publicKey, { rid, nowS = Math.floor(Date.now() / 1000) } = {}) {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('not a compact JWS');
  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
  const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
  if (JSON.stringify(Object.keys(header).sort()) !== JSON.stringify(['alg', 'kid', 'typ'])) throw new Error('header members');
  if (header.alg !== 'ES256' || header.typ !== 'JWT') throw new Error('alg/typ');
  const sig = Buffer.from(parts[2], 'base64url');
  if (sig.length !== 64) throw new Error('signature is not raw R||S');
  if (!crypto.verify('sha256', Buffer.from(`${parts[0]}.${parts[1]}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, sig)) throw new Error('bad signature');
  if (claims.iss !== 'vin-nest' || claims.aud !== 'vin-models') throw new Error('iss/aud');
  if (claims.exp - claims.iat !== 60) throw new Error('lifetime');
  if (claims.iat > nowS + 5 || claims.exp < nowS - 5) throw new Error('time');
  if (claims.kid !== header.kid) throw new Error('kid mirror');
  if (rid !== undefined && claims.rid !== rid) throw new Error('rid mismatch');
  return { header, claims };
}

// ------------------------------------------------------------------------------------------------------------------ upstream
/**
 * A tiny HTTP server that records every request (method, url, headers, body) in `seen` and answers with `fn(req, res, rec)`;
 * the default answers JSON describing what it saw. `stats()` reports how many requests were open at once (current and peak).
 */
function startUpstream(fn) {
  return new Promise((resolve) => {
    const seen = [];
    let cur = 0;
    let peak = 0;
    const closed = [];
    const server = http.createServer((req, res) => {
      cur++;
      peak = Math.max(peak, cur);
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const rec = { method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks), at: Date.now() };
        seen.push(rec);
        let finished = false;
        res.on('finish', () => { finished = true; });
        res.on('close', () => { cur--; closed.push({ url: req.url, finished }); });
        Promise.resolve((fn || echo)(req, res, rec)).catch((e) => { try { res.statusCode = 500; res.end(String(e && e.message)); } catch { /* gone */ } });
      });
    });
    server.keepAliveTimeout = 5000;
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({
        port,
        url: `http://127.0.0.1:${port}`,
        seen,
        closed,
        stats: () => ({ cur, peak }),
        /** requests that are not readiness probes */
        calls: () => seen.filter((r) => r.url !== '/readyz'),
        close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }),
      });
    });
  });
}

/** The default answer: 200 JSON with what the upstream saw. /readyz is ready. `delay_ms` in the query delays the answer. */
async function echo(req, res, rec) {
  if (req.url === '/readyz') {
    res.setHeader('content-type', 'application/json');
    return res.end(JSON.stringify({ status: 'ready', state: 'ready', reason: null, store_generation: 1, last_assertion_skew_s: 0.01 }));
  }
  const q = new URL(req.url, 'http://x').searchParams;
  if (q.get('delay_ms')) await sleep(Number(q.get('delay_ms')));
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ method: rec.method, url: rec.url, headers: rec.headers, body: rec.body.toString('utf8') }));
}

/** A port nothing listens on. */
async function closedPort() {
  const s = await startUpstream();
  const port = s.port;
  await s.close();
  return port;
}

// ------------------------------------------------------------------------------------------------------------------ the app
function writeRoutes(dir, json) {
  const f = path.join(dir, 'routes.json');
  fs.writeFileSync(f, JSON.stringify(json));
  return f;
}

/**
 * One in-process API: the real gateway and guards in front of whatever `routes` says. Returns helpers bound to it.
 *   routes  the route table (object)
 *   env     extra config keys (GATEWAY_*, ASSERTION_*)
 *   audit   an object with record(event), or none
 */
async function bootApp({ routes, env = {}, audit, withKey = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p21-app-'));
  const routesFile = writeRoutes(dir, routes);
  const key = newKey();
  const USERS = [];
  let nextId = 1;
  const fakeUsersService = {
    findByEmailWithHash: async (email) => USERS.find((u) => u.email.toLowerCase() === String(email).toLowerCase()) || null,
    touchLogin: async () => undefined,
  };
  const fakeUsersRepo = { findOne: async ({ where }) => USERS.find((u) => u.id === where.id) || null };

  const config = {
    JWT_SECRET: SECRET, COOKIE_NAME: COOKIE, FRONTEND_ORIGIN: ORIGIN, JWT_EXPIRES_IN: '12h', GATEWAY_ROUTES_FILE: routesFile,
    ...(withKey ? { ASSERTION_PRIVATE_KEY: key.b64, ASSERTION_KID: 'vin-nest-test' } : {}),
    ...env,
  };
  class AuditStub {}
  Global()(AuditStub);
  Module({ providers: audit ? [{ provide: 'GATEWAY_AUDIT_SINK', useValue: audit }] : [], exports: audit ? ['GATEWAY_AUDIT_SINK'] : [] })(AuditStub);
  class TestModule {}
  Module({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => config] }),
      PassportModule,
      JwtModule.register({ secret: SECRET, signOptions: { algorithm: 'HS256', expiresIn: '12h' } }),
      ThrottlerModule.forRoot(THROTTLER_OPTIONS),
      AuditStub,
      GatewayModule,
    ],
    controllers: [AuthController],
    providers: [
      AuthService,
      JwtStrategy,
      LoginThrottleService,
      { provide: UsersService, useValue: fakeUsersService },
      { provide: getRepositoryToken(User), useValue: fakeUsersRepo },
      { provide: APP_FILTER, useClass: PlatformExceptionFilter },
      { provide: APP_GUARD, useClass: CsrfGuard },
      { provide: APP_GUARD, useClass: JwtAuthGuard },
      { provide: APP_GUARD, useClass: RolesGuard },
      { provide: APP_GUARD, useClass: GatewayRateLimitGuard },
    ],
  })(TestModule);

  let app;
  try {
    // abortOnError:false: a boot refusal (a missing key, a bad table) must reject here, not process.exit(1) the test runner
    app = await NestFactory.create(TestModule, { bodyParser: false, logger: false, abortOnError: false });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true });
    if (app) await app.close().catch(() => undefined);
    throw e;
  }
  const port = app.getHttpServer().address().port;
  const base = `http://127.0.0.1:${port}`;

  async function call(method, url, { headers = {}, body, raw } = {}) {
    const init = { method, headers: { ...headers } };
    if (raw !== undefined) { init.body = raw; init.headers['content-type'] ??= 'application/json'; }
    else if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] ??= 'application/json'; }
    const r = await fetch(base + url, init);
    const buf = Buffer.from(await r.arrayBuffer());
    let json = null;
    try { json = JSON.parse(buf.toString('utf8')); } catch { /* not json */ }
    return { status: r.status, headers: r.headers, json, text: buf.toString('utf8'), buf };
  }
  /** a user of a role, with a Bearer token */
  async function user(role, label = '') {
    const id = nextId++;
    const email = `${role}${label}${id}@p21.test`;
    USERS.push({ id, email, name: `${role} ${id}`, role, isActive: true, passwordHash: HASH });
    const r = await call('POST', '/api/auth/login', { body: { email, password: PASSWORD } });
    if (r.status !== 200) throw new Error(`login of ${email} failed: ${r.status} ${r.text}`);
    const cookie = /vc_session_stage=([^;]+)/.exec(r.headers.get('set-cookie') || '')[1];
    return { id, email, role, token: r.json.accessToken, cookie, bearer: { authorization: `Bearer ${r.json.accessToken}` }, jar: { cookie: `${COOKIE}=${cookie}` }, row: USERS[USERS.length - 1] };
  }
  /** a raw request, so a path can be sent exactly as written (no client normalisation) */
  function raw(method, pathname, headers = {}, body, { abortAfterMs } = {}) {
    return new Promise((resolve) => {
      const u = new URL(base);
      let done = false;
      const fin = (v) => { if (!done) { done = true; resolve(v); } };
      const req = http.request({ method, host: u.hostname, port: u.port, path: pathname, headers, agent: false }, (res) => {
        const chunks = [];
        const t0 = Date.now();
        let firstByteMs = null;
        res.on('data', (c) => { if (firstByteMs === null) firstByteMs = Date.now() - t0; chunks.push(c); });
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          const text = buf.toString('utf8');
          let json = null;
          try { json = JSON.parse(text); } catch { /* not json */ }
          fin({ status: res.statusCode, headers: res.headers, json, text, buf, firstByteMs });
        });
        res.on('error', (e) => fin({ status: 0, truncated: true, partial: Buffer.concat(chunks).length, error: e.code }));
        res.on('close', () => fin({ status: res.statusCode, truncated: !res.complete, partial: Buffer.concat(chunks).length, error: 'closed' }));
      });
      req.on('error', (e) => fin({ status: 0, error: e.code || String(e) }));
      if (abortAfterMs) setTimeout(() => { req.destroy(); fin({ status: 0, aborted: true }); }, abortAfterMs);
      req.end(body);
    });
  }
  return {
    app, base, port, dir, routesFile, key, call, raw, user, config,
    gateway: app.get(dist('gateway/gateway.service').GatewayService),
    async setRoutes(json) { writeRoutes(dir, json); },
    async close() { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

/** a route table: every route to the one upstream (kind decides translation) */
function allTo(url, kind = 'platform', extra = {}) {
  return { version: 1, upstreams: { up: { kind, url, ...extra } }, rules: [{ match: '/m/*', to: 'up' }] };
}

module.exports = { dist, sleep, newKey, verifyAssertion, startUpstream, echo, closedPort, bootApp, allTo, writeRoutes, PASSWORD, COOKIE, ORIGIN };

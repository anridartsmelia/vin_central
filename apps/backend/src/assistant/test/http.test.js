'use strict';
// The assistant's HTTP surface behind the REAL global guards (CSRF, JWT, roles, rate limit, paid-off), filter and
// configureApp(), with the in-memory store, the FAKE engine (no network) and a stub platform. Covers: status per role, the
// admin-only usage route, the event stream of POST /chat, CSRF with the cookie, 503 ai_not_configured, one question per user,
// conversation ownership, validation, and that the stream is never cached and carries no engine names for an expert.
//   node --test src/assistant/test/http.test.js      (needs `nest build` first)
require('reflect-metadata');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const jsonwebtoken = require('jsonwebtoken');
const { Module } = require('@nestjs/common');
const { NestFactory, APP_GUARD, APP_FILTER } = require('@nestjs/core');
const { ConfigModule } = require('@nestjs/config');
const { JwtModule } = require('@nestjs/jwt');
const { PassportModule } = require('@nestjs/passport');
const { ThrottlerModule } = require('@nestjs/throttler');
const { getRepositoryToken } = require('@nestjs/typeorm');

const dist = (p) => require(path.join(__dirname, '..', '..', '..', 'dist', p));
const { JwtStrategy } = dist('auth/jwt.strategy');
const { JwtAuthGuard, RolesGuard } = dist('auth/guards');
const { CsrfGuard } = dist('auth/csrf.guard');
const { User } = dist('entities/user.entity');
const { PlatformExceptionFilter } = dist('common/exception.filter');
const { GatewayRateLimitGuard, THROTTLER_OPTIONS } = dist('common/rate-limit');
const { PaidOffGuard } = dist('common/demo-paid-off');
const { configureApp } = dist('common/configure-app');
const { AssistantController } = dist('assistant/assistant.controller');
const { AssistantService, ASSISTANT_STORE, PLATFORM_FACTORY } = dist('assistant/assistant.service');
const { MemoryAssistantStore } = dist('assistant/assistant.store');
const { REASONING_ENGINE } = dist('assistant/engine/engine');
const { FakeEngine } = dist('assistant/engine/fake.engine');

const SECRET = 'assistant-http-secret-' + 'x'.repeat(40);
const COOKIE = 'vc_session_stage';
const VIN = '4T1BF1FK2EU336816';
const USERS = [
  { id: 1, email: 'super@chat.test', name: 'S', role: 'superadmin', isActive: true, passwordHash: 'x' },
  { id: 2, email: 'admin@chat.test', name: 'A', role: 'admin', isActive: true, passwordHash: 'x' },
  { id: 3, email: 'expert@chat.test', name: 'E', role: 'expert', isActive: true, passwordHash: 'x' },
  { id: 5, email: 'expert2@chat.test', name: 'E2', role: 'expert', isActive: true, passwordHash: 'x' },
];

const store = new MemoryAssistantStore();
let configured = true;
let gate = null; // a promise the engine waits on (to hold a question open)
// The script: read the car, then answer with its price.
const script = (ctx) => (ctx.step === 0 ? { text: 'Reading. ', toolCalls: [{ name: 'resale_price', input: { vin: VIN } }] } : { text: 'Resale is $6,437.' });
const engine = new FakeEngine(script, 'fake-engine');
engine.configured = () => configured;
const origStart = engine.start.bind(engine);
engine.start = (input) => {
  const s = origStart(input);
  const step = s.step.bind(s);
  s.step = async (onText, signal) => {
    if (gate) await gate;
    return step(onText, signal);
  };
  return s;
};
const platformCalls = [];
const platformFactory = ({ token }) => ({
  async get(p, q) {
    platformCalls.push({ p, q, token });
    if (p === '/m/lab/vinprice') return { status: 200, body: { resale: { usd: 6437.42 } }, ms: 1 };
    return { status: 404, body: null, ms: 1 };
  },
});

class TestModule {}
Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ JWT_SECRET: SECRET, COOKIE_NAME: COOKIE, FRONTEND_ORIGIN: 'http://localhost:3103', PORT: '3103' })] }),
    PassportModule,
    JwtModule.register({ secret: SECRET, signOptions: { algorithm: 'HS256', expiresIn: '1h' } }),
    ThrottlerModule.forRoot(THROTTLER_OPTIONS),
  ],
  controllers: [AssistantController],
  providers: [
    JwtStrategy,
    AssistantService,
    { provide: ASSISTANT_STORE, useValue: store },
    { provide: REASONING_ENGINE, useValue: engine },
    { provide: PLATFORM_FACTORY, useValue: platformFactory },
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
test.before(async () => {
  app = await NestFactory.create(TestModule, { bodyParser: false, logger: false });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
});
test.after(async () => {
  await app.close();
});

const tok = (id) => {
  const u = USERS.find((x) => x.id === id);
  return jsonwebtoken.sign({ sub: u.id, email: u.email, role: u.role, name: u.name }, SECRET, { algorithm: 'HS256', expiresIn: 600 });
};
const bearer = (t) => ({ authorization: `Bearer ${t}` });
async function call(method, url, { headers = {}, body } = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] = 'application/json'; }
  const r = await fetch(base + url, init);
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* a stream */ }
  return { status: r.status, headers: r.headers, json, text };
}
function events(text) {
  return text.split('\n\n').filter((b) => b.startsWith('event: ')).map((b) => {
    const [l1, l2] = b.split('\n');
    return [l1.slice(7), JSON.parse(l2.slice(6))];
  });
}

test('status: configured, the role\'s tools; the engine and platform limits only for admins', async () => {
  const e = await call('GET', '/api/assistant/status', { headers: bearer(tok(3)) });
  assert.equal(e.status, 200);
  assert.equal(e.json.configured, true);
  assert.equal(e.json.role, 'expert');
  assert.ok(e.json.tools.some((t) => t.name === 'resale_price'));
  assert.ok(!e.json.tools.some((t) => t.name === 'users_overview'));
  assert.equal(e.json.engine, undefined);
  assert.equal(e.json.limits.platform_daily_usd, undefined);
  assert.equal(e.json.limits.user_daily_usd, 1);
  const a = await call('GET', '/api/assistant/status', { headers: bearer(tok(2)) });
  assert.equal(a.json.engine.name, 'fake');
  assert.equal(a.json.limits.platform_daily_usd, 5);
  assert.ok(a.json.tools.some((t) => t.name === 'users_overview'));
  assert.ok(!a.json.tools.some((t) => t.name === 'service_health'));
  const s = await call('GET', '/api/assistant/status', { headers: bearer(tok(1)) });
  assert.ok(s.json.tools.some((t) => t.name === 'service_health'));
  assert.equal((await call('GET', '/api/assistant/status')).status, 401);
});

test('usage is for administrators only', async () => {
  const e = await call('GET', '/api/assistant/usage', { headers: bearer(tok(3)) });
  assert.equal(e.status, 403);
  assert.equal(e.json.code, 'forbidden_role');
  const a = await call('GET', '/api/assistant/usage', { headers: bearer(tok(2)) });
  assert.equal(a.status, 200);
  assert.equal(a.json.platform_daily_usd, 5);
});

test('POST /chat streams events; tools run with the caller\'s own token; the cookie needs X-VC-Csrf', async () => {
  const t = tok(3);
  const noCsrf = await call('POST', '/api/assistant/chat', { headers: { cookie: `${COOKIE}=${t}` }, body: { message: `price of ${VIN}?` } });
  assert.equal(noCsrf.status, 403);
  assert.equal(noCsrf.json.code, 'csrf_required');
  const r = await call('POST', '/api/assistant/chat', { headers: { cookie: `${COOKIE}=${t}`, 'x-vc-csrf': '1' }, body: { message: `price of ${VIN}?`, lang: 'en' } });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^text\/event-stream/);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const ev = events(r.text);
  const names = ev.map(([e]) => e);
  assert.equal(names[0], 'start');
  assert.equal(names[names.length - 1], 'done');
  assert.ok(names.includes('tool') && names.includes('text'));
  const text = ev.filter(([e]) => e === 'text').map(([, d]) => d.d).join('');
  assert.equal(text, 'Reading. Resale is $6,437.');
  const done = ev.find(([e]) => e === 'done')[1];
  assert.equal(done.status, 'ok');
  assert.equal(done.cost_usd, undefined, 'no cost for an expert');
  assert.ok(!/fake-engine|claude/i.test(r.text), 'no engine name in an expert\'s stream');
  assert.equal(platformCalls.at(-1).token, t, 'the tool used the caller\'s own session token');
  const conv = ev[0][1].conversation_id;
  const own = await call('GET', `/api/assistant/conversations/${conv}`, { headers: bearer(t) });
  assert.equal(own.status, 200);
  assert.deepEqual(own.json.messages.map((m) => m.role), ['user', 'assistant']);
  assert.equal(own.json.messages[1].cost_usd, undefined);
  const other = await call('GET', `/api/assistant/conversations/${conv}`, { headers: bearer(tok(5)) });
  assert.equal(other.status, 404);
  assert.equal(other.json.code, 'not_found');
  const list = await call('GET', '/api/assistant/conversations', { headers: bearer(tok(5)) });
  assert.deepEqual(list.json.items, []);
  const audit = store.audits.filter((a) => a.conversationId === conv).map((a) => a.kind);
  assert.deepEqual(audit, ['question', 'model_call', 'tool_call', 'model_call', 'answer']);
});

test('an administrator\'s stream carries the cost of the answer', async () => {
  const r = await call('POST', '/api/assistant/chat', { headers: bearer(tok(2)), body: { message: `price of ${VIN}?` } });
  const done = events(r.text).find(([e]) => e === 'done')[1];
  assert.ok(done.cost_usd > 0);
});

test('validation: an empty message, an unknown field, a bad conversation id and a bad language are 422', async () => {
  for (const body of [{ message: '' }, { message: 'x', role: 'admin' }, { message: 'x', conversation_id: 'nope' }, { message: 'x', lang: 'de' }]) {
    const r = await call('POST', '/api/assistant/chat', { headers: bearer(tok(3)), body });
    assert.equal(r.status, 422, JSON.stringify(body));
    assert.equal(r.json.code, 'validation_failed');
  }
});

test('one question per user at a time: the second gets 429 concurrency_limited', async () => {
  let open;
  gate = new Promise((r) => { open = r; });
  const first = call('POST', '/api/assistant/chat', { headers: bearer(tok(5)), body: { message: 'hold' } });
  await new Promise((r) => setTimeout(r, 150));
  const second = await call('POST', '/api/assistant/chat', { headers: bearer(tok(5)), body: { message: 'again' } });
  assert.equal(second.status, 429);
  assert.equal(second.json.code, 'concurrency_limited');
  gate = null;
  open();
  assert.equal((await first).status, 200);
});

test('not configured: 503 ai_not_configured with the reason, status says so, the rest of the app is untouched', async () => {
  configured = false;
  try {
    const r = await call('POST', '/api/assistant/chat', { headers: bearer(tok(3)), body: { message: 'hello' } });
    assert.equal(r.status, 503);
    assert.equal(r.json.code, 'ai_not_configured');
    assert.equal(r.json.params.reason, 'no_key');
    const s = await call('GET', '/api/assistant/status', { headers: bearer(tok(3)) });
    assert.equal(s.json.configured, false);
    assert.equal(s.json.reason, 'no_key');
  } finally {
    configured = true;
  }
});

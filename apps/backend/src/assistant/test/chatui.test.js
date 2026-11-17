'use strict';
// The chat app's rename route behind the REAL global guards (CSRF, JWT, roles, rate limit, paid-off), filter and
// configureApp(), with the in-memory store, the FAKE engine (no network) and no platform. Covers: every role renames its own
// conversation, nobody renames somebody else's (404), validation (422), CSRF with the cookie (403), no session (401), the rename
// is audited in ops.assistant_audit and keeps the list order; DELETE stays superadmin only. Also the per-source prices of a paid
// card (actions.ts pricesOf) and the row helper of the DB store (returnedRows).
//   node --test src/assistant/test/chatui.test.js      (needs `nest build` first)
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
const { AssistantService, ASSISTANT_STORE, tidyTitle } = dist('assistant/assistant.service');
const { MemoryAssistantStore, returnedRows } = dist('assistant/assistant.store');
const { REASONING_ENGINE } = dist('assistant/engine/engine');
const { FakeEngine } = dist('assistant/engine/fake.engine');
const { PendingActions, pricesOf } = dist('assistant/actions');
const { UNIT_COST_CENTS } = dist('settings/settings.service');

const SECRET = 'assistant-chatui-secret-' + 'x'.repeat(40);
const COOKIE = 'vc_session_stage';
const USERS = [
  { id: 1, email: 'super@chatui.test', name: 'S', role: 'superadmin', isActive: true, passwordHash: 'x' },
  { id: 2, email: 'admin@chatui.test', name: 'A', role: 'admin', isActive: true, passwordHash: 'x' },
  { id: 3, email: 'expert@chatui.test', name: 'E', role: 'expert', isActive: true, passwordHash: 'x' },
  { id: 5, email: 'expert2@chatui.test', name: 'E2', role: 'expert', isActive: true, passwordHash: 'x' },
];

const store = new MemoryAssistantStore();
const engine = new FakeEngine(() => ({ text: 'ok' }), 'fake-engine');

class TestModule {}
Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ JWT_SECRET: SECRET, COOKIE_NAME: COOKIE, FRONTEND_ORIGIN: 'http://localhost:3104', PORT: '3104' })] }),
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
const bearer = (id) => ({ authorization: `Bearer ${tok(id)}` });
async function call(method, url, { headers = {}, body } = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] = 'application/json'; }
  const r = await fetch(base + url, init);
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* empty */ }
  return { status: r.status, json };
}
const conv = (userId, role, title) => store.createConversation({ userId, userRole: role, title, lang: 'en' });

test('every role renames its own conversation; the name is tidied, the list order is kept, the rename is audited', async () => {
  for (const [id, role] of [[3, 'expert'], [2, 'admin'], [1, 'superadmin']]) {
    const older = await conv(id, role, 'older chat');
    await new Promise((r) => setTimeout(r, 5));
    const newer = await conv(id, role, 'newer chat');
    const before = store.audits.length;
    const r = await call('PATCH', `/api/assistant/conversations/${older.id}`, { headers: bearer(id), body: { title: '  Camry\n 2014   for Giorgi  ' } });
    assert.equal(r.status, 200, `${role}: ${JSON.stringify(r.json)}`);
    assert.equal(r.json.id, older.id);
    assert.equal(r.json.title, 'Camry 2014 for Giorgi');
    assert.equal(r.json.updated_at, older.updated_at, 'a rename does not touch updated_at');
    const list = await call('GET', '/api/assistant/conversations', { headers: bearer(id) });
    assert.deepEqual(list.json.items.slice(0, 2).map((c) => c.title), ['newer chat', 'Camry 2014 for Giorgi'], 'the renamed chat keeps its place');
    assert.equal(list.json.items[0].id, newer.id);
    const rows = store.audits.slice(before);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].kind, 'tool_call');
    assert.equal(rows[0].toolName, 'conversation_renamed');
    assert.equal(rows[0].userId, id);
    assert.equal(rows[0].userRole, role);
    assert.equal(rows[0].conversationId, older.id);
    assert.equal(rows[0].text, 'Camry 2014 for Giorgi');
    assert.deepEqual(rows[0].detail, { from: 'older chat' });
    assert.equal(rows[0].costUsd ?? 0, 0);
  }
});

test('nobody renames somebody else\'s conversation, an unknown id or a malformed id: 404 not_found, nothing changes, no audit', async () => {
  const mine = await conv(3, 'expert', 'mine');
  const before = store.audits.length;
  for (const [who, id] of [[5, mine.id], [1, mine.id], [3, '00000000-0000-4000-8000-000000000000'], [3, 'nope']]) {
    const r = await call('PATCH', `/api/assistant/conversations/${id}`, { headers: bearer(who), body: { title: 'stolen' } });
    assert.equal(r.status, 404, `${who} ${id}`);
    assert.equal(r.json.code, 'not_found');
  }
  assert.equal((await store.getConversation(mine.id, 3)).title, 'mine');
  assert.equal(store.audits.length, before);
});

test('validation: an empty name, a blank name, a name over 200 characters, a missing name and an extra field are 422 (a number becomes text in the platform pipe)', async () => {
  const c = await conv(3, 'expert', 'keep');
  for (const body of [{ title: '' }, { title: '   \n\t ' }, { title: 'x'.repeat(201) }, {}, { title: 'ok', user_id: 5 }]) {
    const r = await call('PATCH', `/api/assistant/conversations/${c.id}`, { headers: bearer(3), body });
    assert.equal(r.status, 422, JSON.stringify(body));
    assert.equal(r.json.code, 'validation_failed');
  }
  assert.equal((await store.getConversation(c.id, 3)).title, 'keep');
});

test('the session cookie needs X-VC-Csrf; no session is 401', async () => {
  const c = await conv(3, 'expert', 'csrf');
  const t = tok(3);
  const no = await call('PATCH', `/api/assistant/conversations/${c.id}`, { headers: { cookie: `${COOKIE}=${t}` }, body: { title: 'x' } });
  assert.equal(no.status, 403);
  assert.equal(no.json.code, 'csrf_required');
  const yes = await call('PATCH', `/api/assistant/conversations/${c.id}`, { headers: { cookie: `${COOKIE}=${t}`, 'x-vc-csrf': '1' }, body: { title: 'with the header' } });
  assert.equal(yes.status, 200);
  assert.equal(yes.json.title, 'with the header');
  const anon = await call('PATCH', `/api/assistant/conversations/${c.id}`, { body: { title: 'x' } });
  assert.equal(anon.status, 401);
});

test('DELETE stays superadmin only: an expert and an admin get 403, the superadmin deletes their own', async () => {
  const e = await conv(3, 'expert', 'expert chat');
  for (const who of [3, 2]) {
    const r = await call('DELETE', `/api/assistant/conversations/${e.id}`, { headers: bearer(who) });
    assert.equal(r.status, 403, `user ${who}`);
  }
  assert.ok(await store.getConversation(e.id, 3));
  const s = await conv(1, 'superadmin', 'super chat');
  assert.equal((await call('DELETE', `/api/assistant/conversations/${s.id}`, { headers: bearer(1) })).status, 204);
  assert.equal(await store.getConversation(s.id, 1), null);
  assert.equal((await call('DELETE', `/api/assistant/conversations/${s.id}`, { headers: bearer(1) })).status, 404);
});

test('tidyTitle: one line, no control characters, at most 200 characters', () => {
  assert.equal(tidyTitle('  a\u0000b\n\nc  '), 'a b c');
  assert.equal(tidyTitle('x'.repeat(300)).length, 200);
  assert.equal(tidyTitle(' \t '), '');
});

test('a paid card names the price of each source; they add up to the estimate', () => {
  const actions = new PendingActions();
  const will = { carfax: 'paid_call', apiauctions: 'paid_call', ai_guarantee: 'not_configured' };
  const cents = UNIT_COST_CENTS.carfax + UNIT_COST_CENTS.apiauctions;
  const v = actions.propose({
    kind: 'report', userId: 3, conversationId: 'c0ffee00-0000-4000-8000-000000000000',
    request: { vin: '4T1BF1FK2EU336816', modules: ['facts.vehicle', 'collect.carfax', 'collect.apiauctions', 'ai.guarantee'], lang: 'en', refresh: { carfax: true, apiauctions: true, ai_guarantee: true }, confirm_spend: true },
    paid: ['carfax', 'apiauctions', 'ai_guarantee'], estimateCents: cents, will,
  });
  assert.deepEqual(v.prices_usd, { carfax: UNIT_COST_CENTS.carfax / 100, apiauctions: UNIT_COST_CENTS.apiauctions / 100, ai_guarantee: 0 });
  const sum = Object.values(v.prices_usd).reduce((a, b) => a + b, 0);
  assert.equal(Math.round(sum * 100), Math.round(v.estimate_usd * 100));
  assert.deepEqual(pricesOf({ paid: ['ai_guarantee'], will: { ai_guarantee: 'paid_call' } }), { ai_guarantee: UNIT_COST_CENTS.ai_assessment / 100 });
  assert.deepEqual(pricesOf({ paid: ['carfax'], will: { carfax: 'needs_role' } }), { carfax: 0 });
});

test('returnedRows reads both shapes of a TypeORM Postgres answer', () => {
  assert.deepEqual(returnedRows([[{ id: 'a' }], 1]), [{ id: 'a' }]);
  assert.deepEqual(returnedRows([[], 0]), []);
  assert.deepEqual(returnedRows([{ id: 'a' }, { id: 'b' }]), [{ id: 'a' }, { id: 'b' }]);
  assert.deepEqual(returnedRows(undefined), []);
});

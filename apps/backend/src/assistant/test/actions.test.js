'use strict';
// Starting a VIN report from the chat, and the paid-fetch confirmation. No network, no spend: stub platform,
// in-memory store, fake engine. What must hold whatever the engine does:
//   - a fresh paid fetch is only PROPOSED; nothing is posted to /api/reports until the person confirms;
//   - a confirmation is single use, bound to the user and the conversation, and expires;
//   - the assistant may POST only to the report routes;
//   - a free report starts at once, as the user.
//   node --test src/assistant/test/actions.test.js      (needs `nest build` first)
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const dist = (p) => require(path.join(__dirname, '..', '..', '..', 'dist', p));
const { PendingActions, ACTION_ID_RE } = dist('assistant/actions');
const { postAllowed, LoopbackPlatformClient } = dist('assistant/tools/platform-client');
const { toolByName, toolsForRole } = dist('assistant/tools/tools');
const { AssistantService } = dist('assistant/assistant.service');
const { MemoryAssistantStore } = dist('assistant/assistant.store');
const { FakeEngine } = dist('assistant/engine/fake.engine');
const { KnowledgeBase } = dist('assistant/knowledge/knowledge');

const VIN = '4T1BF1FK2EU336816';
const RID = '0b6f3a52-1d1e-4c55-9a0c-7d1f2b3c4d5e';
const CONV = '6d1f0c2e-7a2b-4f3a-8c1d-2e3f4a5b6c7d';
const OTHER_CONV = '7e2a1d3f-8b3c-4a4b-9d2e-3f4a5b6c7d8e';

function stubApi(over = {}) {
  const calls = [];
  const reply = (status, body) => ({ status, body, ms: 1 });
  return {
    calls,
    async get(p, q) {
      calls.push(['GET', p, q]);
      if (over.get) return over.get(p, q);
      if (p === `/reports/${RID}`) return reply(200, { id: RID, status: 'done', summary: { verdict: 'need repair' } });
      if (p === `/m/vin/${VIN}/profile`) return reply(200, { make: 'TOYOTA', model: 'Camry', year: 2014 });
      return reply(404, null);
    },
    async post(p, body) {
      calls.push(['POST', p, body]);
      if (over.post) return over.post(p, body);
      if (p === '/reports/estimate') return reply(200, { vin: VIN, estimate_cents: 3999, modules: { 'collect.carfax': { will: 'paid_call', cost_hint_cents: 3999 } } });
      if (p === '/reports') return reply(202, { id: RID, status: 'queued', reused: false, status_url: `/api/reports/${RID}`, estimate_cents: 0 });
      return reply(404, null);
    },
  };
}

test('a confirmation is single use, bound to its user and conversation, and expires', () => {
  let now = 1_000_000;
  const store = new PendingActions(15 * 60_000, () => now);
  const v = store.propose({ kind: 'report', userId: 3, conversationId: CONV, request: { vin: VIN, modules: ['facts.vehicle'], lang: 'en', refresh: { carfax: true }, confirm_spend: true }, paid: ['carfax'], estimateCents: 3999, will: { carfax: 'paid_call' } });
  assert.match(v.id, ACTION_ID_RE);
  assert.equal(v.estimate_usd, 39.99);
  assert.deepEqual(store.take(v.id, 5, CONV), { ok: false, code: 'not_yours' }, 'another user cannot confirm it');
  assert.deepEqual(store.take(v.id, 3, OTHER_CONV), { ok: false, code: 'not_yours' }, 'not from another conversation');
  assert.deepEqual(store.take('x'.repeat(43), 3, CONV), { ok: false, code: 'not_found' }, 'a forged id is unknown');
  assert.equal(store.take(v.id, 3, CONV).ok, true);
  assert.deepEqual(store.take(v.id, 3, CONV), { ok: false, code: 'used' }, 'single use');

  const late = store.propose({ kind: 'report', userId: 3, conversationId: CONV, request: { vin: VIN, modules: [], lang: 'en', refresh: {}, confirm_spend: true }, paid: ['carfax'], estimateCents: null, will: {} });
  now += 15 * 60_000 + 1;
  assert.deepEqual(store.take(late.id, 3, CONV), { ok: false, code: 'expired' });

  const declined = store.propose({ kind: 'report', userId: 3, conversationId: CONV, request: { vin: VIN, modules: [], lang: 'en', refresh: {}, confirm_spend: true }, paid: ['carfax'], estimateCents: null, will: {} });
  assert.equal(store.cancel(declined.id, 5).ok, false, 'another user cannot cancel it');
  assert.equal(store.cancel(declined.id, 3).ok, true);
  assert.deepEqual(store.take(declined.id, 3, CONV), { ok: false, code: 'used' }, 'a cancelled action cannot be confirmed');
});

test('the assistant may POST only to the report routes', async () => {
  for (const p of ['/reports', '/reports/estimate', `/reports/${RID}/cancel`]) assert.equal(postAllowed(p), true, p);
  for (const p of ['/users', '/assistant/actions/x/confirm', '/reports/../users', `/reports/${RID}`, '/settings', '/collect/vin']) assert.equal(postAllowed(p), false, p);
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, init });
    return { status: 202, headers: { get: () => null }, text: async () => JSON.stringify({ id: RID }) };
  };
  const c = new LoopbackPlatformClient({ base: 'http://127.0.0.1:3103', token: 'tok', rid: 'r', timeoutMs: 1000, fetchImpl });
  await assert.rejects(() => c.post('/users', {}), /refused POST/);
  const r = await c.post('/reports', { vin: VIN });
  assert.equal(r.status, 202);
  assert.equal(seen.length, 1, 'the refused POST never left');
  assert.equal(seen[0].init.method, 'POST');
  assert.equal(seen[0].init.headers.authorization, 'Bearer tok');
  assert.equal(seen[0].init.headers['x-vc-csrf'], '1');
  assert.equal(seen[0].url, 'http://127.0.0.1:3103/api/reports');
});

test('start_report: a free report starts at once as the user and is read back', async () => {
  const api = stubApi();
  const out = await toolByName('start_report').run({ api, lang: 'en', dealerNames: false, user: { id: 3, role: 'expert' }, conversationId: CONV, confirmPaid: true, propose: () => assert.fail('nothing to confirm') }, { vin: VIN });
  assert.equal(out.ok, true);
  assert.equal(out.result.report_id, RID);
  assert.equal(out.action, undefined);
  const post = api.calls.find((c) => c[0] === 'POST' && c[1] === '/reports');
  assert.ok(post, 'POST /reports');
  assert.equal(post[2].confirm_spend, false, 'no spend confirmed for a free report');
  assert.equal(Object.values(post[2].refresh).some(Boolean), false);
  assert.ok(post[2].modules.includes('facts.vehicle'));
});

test('start_report: a fresh paid fetch is only proposed; nothing is posted to /reports', async () => {
  const api = stubApi();
  let proposed = null;
  const actions = new PendingActions();
  const out = await toolByName('start_report').run({
    api, lang: 'en', dealerNames: false, user: { id: 3, role: 'expert' }, conversationId: CONV, confirmPaid: true,
    propose: (p) => (proposed = actions.propose({ ...p, userId: 3, conversationId: CONV })),
  }, { vin: VIN, fresh_carfax: true });
  assert.equal(out.result.status, 'awaiting_confirmation');
  assert.ok(out.action && proposed && out.action.id === proposed.id);
  assert.deepEqual(out.action.paid, ['carfax']);
  assert.equal(out.action.estimate_usd, 39.99);
  assert.equal(out.action.will.carfax, 'paid_call');
  assert.ok(api.calls.some((c) => c[0] === 'POST' && c[1] === '/reports/estimate'));
  assert.equal(api.calls.some((c) => c[0] === 'POST' && c[1] === '/reports'), false, 'never started without the click');
  assert.equal(JSON.stringify(out.result).includes(out.action.id), false, 'the engine is not given the confirmation id');
});

test('start_report: without a confirm channel a paid fetch is refused; a role the owner exempts pays straight away', async () => {
  const api = stubApi();
  const refused = await toolByName('start_report').run({ api, lang: 'en', dealerNames: false, confirmPaid: true }, { vin: VIN, fresh_apiauctions: true });
  assert.equal(refused.ok, false);
  assert.equal(api.calls.length, 0, 'nothing was called');

  const api2 = stubApi();
  const direct = await toolByName('start_report').run({ api: api2, lang: 'en', dealerNames: false, user: { id: 1, role: 'superadmin' }, conversationId: CONV, confirmPaid: false }, { vin: VIN, fresh_apiauctions: true });
  assert.equal(direct.ok, true);
  const post = api2.calls.find((c) => c[0] === 'POST' && c[1] === '/reports');
  assert.equal(post[2].confirm_spend, true);
  assert.equal(post[2].refresh.apiauctions, true);
  assert.ok(post[2].modules.includes('collect.apiauctions'));
});

test('every role has the new tools; none of them confirms anything', () => {
  for (const role of ['expert', 'admin', 'superadmin']) {
    const names = toolsForRole(role).map((t) => t.name);
    for (const n of ['start_report', 'report_result', 'statistical_price', 'calculations_guide']) assert.ok(names.includes(n), `${role}: ${n}`);
    assert.equal(names.some((n) => /confirm/.test(n)), false, `${role}: no confirming tool`);
  }
});

test('statistical_price returns only the statistical block of the price answer', async () => {
  const api = stubApi({ get: (p) => (p === '/m/lab/vinprice' ? { status: 200, ms: 1, body: { targets: { resale: 'blend figures' }, statistical: { ok: true, mode: 'statistical', resale: { method: 'price formula' } } } } : { status: 404, body: null, ms: 1 }) });
  const out = await toolByName('statistical_price').run({ api, lang: 'en', dealerNames: false }, { vin: VIN });
  assert.equal(out.ok, true);
  assert.deepEqual(out.result.statistical, { ok: true, mode: 'statistical', resale: { method: 'price formula' } });
  assert.equal(JSON.stringify(out.result).includes('blend figures'), false);
});

function service(platform, env = {}) {
  const e = { PORT: '3103', VIN_STAGE: '1', ASSISTANT_ENGINE: 'fake', ...env };
  const config = { get: (k) => e[k] };
  const kb = KnowledgeBase.load(path.join(__dirname, '..', '..', '..', 'dist', 'assistant', 'knowledge'));
  const store = new MemoryAssistantStore();
  const svc = new AssistantService(config, store, FakeEngine.rules(), () => platform, kb);
  return { svc, store };
}

test('confirm runs the stored request once, as the person, and records it in the conversation', async () => {
  const api = stubApi();
  const { svc, store } = service(api);
  const conv = await store.createConversation({ userId: 3, userRole: 'expert', title: 't', lang: 'en' });
  const v = svc.actions.propose({ kind: 'report', userId: 3, conversationId: conv.id, request: { vin: VIN, modules: ['facts.vehicle', 'collect.carfax'], lang: 'en', refresh: { carfax: true, apiauctions: false, ai_guarantee: false }, confirm_spend: true }, paid: ['carfax'], estimateCents: 3999, will: { carfax: 'paid_call' } });
  const user = { id: 3, email: 'expert@chat.test', role: 'expert' };

  const wrongUser = await svc.confirmAction({ id: 5, email: 'x@chat.test', role: 'expert' }, 'tok', null, v.id, conv.id);
  assert.equal(wrongUser.status, 404);
  assert.equal(api.calls.length, 0);

  const ok = await svc.confirmAction(user, 'tok', null, v.id, conv.id);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.report_id, RID);
  const posts = api.calls.filter((c) => c[0] === 'POST' && c[1] === '/reports');
  assert.equal(posts.length, 1);
  assert.equal(posts[0][2].confirm_spend, true);
  assert.equal(posts[0][2].refresh.carfax, true);

  const again = await svc.confirmAction(user, 'tok', null, v.id, conv.id);
  assert.equal(again.status, 409);
  assert.equal(api.calls.filter((c) => c[0] === 'POST' && c[1] === '/reports').length, 1, 'not run twice');

  const msgs = await store.listMessages(conv.id, 10);
  assert.ok(msgs.some((m) => m.content.includes(RID)), 'the conversation records the report id');
  assert.ok(store.audits.some((a) => a.toolName === 'action_confirmed'), 'audited');
});

test('a deleted conversation is gone for its owner only', async () => {
  const { svc, store } = service(stubApi());
  const mine = await store.createConversation({ userId: 3, userRole: 'expert', title: 'a', lang: 'en' });
  assert.equal(await svc.deleteConversation({ id: 5 }, mine.id), false, 'another user cannot delete it');
  assert.equal(await svc.deleteConversation({ id: 3 }, mine.id), true);
  assert.equal(await store.getConversation(mine.id, 3), null);
});

test('a VIN the platform has never seen is registered for free (vehicle + NHTSA only) and priced on the second read', async () => {
  const NEW = '4T1B11HK5JU518273';
  let known = false;
  const api = stubApi({
    get: (p) => {
      if (p === '/m/lab/vinprice') return known ? { status: 200, ms: 1, body: { ok: true, targets: { resale: { p50: 10021 } }, statistical: { ok: true } } } : { status: 200, ms: 1, body: { ok: false, reason: `VIN Central answered that ${NEW} is not in VIN Central.` } };
      if (p === `/reports/${RID}`) { known = true; return { status: 200, ms: 1, body: { id: RID, status: 'done' } }; }
      return { status: 404, body: null, ms: 1 };
    },
  });
  const out = await toolByName('resale_price').run({ api, lang: 'en', dealerNames: false }, { vin: NEW });
  assert.equal(out.ok, true);
  assert.equal(out.result.new_vin, true);
  assert.match(out.result.note, /APIAuctions/);
  const posts = api.calls.filter((c) => c[0] === 'POST');
  assert.equal(posts.length, 1, 'one free registration');
  assert.equal(posts[0][1], '/reports');
  assert.deepEqual(posts[0][2].modules, ['facts.vehicle', 'facts.nhtsa'], 'only the free facts');
  assert.equal(posts[0][2].confirm_spend, false);
  assert.equal(api.calls.filter((c) => c[0] === 'GET' && c[1] === '/m/lab/vinprice').length, 2, 'asked again after registering');
});

test('start_report on a VIN the platform has never seen registers it first (free), then runs the full report', async () => {
  const NEW = 'KMHD84LF4JU617392';
  const api = stubApi({
    get: (p) => (p === `/reports/${RID}` ? { status: 200, ms: 1, body: { id: RID, status: 'done' } } : { status: 404, body: null, ms: 1 }),
  });
  const out = await toolByName('start_report').run({ api, lang: 'en', dealerNames: false, user: { id: 3, role: 'expert' }, conversationId: CONV, confirmPaid: true, propose: () => assert.fail('nothing paid') }, { vin: NEW });
  assert.equal(out.ok, true);
  assert.equal(out.result.new_vin, true);
  const posts = api.calls.filter((c) => c[0] === 'POST' && c[1] === '/reports');
  assert.equal(posts.length, 2, 'the free registration, then the full report');
  assert.deepEqual(posts[0][2].modules, ['facts.vehicle', 'facts.nhtsa']);
  assert.ok(posts[1][2].modules.includes('market.trend') && posts[1][2].modules.includes('dealers.buyers'), 'the full report');
  assert.equal(posts[1][2].confirm_spend, false);
});

test('a VIN the platform already holds is not registered again; an invalid one is left as the platform answered', async () => {
  const api = stubApi({ get: (p) => (p === '/m/lab/vinprice' ? { status: 200, ms: 1, body: { ok: true } } : { status: 404, body: null, ms: 1 }) });
  const out = await toolByName('resale_price').run({ api, lang: 'en', dealerNames: false }, { vin: VIN });
  assert.equal(out.result.new_vin, undefined);
  assert.equal(api.calls.some((c) => c[0] === 'POST'), false);

  const bad = stubApi({ get: () => ({ status: 404, body: null, ms: 1 }), post: () => ({ status: 400, body: { code: 'invalid_vin' }, ms: 1 }) });
  const r = await toolByName('car_facts').run({ api: bad, lang: 'en', dealerNames: false }, { vin: 'IOQ0000000000000Q' });
  assert.equal(r.result.new_vin, undefined);
  assert.equal(bad.calls.filter((c) => c[0] === 'POST').length, 1, 'tried once, then left it');
});

test('ASSISTANT_PAID_CONFIRM_ROLES: default every role; "none" and lists are read; unknown roles are refused', () => {
  const { readAssistantConfig } = dist('assistant/assistant.config');
  const cfg = (v) => readAssistantConfig((k) => ({ PORT: '3103', ASSISTANT_PAID_CONFIRM_ROLES: v })[k]);
  assert.deepEqual([...cfg(undefined).paidConfirmRoles].sort(), ['admin', 'expert', 'superadmin']);
  assert.deepEqual([...cfg('none').paidConfirmRoles], []);
  assert.deepEqual([...cfg('expert, admin').paidConfirmRoles], ['expert', 'admin']);
  assert.throws(() => cfg('expert,root'), /unknown role/);
});

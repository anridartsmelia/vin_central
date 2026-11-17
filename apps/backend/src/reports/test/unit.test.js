'use strict';
// The VIN report (vin-report.md section 6): every provider is stubbed at the client boundary (APIAuctions, CarFax, Anthropic,
// the gateway call), the store is in memory. No server, no database, no network, no spend.
//   node --test src/reports/test/unit.test.js      (needs `nest build` first)
require('reflect-metadata');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const crypto = require('crypto');
const { ForbiddenException, ConflictException } = require('@nestjs/common');

const dist = (p) => require(path.join(__dirname, '..', '..', '..', 'dist', p));
const { ReportRunner, initialState } = dist('reports/report-runner');
const { ReportsService } = dist('reports/reports.service');
const { parseReportRequest, idemKey } = dist('reports/report-request');
const { MODULE_IDS } = dist('reports/report-catalog');
const { buildSummary, finalStatus } = dist('reports/report-summary');
const { stripManagers } = dist('reports/report-dealers');

const VIN = '4T1BF1FK2EU336816';
const EXPERT = { id: 7, email: 'expert@test.invalid', role: 'expert', name: null };
const EXPERT2 = { id: 8, email: 'expert2@test.invalid', role: 'expert', name: null };
const ADMIN = { id: 1, email: 'admin@test.invalid', role: 'admin', name: null };
const ALL_FREE_AND_PAID = MODULE_IDS.filter((m) => m !== 'price.methods');

// ------------------------------------------------------------------------------------------------------------ in-memory store
function memStore() {
  const rows = new Map();
  const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
  return {
    rows,
    async insert(r) {
      const row = {
        ...clone(r), id: crypto.randomUUID(), results: {}, summary: null, snapshot_set_id: null, spend_cents: 0,
        created_at: new Date().toISOString(), started_at: null, finished_at: null, cancel_requested_at: null,
        expires_at: new Date(Date.now() + 90 * 86400000).toISOString(),
      };
      rows.set(row.id, row);
      return clone(row);
    },
    async get(id) { return clone(rows.get(id) ?? null); },
    async findIdem(creatorId, key, mins, o) {
      const lim = Date.now() - mins * 60000;
      const ok = o && o.finished ? ['queued', 'running', 'done', 'partial'] : ['queued', 'running', 'done'];
      return clone([...rows.values()].filter((r) => r.idem_key === key && r.created_by_id === creatorId && Date.parse(r.created_at) > lim && ok.includes(r.status)).pop() ?? null);
    },
    async countActive(id) { return [...rows.values()].filter((r) => r.created_by_id === id && ['queued', 'running'].includes(r.status)).length; },
    async list(q) {
      const all = [...rows.values()].filter((r) => (q.creatorId === null || r.created_by_id === q.creatorId) && (!q.vin || r.vin === q.vin));
      return { items: clone(all.slice((q.page - 1) * q.size, q.page * q.size)), total: all.length };
    },
    async patch(id, p) {
      const r = rows.get(id);
      if (!r) return;
      for (const k of ['status', 'module_state', 'results', 'summary', 'snapshot_set_id', 'spend_cents']) if (p[k] !== undefined) r[k] = clone(p[k]);
      if (p.started && !r.started_at) r.started_at = new Date().toISOString();
      if (p.finished) r.finished_at = new Date().toISOString();
    },
    async requestCancel(id) {
      const r = rows.get(id);
      if (!r || !['queued', 'running'].includes(r.status)) return null;
      r.cancel_requested_at = r.cancel_requested_at ?? new Date().toISOString();
      return clone(r);
    },
    async cancelRequested(id) { return !!rows.get(id)?.cancel_requested_at; },
    async unfinished() { return clone([...rows.values()].filter((r) => ['queued', 'running'].includes(r.status))); },
    async purgeExpired() { let n = 0; for (const [k, r] of rows) if (Date.parse(r.expires_at) < Date.now()) { rows.delete(k); n++; } return n; },
  };
}

// ------------------------------------------------------------------------------------------------------------ stub providers
function stubPort(o = {}) {
  const calls = { apiauctions: 0, carfax: 0, ai: 0, gateway: [], cap: [], audit: [] };
  const daysAgo = (n) => new Date(Date.now() - n * 86400000);
  const held = {
    api: o.apiHeld === undefined ? { fetchedAt: daysAgo(3), auctionName: 'copart', lotNumber: '123', currentBid: null, recordCount: 1, photoCount: 1, raw: [{ car_photo: { photo: ['https://img.test/1.jpg'] } }] } : o.apiHeld,
    carfax: o.carfaxHeld === undefined ? null : o.carfaxHeld,
    ai: o.aiHeld === undefined ? null : o.aiHeld,
  };
  const status = { apiauctions: false, carfax: false, autohelperbot: false, ai: false, demo_paid_off: true, ...(o.status ?? {}) };
  const answer = {
    profile: { vin: VIN, found: true, make: 'Toyota', model: 'Camry', year: 2014 },
    match: { ok: true, unit: 'Camry [XV50]', segment: 'sedan' },
    verdict: { call: o.repair ? 'bid' : 'unknown', headline_code: o.repair ? 'bid_up_to' : 'need_repair', reason_codes: [], risks: [], validation: { status: 'validated' }, live_bid: { present: false } },
    max_bid: { ok: true, data: o.repair ? { usable: true, max_bid: 1628, before_repair: 2128, validation: { status: 'validated' } } : { usable: false, max_bid: null, before_repair: 2128 } },
    deal_validation: { status: 'not_validated' },
    meta: { snapshot_set_id: 1, data_as_of: '2026-09-30', as_of: '2026-10-20', served_from: 'computed' },
  };
  const vinprice = {
    ok: true, as_of: '2026-10-20',
    targets: {
      resale: { ok: true, champion: { approach: 'gbm', at_sale: { median: 6410, p10: 5600, p90: 7200 } }, sale: { date: '2027-02-01' } },
      new: { ok: true, champion: { median: 24000 } },
      auction: { ok: true, champion: { median: 2300 } },
    },
    max_bid: { months_to_sell: 2.4 },
    deal: { expected_profit: 900, p_profit: 0.7 },
  };
  const port = {
    calls,
    collectStatus: () => status,
    vehicle: async () => (o.noVehicle ? null : { vehicle: { vin: VIN, make: 'Toyota', model: 'Camry', year: 2014, lastUpdated: daysAgo(1) }, attributes: {}, copartLots: [], iaaiLots: [], apiAuctions: held.api, nhtsa: null, carfax: null, autohelperbot: null }),
    runs: async () => [],
    nhtsaStored: async () => ({ fetchedAt: daysAgo(10), bodyClass: 'Sedan', raw: { Make: 'TOYOTA' } }),
    nhtsaDecode: async () => { throw new Error('not expected'); },
    apiauctionsStored: async () => held.api,
    apiauctionsCollect: async () => { calls.apiauctions++; held.api = { ...(held.api ?? {}), fetchedAt: new Date(), raw: [] }; },
    carfaxStored: async () => ({ success: held.carfax, last: held.carfax }),
    carfaxCollect: async () => { calls.carfax++; held.carfax = { id: 9, status: 'Success', fetchedAt: new Date() }; },
    ahbStored: async () => null,
    aiConfigured: () => !!status.ai,
    aiLatest: async () => held.ai,
    aiStart: async () => { calls.ai++; if (o.aiConflict) throw new ConflictException('already'); return { id: 5, status: 'running' }; },
    aiGet: async () => ({ id: 5, status: 'done', verdict: 'guarantee', reasonCodes: [], dollConfidence: 0.8, finishedAt: new Date(), createdAt: new Date() }),
    newestFactAt: async () => null,
    assertWithinCap: async (source) => { calls.cap.push(source); if (o.capReached) throw new ForbiddenException('Monthly spend cap reached ($1).'); },
    spendCents: async (_v, _e, _s, source) => (source === 'carfax' && calls.carfax ? 100 : source === 'apiauctions' && calls.apiauctions ? 1 : 0),
    spendRemainingUsd: async () => 48.2,
    gateway: async (routeId, params) => {
      calls.gateway.push(routeId);
      if (o.gatewayDown) { const { ReportStepError } = dist('reports/report-gateway'); throw new ReportStepError('models_unavailable', 'down'); }
      const body = routeId === 'vin.answer' ? answer : routeId === 'lab.vinprice' ? vinprice : routeId === 'vin.profile' ? { profile: answer.profile } : { ok: true, as_of: '2026-10-01', items: [{ unit: 'Camry [XV50]', score: 1 }] };
      return { status: 200, body, routeId, meta: { snapshotSetId: '1', servedFrom: 'computed', asOf: params.as_of ?? null, ms: 1 } };
    },
    mayCallGateway: () => true,
    dealerUnit: async () => ({ available: true, rating: { unit: 'Camry [XV50]', rating: 4.2 } }),
    buyersForUnit: async () => ({ available: true, computed_at: '2026-10-19T00:00:00Z', items: [
      { dealer_id: 'GE1', name: 'Dealer One', city: 'Rustavi', score: 9.1, manager_login: 'staff.one' },
      { dealer_id: 'GE2', name: 'Dealer Two', city: 'Tbilisi', score: 8.0, manager_login: 'staff.two' },
    ] }),
    lotsForVin: async () => ({ available: true, items: [], hidden_past: 2, computed_at: '2026-10-19T00:00:00Z' }),
    myautoListings: async () => [
      { carId: 1, year: 2014, make: 'TOYOTA', model: 'Camry', priceUsd: 11800, dealerTitle: 'Some dealer' },
      { carId: 2, year: 2015, make: 'TOYOTA', model: 'Camry', priceUsd: 9000, dealerTitle: null },
      { carId: 3, year: 2005, make: 'TOYOTA', model: 'Camry', priceUsd: 3000, dealerTitle: null },
    ],
    audit: async (e) => { calls.audit.push(...e); },
  };
  return port;
}

function setup(o = {}) {
  const store = memStore();
  const port = stubPort(o);
  const runner = new ReportRunner(store, port);
  const svc = new ReportsService(store, port, runner);
  return { store, port, runner, svc };
}

const body = (extra = {}) => ({ vin: VIN, modules: ALL_FREE_AND_PAID, lang: 'en', ...extra });

// ------------------------------------------------------------------------------------------------------------ request rules
test('validation: bad VIN, unknown module, refresh without confirm (contract code in params.reason)', () => {
  const reason = (fn) => { try { fn(); } catch (e) { return e.getResponse().params.reason; } return null; };
  assert.equal(reason(() => parseReportRequest({ vin: 'AB', modules: ['facts.vehicle'] })), 'invalid_vin');
  assert.equal(reason(() => parseReportRequest({ vin: VIN, modules: ['facts.nope'] })), 'invalid_module');
  assert.equal(reason(() => parseReportRequest({ vin: VIN, modules: ['collect.carfax'], refresh: { carfax: true } })), 'confirm_required');
  const ok = parseReportRequest({ vin: VIN.toLowerCase(), modules: ['price.resale'], refresh: { carfax: true } });
  assert.deepEqual(ok.modules, ['facts.vehicle', 'price.resale'], 'facts.vehicle is added');
  assert.equal(ok.params.refresh.carfax, false, 'a refresh of an unticked module is dropped (needs no confirm)');
  assert.equal(ok.vin, VIN);
  const k1 = idemKey(7, parseReportRequest({ vin: VIN, modules: ['price.resale'], lang: 'en', as_of: '2026-10-21' }));
  const k2 = idemKey(7, parseReportRequest({ vin: VIN, modules: ['price.resale'], lang: 'ka', as_of: '2026-10-21' }));
  assert.equal(k1, k2, 'lang is not part of the idempotency key');
});

// ------------------------------------------------------------------------------------------------------------ no spend
test('reuse-only report: no paid call is made, paid modules reuse or skip; free path runs end to end', async () => {
  const { svc, runner, port } = setup({ repair: 1500 });
  const out = await svc.create(EXPERT, body({ repair_usd: 1500 }));
  assert.equal(out.httpStatus, 202);
  await runner.idle();
  const r = await svc.get(EXPERT, out.body.id);
  assert.equal(port.calls.apiauctions + port.calls.carfax + port.calls.ai, 0, 'no paid call');
  assert.deepEqual(port.calls.cap, [], 'no cap check either: nothing was going to be paid');
  assert.equal(r.modules['collect.apiauctions'].status, 'done');
  assert.equal(r.modules['collect.apiauctions'].reused, true);
  assert.equal(r.modules['collect.carfax'].status, 'skipped');
  assert.equal(r.modules['collect.carfax'].reason, 'no_recent_data');
  assert.equal(r.modules['ai.guarantee'].reason, 'no_recent_data');
  for (const m of ['facts.vehicle', 'price.verdict', 'price.bid_limit', 'price.resale', 'price.new', 'price.auction', 'price.time_to_sell', 'price.profit', 'market.forward', 'market.trend', 'market.signals', 'market.listings', 'dealers.buyers', 'dealers.lots']) {
    assert.equal(r.modules[m].status, 'done', `${m}: ${r.modules[m].reason} ${r.modules[m].message ?? ''}`);
  }
  assert.equal(r.modules['price.auction'].validation, 'not_validated');
  assert.equal(r.modules['price.profit'].validation, 'not_validated');
  assert.equal(r.status, 'partial');
  assert.equal(r.spend_cents, 0);
  assert.equal(r.summary.verdict.code, 'bid');
  assert.equal(r.summary.bid_limit.usd, 1628);
  assert.equal(r.summary.resale.p50, 6410);
  assert.equal(r.summary.time_to_sell.months, 2.4);
  assert.equal(r.summary.top_dealers.length, 2);
  // the shared upstream answers are asked once per report
  assert.equal(port.calls.gateway.filter((x) => x === 'vin.answer').length, 1);
  assert.equal(port.calls.gateway.filter((x) => x === 'lab.vinprice').length, 1);
  // VAT split: the dealer price is shown without its 18 % VAT; the 2005 car is outside +/-2 years
  assert.equal(r.results['market.listings'].n, 2);
  assert.equal(r.results['market.listings'].medians.dealer_ex_vat_usd, 10000);
  assert.ok(port.calls.audit.some((e) => e.action === 'lab.vinprice' && e.detail.report_id === out.body.id));
});

test('no repair estimate (the field is hidden): the bid limit is the bid BEFORE repairs, the same as the Car page hero', async () => {
  const { svc, runner } = setup({});
  const out = await svc.create(EXPERT, body());
  await runner.idle();
  const r = await svc.get(EXPERT, out.body.id);
  assert.equal(r.modules['price.bid_limit'].status, 'done');
  assert.equal(r.results['price.bid_limit'].max_bid, 2128);
  assert.equal(r.results['price.bid_limit'].basis, 'before_repairs');
  assert.equal(r.summary.bid_limit.usd, 2128);
  assert.equal(r.summary.bid_limit.need_repair, false);
  assert.equal(r.summary.bid_limit.before_repairs, true);
  // the verdict says the same thing instead of "need a repair estimate"
  assert.equal(r.results['price.verdict'].verdict.headline_code, 'bid_up_to');
  assert.equal(r.results['price.verdict'].verdict.max_bid, 2128);
  assert.equal(r.summary.verdict.code, 'bid');
  const list = await svc.list(EXPERT, {});
  assert.equal(list.items[0].verdict, 'bid', 'My reports shows the verdict');
});

test('VIN rule: a 16-character or I/O/Q VIN is invalid_vin unless auction data is held for it', async () => {
  const { svc, port } = setup({});
  const reason = async (vin) => { try { await svc.create(EXPERT, body({ vin })); } catch (e) { return e.getResponse().params.reason; } return null; };
  assert.equal(await reason('4T1BF1FK2EU33681'), 'invalid_vin');
  assert.equal(await reason('IOQBF1FK2EU336816'), 'invalid_vin');
  port.legacyVinHeld = async (v) => v === 'AB12345';
  assert.equal(await reason('AB12345'), null);
});

test('litres and the before-repairs verdict helpers', () => {
  const { litres, beforeRepairsVerdict } = dist('reports/report-runner');
  assert.equal(litres('2.998832712'), '3.0');
  assert.equal(litres(null), null);
  const need = { call: 'unknown', headline_code: 'need_repair', reason_codes: [] };
  const withServer = beforeRepairsVerdict({ ...need, reason_codes: [{ code: 'server', text: 'No repair figure: ... Enter one, or the bid is not usable.' }, { code: 'resale', text: 'r' }] }, 2000);
  assert.deepEqual(withServer.reason_codes.map((r) => r.code), ['resale', 'before_repair'], 'the sentence asking for the hidden repair field is dropped');
  assert.equal(beforeRepairsVerdict(need, -50).headline_code, 'no_bid');
  assert.equal(beforeRepairsVerdict(need, null).headline_code, 'cannot_value');
  const bid = { call: 'bid', headline_code: 'bid_up_to' };
  assert.equal(beforeRepairsVerdict(bid, 100), bid, 'a real verdict is left alone');
});

test('stage: paid refresh with confirm but blank keys -> not_configured, no call, no cap check', async () => {
  const { svc, runner, port } = setup({});
  const out = await svc.create(EXPERT, body({ refresh: { apiauctions: true, carfax: true, ai_guarantee: true }, confirm_spend: true }));
  await runner.idle();
  const r = await svc.get(EXPERT, out.body.id);
  for (const m of ['collect.apiauctions', 'collect.carfax', 'ai.guarantee', 'collect.autohelperbot']) assert.equal(r.modules[m].status, 'not_configured', m);
  assert.equal(r.modules['collect.autohelperbot'].reason, 'office_vpn_only');
  assert.equal(r.modules['ai.guarantee'].reason, 'ai_not_configured');
  assert.equal(port.calls.apiauctions + port.calls.carfax + port.calls.ai, 0);
  assert.deepEqual(port.calls.cap, []);
});

test('paid refresh with confirm and keys: one call per source, cost attributed; spend cap stops it before the call', async () => {
  const a = setup({ status: { apiauctions: true, carfax: true } });
  const out = await a.svc.create(EXPERT, body({ refresh: { apiauctions: true, carfax: true }, confirm_spend: true }));
  assert.equal(out.body.estimate_cents, 101);
  await a.runner.idle();
  const r = await a.svc.get(EXPERT, out.body.id);
  assert.equal(a.port.calls.apiauctions, 1);
  assert.equal(a.port.calls.carfax, 1);
  assert.equal(r.modules['collect.carfax'].cost_cents, 100);
  assert.equal(r.modules['collect.carfax'].reused, false);
  assert.equal(r.spend_cents, 101);
  assert.equal(r.results['collect.carfax'].pdf_url, `/api/carfax/${VIN}/pdf`);

  const b = setup({ status: { apiauctions: true, carfax: true }, capReached: true });
  const out2 = await b.svc.create(EXPERT, body({ refresh: { carfax: true }, confirm_spend: true }));
  await b.runner.idle();
  const r2 = await b.svc.get(EXPERT, out2.body.id);
  assert.equal(r2.modules['collect.carfax'].status, 'failed');
  assert.equal(r2.modules['collect.carfax'].reason, 'spend_cap');
  assert.equal(b.port.calls.carfax, 0, 'no call past the cap');
  assert.equal(r2.modules['price.resale'].status, 'done', 'the free part still runs');
});

test('AI refresh on a VIN already assessed: the immutable decision is reused, nothing new is bought', async () => {
  const { svc, runner, port } = setup({ status: { ai: true }, aiConflict: true, aiHeld: null });
  port.aiLatest = (() => { let n = 0; return async () => (n++ === 0 ? null : { id: 3, status: 'done', verdict: 'no_guarantee', finishedAt: new Date(), createdAt: new Date() }); })();
  const out = await svc.create(EXPERT, body({ refresh: { ai_guarantee: true }, confirm_spend: true }));
  await runner.idle();
  const r = await svc.get(EXPERT, out.body.id);
  assert.equal(r.modules['ai.guarantee'].status, 'done');
  assert.equal(r.modules['ai.guarantee'].reused, true);
  assert.equal(r.results['ai.guarantee'].assessment.id, 3);
});

// ------------------------------------------------------------------------------------------------------------ idempotency, limits
test('idempotency: the same request within 10 min returns the same id (200, reused); 3 active per user then 429', async () => {
  const store = memStore();
  // keep the rows queued: a runner that never runs
  const quiet = new ReportsService(store, stubPort({}), { enqueue() {}, recover: async () => 0 });
  const a = await quiet.create(EXPERT, body());
  const b = await quiet.create(EXPERT, body());
  assert.equal(b.httpStatus, 200);
  assert.equal(b.body.reused, true);
  assert.equal(b.body.id, a.body.id);
  const c = await quiet.create(EXPERT2, body());
  assert.notEqual(c.body.id, a.body.id, 'idempotency is per creator');
  await quiet.create(EXPERT, body({ repair_usd: 1 }));
  await quiet.create(EXPERT, body({ repair_usd: 2 }));
  await assert.rejects(() => quiet.create(EXPERT, body({ repair_usd: 3 })), (e) => e.getStatus() === 429 && e.getResponse().params.reason === 'too_many_reports');
});

// ------------------------------------------------------------------------------------------------------------ access, cancel
test('visibility: creator and admin see a report; another expert gets 404', async () => {
  const { svc, runner } = setup({});
  const out = await svc.create(EXPERT, body());
  await runner.idle();
  await assert.rejects(() => svc.get(EXPERT2, out.body.id), (e) => e.getStatus() === 404);
  assert.equal((await svc.get(ADMIN, out.body.id)).id, out.body.id);
  const mine = await svc.list(EXPERT2, {});
  assert.equal(mine.total, 0);
  const all = await svc.list(ADMIN, { mine: '0' });
  assert.equal(all.total, 1);
  const notAll = await svc.list(EXPERT2, { mine: '0' });
  assert.equal(notAll.total, 0, 'mine=0 is admin only');
});

test('D7: dealer results are stored masked at the creator role (no staff login below admin)', async () => {
  const e = setup({});
  const o1 = await e.svc.create(EXPERT, body());
  await e.runner.idle();
  const r1 = await e.svc.get(ADMIN, o1.body.id);
  assert.ok(r1.results['dealers.buyers'].items.length);
  assert.ok(r1.results['dealers.buyers'].items.every((d) => !('manager_login' in d)), 'an admin opening an expert report sees no staff logins');
  assert.equal(r1.results['dealers.buyers'].items[0].name, 'Dealer One', 'names are shown to every role');
  const a = setup({});
  const o2 = await a.svc.create(ADMIN, body());
  await a.runner.idle();
  const r2 = await a.svc.get(ADMIN, o2.body.id);
  assert.equal(r2.results['dealers.buyers'].items[0].manager_login, 'staff.one');
  assert.deepEqual(stripManagers({ a: [{ manager_login: 'x', b: 1 }] }), { a: [{ b: 1 }] });
});

test('cancel: a queued report ends cancelled; a finished one is 409 already_finished', async () => {
  const store = memStore();
  const quiet = new ReportsService(store, stubPort({}), { enqueue() {}, cancelLocal() { return true; }, recover: async () => 0 });
  const a = await quiet.create(EXPERT, body());
  const c = await quiet.cancel(EXPERT, a.body.id);
  assert.equal(c.status, 'cancelled');
  const r = await quiet.get(EXPERT, a.body.id);
  assert.equal(r.status, 'cancelled');
  assert.ok(Object.values(r.modules).every((m) => m.status === 'skipped' && m.reason === 'cancelled'));
  await assert.rejects(() => quiet.cancel(EXPERT, a.body.id), (e) => e.getStatus() === 409 && e.getResponse().params.reason === 'already_finished');
});

test('cancel while running: modules not started end skipped(cancelled), the report ends cancelled', async () => {
  const { svc, runner, port } = setup({});
  let release;
  const gate = new Promise((r) => { release = r; });
  const orig = port.gateway;
  port.gateway = async (...a) => { await gate; return orig(...a); };
  const out = await svc.create(EXPERT, body());
  await new Promise((r) => setTimeout(r, 30));
  const c = await svc.cancel(EXPERT, out.body.id);
  assert.equal(c.status, 'running');
  release();
  await runner.idle();
  const r = await svc.get(EXPERT, out.body.id);
  assert.equal(r.status, 'cancelled');
  assert.equal(r.modules['price.resale'].reason, 'cancelled');
});

test('restart recovery: a report left running ends partial with failed(interrupted) modules; nothing is re-run', async () => {
  const store = memStore();
  const port = stubPort({});
  const req = parseReportRequest(body());
  const ms = {};
  for (const m of req.modules) ms[m] = initialState(m);
  ms['facts.vehicle'] = { ...ms['facts.vehicle'], status: 'done' };
  ms['collect.carfax'] = { ...ms['collect.carfax'], status: 'running' };
  const row = await store.insert({ vin: VIN, created_by_id: 7, created_by: EXPERT.email, created_role: 'expert', modules: req.modules, params: req.params, idem_key: 'k', status: 'running', module_state: ms, as_of: req.params.as_of });
  const runner = new ReportRunner(store, port);
  assert.equal(await runner.recover(), 1);
  const r = await store.get(row.id);
  assert.equal(r.status, 'partial');
  assert.equal(r.module_state['collect.carfax'].status, 'failed');
  assert.equal(r.module_state['collect.carfax'].reason, 'interrupted');
  assert.equal(port.calls.carfax, 0);
});

test('models down: price, market and dealer modules fail or skip with a reason; facts still done', async () => {
  const { svc, runner } = setup({ gatewayDown: true });
  const out = await svc.create(EXPERT, body());
  await runner.idle();
  const r = await svc.get(EXPERT, out.body.id);
  assert.equal(r.modules['facts.vehicle'].status, 'done');
  assert.equal(r.modules['price.resale'].status, 'failed');
  assert.equal(r.modules['price.resale'].reason, 'models_unavailable');
  assert.equal(r.modules['dealers.buyers'].reason, 'no_profile');
  assert.equal(r.status, 'partial');
});

test('estimate: what each paid module would do, the cost and the remaining cap; no side effects', async () => {
  const { svc, port } = setup({ status: { carfax: true } });
  const e = await svc.estimate(EXPERT, body({ refresh: { carfax: true, apiauctions: true } }));
  assert.equal(e.modules['collect.carfax'].will, 'paid_call');
  assert.equal(e.modules['collect.apiauctions'].will, 'not_configured');
  assert.equal(e.modules['ai.guarantee'].will, 'skip_no_recent_data');
  assert.equal(e.estimate_cents, 100);
  assert.equal(e.spend_remaining_usd, 48.2);
  assert.equal(port.calls.carfax, 0);
});

test('summary and status helpers', () => {
  assert.equal(finalStatus({ a: { status: 'done' } }, false), 'done');
  assert.equal(finalStatus({ a: { status: 'done' }, b: { status: 'skipped' } }, false), 'partial');
  assert.equal(finalStatus({ a: { status: 'failed' } }, false), 'failed');
  assert.equal(finalStatus({ a: { status: 'done' } }, true), 'cancelled');
  const s = buildSummary({}, { 'price.resale': { status: 'failed' } }, { repair_usd: null });
  assert.equal(s.resale, null, 'missing parts are null, never guessed');
});

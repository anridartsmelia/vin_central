'use strict';
// Shared stubs of the report tests (a copy of the ones in unit.test.js, which keeps its own): an in-memory store and every provider
// stubbed at the client boundary. No network, no spend.
const crypto = require('crypto');
const path = require('path');
const { ForbiddenException, ConflictException } = require('@nestjs/common');
const dist = (p) => require(path.join(__dirname, '..', '..', '..', 'dist', p));
const VIN = '4T1BF1FK2EU336816';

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
    // statistical mode's block (vinprice/statistical.py) only when a test asks for it: older labs send none
    ...(o.statistical !== undefined ? { statistical: o.statistical } : {}),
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


module.exports = { memStore, stubPort, VIN, dist };

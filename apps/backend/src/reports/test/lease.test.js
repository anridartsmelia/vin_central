'use strict';
// Re-probe fixes of the report runner, with the in-memory store (no database, no network, no spend):
//   (a) lease-based recovery: a replica that boots ends only reports whose holder stopped renewing its lease; another live replica's
//       running report is left alone; a paid step is never repeated; a holder whose row was ended elsewhere stops and writes nothing;
//   (d) a cancel stops a FREE module that is waiting for its answer inside a stage; a PAID module in flight finishes and is booked.
//   node --test src/reports/test/lease.test.js      (needs `nest build` first)
process.env.REPORT_CANCEL_POLL_MS = '200';
require('reflect-metadata');
const test = require('node:test');
const assert = require('node:assert/strict');
const { memStore, stubPort, VIN, dist } = require('./stubs');
const { ReportRunner } = dist('reports/report-runner');
const { ReportsService } = dist('reports/reports.service');
const { MODULE_IDS } = dist('reports/report-catalog');
const { withCityEn, withReasonPair } = dist('reports/report-dealers');
const { buildSummary } = dist('reports/report-summary');

const EXPERT = { id: 7, email: 'expert@test.invalid', role: 'expert', name: null };
const ALL = MODULE_IDS.filter((m) => m !== 'price.methods');
const body = (extra = {}) => ({ vin: VIN, modules: ALL, lang: 'en', ...extra });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** memStore plus the lease columns, with the same rules as ReportStore (report-store.ts). `clock` lets a test age a lease. */
function leaseStore() {
  const s = memStore();
  const clock = { skewMs: 0 };
  const now = () => Date.now() + clock.skewMs;
  const leaseAt = (r) => Date.parse(r.heartbeat_at ?? r.started_at ?? r.created_at);
  const active = (r) => ['queued', 'running'].includes(r.status);
  s.clock = clock;
  s.unfinished = async (leaseSeconds) =>
    JSON.parse(JSON.stringify([...s.rows.values()].filter((r) => active(r) && leaseAt(r) < now() - leaseSeconds * 1000)));
  s.heartbeat = async (runnerId, ids) => {
    const out = [];
    for (const id of ids) {
      const r = s.rows.get(id);
      if (!r || !active(r)) continue;
      r.runner_id = runnerId;
      r.heartbeat_at = new Date(now()).toISOString();
      out.push(id);
    }
    return out;
  };
  s.patchIfStale = async (id, leaseSeconds, p) => {
    const r = s.rows.get(id);
    if (!r || !active(r) || !(leaseAt(r) < now() - leaseSeconds * 1000)) return false;
    await s.patch(id, p);
    return true;
  };
  return s;
}

test('(a) a booting replica leaves another replica\'s running report alone; it ends one whose lease expired', async () => {
  const store = leaseStore();
  // replica A: the stage-3 gateway calls hang, so the report stays running
  const portA = stubPort({});
  const hung = [];
  const answer = portA.gateway;
  portA.gateway = (routeId, ...rest) => (String(routeId).startsWith('lab.') ? new Promise((_res, rej) => hung.push(rej)) : answer(routeId, ...rest));
  const runnerA = new ReportRunner(store, portA);
  const svcA = new ReportsService(store, portA, runnerA);
  const out = await svcA.create(EXPERT, body());
  // Wait for the scenario this test is about: stage 3 hangs (a lab.* call is pending) after stages 1-2 are stored. Waiting only for
  // 'running' acted before any module had finished, and recovery then rightly called the report 'failed' (nothing done), not 'partial'.
  const doneStored = async () => Object.values((await store.get(out.body.id)).module_state || {}).some((m) => m.status === 'done');
  for (let i = 0; i < 200 && (hung.length === 0 || !(await doneStored())); i++) await sleep(10);
  assert.ok(hung.length > 0 && (await doneStored()), 'stage 3 is hanging and earlier modules are stored');
  await runnerA.heartbeat();
  assert.equal(store.rows.get(out.body.id).runner_id, runnerA.runnerId, 'A holds the lease');

  // replica B boots: recovery finds nothing to end (A's lease is fresh)
  const portB = stubPort({});
  const runnerB = new ReportRunner(store, portB);
  assert.equal(await runnerB.recover(), 0);
  assert.equal((await store.get(out.body.id)).status, 'running', 'A\'s report is still running');

  // A dies (stops renewing); 2 lease periods later B's sweep ends it: partial, unfinished modules failed(interrupted), nothing re-run
  store.clock.skewMs = 2 * runnerB.leaseSeconds * 1000;
  assert.equal(await runnerB.recover(), 1);
  const r = await store.get(out.body.id);
  assert.equal(r.status, 'partial');
  assert.ok(Object.values(r.module_state).some((m) => m.status === 'failed' && m.reason === 'interrupted'));
  assert.equal(portB.calls.carfax + portB.calls.apiauctions + portB.calls.ai, 0, 'no paid step is repeated by recovery');
  assert.equal(portB.calls.gateway.length, 0, 'recovery calls nothing');

  // A comes back (it was only cut off from the database): its renewal finds the row ended, it stops and writes nothing over it
  const before = JSON.stringify(store.rows.get(out.body.id));
  await runnerA.heartbeat();
  for (const rej of hung.splice(0)) rej(new Error('gone'));
  await runnerA.idle(10_000);
  assert.equal(JSON.stringify(store.rows.get(out.body.id)), before, 'the recovered row is not overwritten by the old holder');
});

test('(a) a queued report waiting in a busy replica\'s memory keeps its lease too', async () => {
  const store = leaseStore();
  const port = stubPort({});
  const gate = [];
  const answer = port.gateway;
  port.gateway = (routeId, ...rest) => new Promise((res) => gate.push(() => res(answer(routeId, ...rest))));
  const runner = new ReportRunner(store, port);
  const svc = new ReportsService(store, port, runner);
  const ids = [];
  for (const v of ['4T1BF1FK2EU336816', '1HGCM82633A004352', 'JHMCM56557C404453']) ids.push((await svc.create(EXPERT, body({ vin: v }))).body.id);
  await sleep(20);
  assert.equal(runner.stats().queued, ids.length - runner.maxConcurrent, 'one report waits in memory');
  store.clock.skewMs = 10 * runner.leaseSeconds * 1000;
  await runner.heartbeat();
  const other = new ReportRunner(store, stubPort({}));
  assert.equal(await other.recover(), 0, 'every held report (running or queued in memory) was renewed');
  store.clock.skewMs = 0;
  // release everything: later calls answer at once
  port.gateway = answer;
  for (const g of gate.splice(0)) g();
  await runner.idle(20_000);
});

test('(d) cancel stops a free module waiting for its answer within the stage, in about the poll time', async () => {
  const store = leaseStore();
  const port = stubPort({});
  port.gateway = () => new Promise(() => {}); // facts.vehicle (vin.answer) never answers
  const runner = new ReportRunner(store, port);
  const svc = new ReportsService(store, port, runner);
  const out = await svc.create(EXPERT, body());
  await sleep(50);
  const t0 = Date.now();
  await svc.cancel(EXPERT, out.body.id);
  await runner.idle(5000);
  const ms = Date.now() - t0;
  const r = await store.get(out.body.id);
  assert.equal(r.status, 'cancelled');
  assert.equal(r.module_state['facts.vehicle'].status, 'skipped');
  assert.equal(r.module_state['facts.vehicle'].reason, 'cancelled');
  assert.ok(ms < 2000, `stopped in ${ms} ms (a 150 s module time limit would otherwise apply)`);
});

test('(d) a paid module already started is not abandoned by a cancel: it finishes and is booked', async () => {
  const store = leaseStore();
  const port = stubPort({ status: { carfax: true } });
  let releaseCarfax;
  const carfaxGate = new Promise((r) => { releaseCarfax = r; });
  const orig = port.carfaxCollect;
  port.carfaxCollect = async (...a) => { await carfaxGate; return orig(...a); };
  const runner = new ReportRunner(store, port);
  const svc = new ReportsService(store, port, runner);
  const out = await svc.create(EXPERT, body({ refresh: { carfax: true }, confirm_spend: true }));
  for (let i = 0; i < 200 && (await store.get(out.body.id)).module_state['collect.carfax']?.status !== 'running'; i++) await sleep(10);
  assert.equal((await store.get(out.body.id)).module_state['collect.carfax'].status, 'running');
  await svc.cancel(EXPERT, out.body.id);
  await sleep(600); // three poll periods: a free module would have been stopped by now
  assert.equal((await store.get(out.body.id)).module_state['collect.carfax'].status, 'running', 'the paid call is still running');
  releaseCarfax();
  await runner.idle(10_000);
  const r = await store.get(out.body.id);
  assert.equal(r.status, 'cancelled');
  assert.equal(port.calls.carfax, 1);
  assert.notEqual(r.module_state['collect.carfax'].reason, 'cancelled', 'the paid step ran to its end');
});

test('(e) the dealer "Why" is sent in both languages on every row and in the summary', () => {
  const v = withCityEn({ items: [{ dealer_id: 'GE1', city: 'თბილისი', reason_en: 'Bought 4 Camrys this year', reason_ka: 'ამ წელს 4 Camry იყიდა' }, { dealer_id: 'GE2', reason_en: 'x', reason_ka: '' }] });
  assert.equal(v.items[0].reason_en, 'Bought 4 Camrys this year');
  assert.equal(v.items[0].reason_ka, 'ამ წელს 4 Camry იყიდა');
  assert.equal(v.items[0].city_en, 'Tbilisi');
  assert.equal(v.items[1].reason_ka, null, 'an empty sentence is null, so the web app composes the line in the reader\'s language');
  assert.deepEqual(withReasonPair({ a: 1 }), { a: 1, reason_en: null, reason_ka: null });
  const states = { 'dealers.buyers': { status: 'done' } };
  const s = buildSummary({ 'dealers.buyers': { items: [{ dealer_id: 'GE1', name: 'n', city: 'c', score: 9, reason_en: 'why', reason_ka: 'რატომ' }] } }, states, {});
  assert.equal(s.top_dealers[0].reason_en, 'why');
  assert.equal(s.top_dealers[0].reason_ka, 'რატომ');
});

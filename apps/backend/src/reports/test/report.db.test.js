'use strict';
/* The Full VIN report against a database (LEFT TO FIX item 8). HOST ONLY, SCRATCH DATABASE ONLY (REPORT_DB, a copy of vin_central_stage:
   tools/ci/P2.4.sh or ~/platform/scratch/fx-backend/mkscratch.sh). Every paid provider is a STUB that books a synthetic spend_events
   row in the scratch database: no network, no real spend.
     A  spend-cap exhaustion with the REAL SettingsService.assertWithinCap over spend_events / app_settings: the per-user allowance
        lets one CarFax through and stops the next one before the call (module failed spend_cap, free part still done); the shared
        monthly cap stops CarFax (100 c) while a 1 c lookup still fits.
     B  restart mid-run with the REAL ReportStore (ops.vin_report): a report whose paid CarFax step is done and booked is left running
        by a process that "dies"; a new process recovers it (partial, unfinished modules failed(interrupted), the CarFax state and
        its cost kept) and no paid step is called again; a re-run with the default reuse picks the bought report up (no second call).
     REPORT_DB=fxbe_scratch node --test src/reports/test/report.db.test.js */
require('reflect-metadata');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { passwordFor, HOST, PORT } = require(path.join(__dirname, '..', '..', 'platform-db', 'test', 'helpers'));
const { memStore, stubPort, VIN, dist } = require('./stubs');

const { DataSource } = require('typeorm');
const { AppSetting } = dist('entities/app-setting.entity');
const { SpendEvent } = dist('entities/spend-event.entity');
const { SettingsService } = dist('settings/settings.service');
const { ReportRunner } = dist('reports/report-runner');
const { ReportsService } = dist('reports/reports.service');
const { ReportStore } = dist('reports/report-store');
const { MODULE_IDS } = dist('reports/report-catalog');

const DB = process.env.REPORT_DB;
const TAG = 'fxbe-report-db';
const USER_A = { id: 990001, email: `${TAG}-a@test.invalid`, role: 'admin', name: null };
const USER_B = { id: 990002, email: `${TAG}-b@test.invalid`, role: 'admin', name: null };
const ALL = MODULE_IDS.filter((m) => m !== 'price.methods');
const body = (extra = {}) => ({ vin: VIN, modules: ALL, lang: 'en', ...extra });

let ds;
let settings;
const hung = []; // the gateway calls of the dying process in B (rejected at the end so the file always exits)
let capBefore;
const q = (sql, params) => ds.query(sql, params);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A port whose paid steps go through the real cap and book a synthetic spend row; nothing leaves the host. */
function dbPort(o = {}) {
  const port = stubPort({ status: { apiauctions: true, carfax: true }, ...o });
  port.assertWithinCap = async (source, email) => { port.calls.cap.push(source); await settings.assertWithinCap(source, email); };
  port.carfaxCollect = async (vin, email) => {
    port.calls.carfax++;
    await settings.recordSpend('carfax', vin, undefined, email);
    port._carfax = { id: 9, status: 'Success', fetchedAt: new Date() };
  };
  port.carfaxStored = async () => ({ success: port._carfax ?? null, last: port._carfax ?? null });
  port.apiauctionsCollect = async (vin, email) => { port.calls.apiauctions++; await settings.recordSpend('apiauctions', vin, undefined, email); };
  port.spendCents = async (vin, email, since, source) => {
    const r = await q('SELECT COALESCE(SUM(cost_cents), 0)::int AS c FROM spend_events WHERE vin = $1 AND user_email = $2 AND source = $3 AND created_at >= $4', [vin, email, source, since]);
    return r[0].c;
  };
  return port;
}
const setCap = (cap) => q(`INSERT INTO app_settings (key, value, updated_at) VALUES ('spendCap', $1::jsonb, now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify(cap)]);
const wipe = async () => {
  await q(`DELETE FROM spend_events WHERE user_email LIKE $1`, [`${TAG}%`]);
  await q(`DELETE FROM ops.vin_report WHERE created_by LIKE $1`, [`${TAG}%`]);
};

test.before(async () => {
  assert.ok(DB && /^[a-z0-9_]+$/.test(DB) && DB !== 'vin_central_stage' && DB !== 'vin_central_demo' && DB !== 'vin_central',
    'REPORT_DB must name a scratch database, never the stage, demo or live one');
  ds = new DataSource({ type: 'postgres', url: `postgres://vin_core:${encodeURIComponent(passwordFor('vin_core'))}@${HOST}:${PORT}/${DB}`, entities: [AppSetting, SpendEvent] });
  await ds.initialize();
  settings = new SettingsService(ds.getRepository(AppSetting), ds.getRepository(SpendEvent));
  capBefore = (await q(`SELECT value FROM app_settings WHERE key = 'spendCap'`))[0]?.value ?? null;
  await wipe();
});

test.after(async () => {
  for (const rej of hung) rej(new Error('process killed'));
  await sleep(200);
  if (!ds) return;
  await wipe();
  if (capBefore) await setCap(capBefore);
  else await q(`DELETE FROM app_settings WHERE key = 'spendCap'`);
  await ds.destroy();
});

test('A: spend-cap exhaustion over the real cap: one CarFax fits the allowance, the next is stopped before the call', async () => {
  const total = (await settings.spendThisMonth()).totalCents;
  await setCap({ enabled: true, monthlyUsd: Math.ceil((total + 10_000) / 100), perUserMonthlyUsd: 1.5 });

  const port = dbPort();
  const store = memStore();
  const runner = new ReportRunner(store, port);
  const svc = new ReportsService(store, port, runner);

  const first = await svc.create(USER_A, body({ refresh: { carfax: true }, confirm_spend: true }));
  await runner.idle();
  const r1 = await svc.get(USER_A, first.body.id);
  assert.equal(r1.modules['collect.carfax'].status, 'done');
  assert.equal(r1.modules['collect.carfax'].cost_cents, 100, 'the booked cost is attributed to the step');
  assert.equal(port.calls.carfax, 1);
  assert.equal(await settings.spentByUserThisMonth(USER_A.email), 100);

  const second = await svc.create(USER_A, body({ refresh: { carfax: true, apiauctions: true }, confirm_spend: true }));
  assert.notEqual(second.body.id, first.body.id, 'a different request is a new report');
  await runner.idle();
  const r2 = await svc.get(USER_A, second.body.id);
  assert.equal(r2.modules['collect.carfax'].status, 'failed');
  assert.equal(r2.modules['collect.carfax'].reason, 'spend_cap');
  assert.equal(port.calls.carfax, 1, 'no CarFax call past the allowance');
  assert.equal(r2.modules['collect.apiauctions'].status, 'done', 'a 1 c lookup still fits the $1.50 allowance (100 + 1 <= 150)');
  assert.equal(r2.modules['price.resale'].status, 'done', 'the free part still runs');
  assert.equal(await settings.spentByUserThisMonth(USER_A.email), 101);

  // the SHARED monthly cap: 50 c left in the month for everybody -> CarFax (100 c) is refused, apiauctions (1 c) fits
  const now = (await settings.spendThisMonth()).totalCents;
  await setCap({ enabled: true, monthlyUsd: (now + 50) / 100, perUserMonthlyUsd: 1000 });
  await assert.rejects(() => settings.assertWithinCap('carfax', USER_B.email), /Monthly spend cap reached/);
  await settings.assertWithinCap('apiauctions', USER_B.email);
  const portB = dbPort();
  const storeB = memStore();
  const runnerB = new ReportRunner(storeB, portB);
  const svcB = new ReportsService(storeB, portB, runnerB);
  const third = await svcB.create(USER_B, body({ refresh: { carfax: true }, confirm_spend: true }));
  await runnerB.idle();
  const r3 = await svcB.get(USER_B, third.body.id);
  assert.equal(r3.modules['collect.carfax'].reason, 'spend_cap');
  assert.equal(portB.calls.carfax, 0);
  assert.equal(await settings.spentByUserThisMonth(USER_B.email), 0, 'nothing booked for the refused call');
});

test('B: restart mid-run with the real store: recovered as partial, the bought CarFax kept, no paid step repeated', async () => {
  const total = (await settings.spendThisMonth()).totalCents;
  await setCap({ enabled: true, monthlyUsd: Math.ceil((total + 10_000) / 100), perUserMonthlyUsd: 100 });
  const store = new ReportStore(ds);

  // process 1: CarFax is bought in stage 2, then every gateway call (stage 3) hangs: the process "dies" with the report running
  const port1 = dbPort();
  let dead = false;
  const answer = port1.gateway;
  // stage 1 (the car profile and answer) answers; the stage-3 price engine and market calls (lab.*) never do
  port1.gateway = (routeId, ...rest) => {
    if (dead) return Promise.reject(new Error('process killed'));
    return !String(routeId).startsWith('lab.') ? answer(routeId, ...rest) : new Promise((_res, rej) => hung.push(rej));
  };
  // the dying process: once dead, its store writes nothing (a killed process writes nothing either)
  const store1 = new Proxy(store, {
    get(t, k) {
      const v = t[k];
      if (typeof v !== 'function') return v;
      return (...a) => (dead ? (k === 'get' || k === 'unfinished' ? v.apply(t, a) : Promise.resolve(null)) : v.apply(t, a));
    },
  });
  const runner1 = new ReportRunner(store1, port1);
  const svc1 = new ReportsService(store1, port1, runner1);
  const out = await svc1.create(USER_B, body({ refresh: { carfax: true }, confirm_spend: true }));
  let row;
  for (let i = 0; i < 100; i++) {
    row = await store.get(out.body.id);
    if (row.module_state?.['collect.carfax']?.status === 'done') break;
    await sleep(100);
  }
  assert.equal(row.status, 'running', `the report is mid-run (${row.status}, carfax ${JSON.stringify(row.module_state?.['collect.carfax'])})`);
  assert.equal(row.module_state['collect.carfax'].status, 'done', JSON.stringify(row.module_state));
  assert.equal(row.module_state['collect.carfax'].status, 'done');
  assert.equal(port1.calls.carfax, 1);
  const spendRows = async () => (await q('SELECT count(*)::int AS n FROM spend_events WHERE user_email = $1 AND source = $2', [USER_B.email, 'carfax']))[0].n;
  assert.equal(await spendRows(), 1);
  // re-probe MAJOR: another replica booting while process 1 is alive leaves its running report alone (lease, ops/0201)
  await runner1.heartbeat();
  const leased = await q('SELECT runner_id, heartbeat_at FROM ops.vin_report WHERE id = $1::uuid', [out.body.id]);
  assert.equal(leased[0].runner_id, runner1.runnerId, 'process 1 holds the lease');
  const bystander = new ReportRunner(store, dbPort());
  await bystander.recover();
  assert.equal((await store.get(out.body.id)).status, 'running', 'a live replica\'s report is not ended by another replica\'s recovery');
  dead = true;
  for (const rej of hung.splice(0)) rej(new Error('process killed'));
  await runner1.idle(5000).catch(() => undefined);

  // process 2 boots: recover() ends the report; nothing is called again
  const port2 = dbPort();
  port2._carfax = port1._carfax;
  const runner2 = new ReportRunner(store, port2);
  // process 1 is dead and renews nothing: once its lease is past (0 s here instead of waiting 90 s) recovery ends the report
  const n = await runner2.recover({ leaseSeconds: 0 });
  assert.ok(n >= 1);
  const rec = await store.get(out.body.id);
  assert.equal(rec.status, 'partial');
  assert.equal(rec.module_state['collect.carfax'].status, 'done', 'the bought step keeps its state');
  assert.equal(rec.module_state['collect.carfax'].cost_cents, 100);
  assert.equal(rec.spend_cents, 100);
  const interrupted = Object.entries(rec.module_state).filter(([, s]) => s.status === 'failed' && s.reason === 'interrupted').map(([m]) => m);
  assert.ok(interrupted.length > 0, 'the unfinished modules are failed(interrupted)');
  assert.ok(rec.finished_at, 'finished');
  await runner2.idle();
  assert.equal(port2.calls.carfax + port2.calls.apiauctions + port2.calls.ai, 0, 'no paid step is repeated by the new process');
  assert.equal(await spendRows(), 1, 'no second spend row');

  // a re-run with the default reuse (no refresh) picks up the bought CarFax report: still one call, one spend row
  const svc2 = new ReportsService(store, port2, runner2);
  const again = await svc2.create(USER_B, body());
  await runner2.idle();
  const r = await store.get(again.body.id);
  assert.equal(r.module_state['collect.carfax'].status, 'done');
  assert.equal(r.module_state['collect.carfax'].reused, true);
  assert.equal(port2.calls.carfax, 0);
  assert.equal(await spendRows(), 1);
});

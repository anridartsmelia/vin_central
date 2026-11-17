'use strict';
// Security finding 'price.* job status is readable by any signed-in user via sequential ids': owner-only since 2026-10-21.
//   node --test src/workers/test/job-access.test.js      (needs `nest build` first)
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const ja = require(path.join(__dirname, '..', '..', '..', 'dist', 'workers', 'job-access'));
const { JobsApiService, priceJobVin } = require(path.join(__dirname, '..', '..', '..', 'dist', 'workers', 'jobs-api.service'));

const expert = { id: 3, email: 'Expert@Demo.test', role: 'expert', name: null };
const admin = { id: 1, email: 'admin@demo.test', role: 'admin', name: null };
const VIN_READ = '4T1BF1FK5CU000001';

function svcWith(rows, auditRows = []) {
  const audited = [];
  const ds = {
    query: async (sql, args) => {
      if (/FROM ops.v_jobs_detail WHERE public_id/.test(sql)) return rows[args[0]] ? [rows[args[0]]] : [];
      if (/FROM ops.audit_log/.test(sql)) return auditRows.some((a) => a.vin === args[0] && a.actor === args[1]) ? [{ '?column?': 1 }] : [];
      return [];
    },
  };
  const audit = { record: async (e) => { audited.push(e); return true; } };
  return { svc: new JobsApiService(ds, audit), audited };
}
const row = (id, kind, requested_by = 'first@demo.test', vin = '1HGCM82633A000000') => ({
  public_id: id, origin: 'platform', id: id.slice(1), kind, queue: 'price', status: 'succeeded', attempts: 1, max_attempts: 3,
  requested_by, message: null, args: { inputs: { car: { vin } } }, progress: null, created_at: new Date(), started_at: new Date(), finished_at: new Date(),
});

test('price jobs are owner-only: handed, requester, admin, or an audited read of the VIN; a walk is 404 then 429, audited', async () => {
  ja.resetJobAccess();
  const rows = {};
  for (let i = 1; i <= 40; i++) rows[`j${i}`] = row(`j${i}`, 'price.estimate');
  rows.j50 = row('j50', 'price.estimate', 'first@demo.test', VIN_READ.toLowerCase());
  rows.j99 = row('j99', 'scrape.myauto');
  const { svc, audited } = svcWith(rows, [{ vin: VIN_READ, actor: 'expert@demo.test' }]);
  ja.noteHanded('j1', 'expert@demo.test');
  for (let k = 0; k < 20; k++) assert.ok(await svc.get('j1', expert, 'r'), 'the handed job polls freely');
  assert.ok(await svc.get('j50', expert, 'r'), 'the user read this VIN (audited): the shared job of that VIN is readable');
  let read = 0;
  let notFound = 0;
  let limited = 0;
  for (let i = 2; i <= 40; i++) {
    try { await svc.get(`j${i}`, expert, 'r'); read++; } catch (e) { if (e.getStatus() === 404) notFound++; else if (e.getStatus() === 429) limited++; }
  }
  assert.equal(read, 0, 'no foreign price job is readable');
  assert.equal(notFound, 30);
  assert.equal(limited, 9, 'a walk is throttled with 429 after 30 misses');
  assert.ok(audited.length >= 1 && audited.every((a) => a.action === 'jobs.get' && a.outcome === 'denied' && a.resourceType === 'job'));
  // the admin and the requester are never limited
  for (let i = 2; i <= 40; i++) await svc.get(`j${i}`, admin, 'r');
  await svc.get('j5', { id: 9, email: 'first@demo.test', role: 'expert', name: null }, 'r');
  // a scrape job of someone else stays 404 for an expert
  ja.resetJobAccess();
  await assert.rejects(() => svc.get('j99', expert, 'r'), (e) => e.getStatus() === 404);
  assert.equal(priceJobVin({ args: null }), null);
  assert.equal(priceJobVin({ args: { inputs: { car: { vin: 'abc123def' } } } }), 'ABC123DEF');
});

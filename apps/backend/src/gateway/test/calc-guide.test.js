'use strict';
// Statistical mode (2026-10-26): the Learn page "How the numbers are calculated" reads the registry entry guide.calculations
// (demandlab/calculations.py) through the gateway route models.card, and the car page's statistical figures ride on the existing
// lab.vinprice answer. Neither needs a route of its own: these tests pin that, so a later policy change cannot silently cut the
// Learn page off for a role, or let a "statistical" query parameter split the price cache.
//   node --test src/gateway/test/calc-guide.test.js      (needs `nest build` first)
require('reflect-metadata');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const dist = (p) => require(path.join(__dirname, '..', '..', '..', 'dist', p));
const access = dist('gateway/access');
const table = dist('gateway/access.table.generated');
const svc = dist('gateway/gateway.service');

test('the calculations guide is a card: GET /m/models/guide.calculations matches models.card with its id', () => {
  const m = access.matchRoute('GET', '/m/models/guide.calculations');
  assert.ok(m && m.route, 'the guide path is routed');
  assert.equal(m.route.id, 'models.card');
  assert.deepEqual(m.params, { card_id: 'guide.calculations' });
  assert.equal(m.badParam, undefined);
  assert.equal(access.fillTemplate(m.route.legacy, m.params), '/api/models/guide.calculations');
});

test('every role may read the guide, and it is a light catalog route kept stale-on-error like the other cards', () => {
  const r = table.GATEWAY_ROUTES.find((x) => x.id === 'models.card');
  for (const role of ['expert', 'admin', 'superadmin']) assert.equal(access.mayCallRoute(r, role), true, role);
  assert.equal(access.mayCallRoute(r, undefined), false, 'not anonymous');
  assert.equal(r.cls, 'light');
  assert.equal(r.cache, 'stale_on_error');
  assert.equal(r.csrf, false);
});

test('the car page needs no new route: statistical figures come inside the lab.vinprice answer', () => {
  const r = access.matchRoute('GET', '/m/lab/vinprice');
  assert.equal(r.route.id, 'lab.vinprice');
  assert.equal(table.GATEWAY_ROUTES.filter((x) => /statistic/i.test(x.path) || /statistic/i.test(x.id)).length, 0);
  // the query passes untouched (only as_of is renamed): no mode parameter is added or removed on the way
  assert.deepEqual(svc.mapQuery('vin=4T1BF1FK2EU336816&lang=ka', r.route.asOf),
                   { query: 'vin=4T1BF1FK2EU336816&lang=ka', ...(r.route.asOf === 'none' ? {} : { asOf: undefined }) });
});

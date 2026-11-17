'use strict';
// LEFT TO FIX item 4: GET /api/health/ready shows component detail only to a direct loopback caller or a signed-in admin.
//   node --test src/health/test/ready-detail.test.js      (needs `nest build` first)
require('reflect-metadata');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const dist = (p) => require(path.join(__dirname, '..', '..', '..', 'dist', p));
const { isLoopbackDirect, seesReadyDetail } = dist('health/ready-detail');
const { HealthController } = dist('health/health.controller');

const req = (addr, headers = {}, user) => ({ socket: { remoteAddress: addr }, headers, user });

test('who sees the detail: direct loopback yes; proxied or remote no; admin and superadmin yes; expert no', () => {
  assert.equal(isLoopbackDirect(req('127.0.0.1')), true);
  assert.equal(isLoopbackDirect(req('::1')), true);
  assert.equal(isLoopbackDirect(req('::ffff:127.0.0.1')), true);
  assert.equal(isLoopbackDirect(req('127.0.0.1', { 'x-forwarded-for': '203.0.113.9' })), false, 'through nginx: not loopback');
  assert.equal(isLoopbackDirect(req('127.0.0.1', { 'x-real-ip': '203.0.113.9' })), false);
  assert.equal(isLoopbackDirect(req('10.36.0.20')), false);
  assert.equal(seesReadyDetail(req('10.36.0.20')), false);
  assert.equal(seesReadyDetail(req('10.36.0.20', {}, { role: 'expert' })), false);
  assert.equal(seesReadyDetail(req('10.36.0.20', {}, { role: 'admin' })), true);
  assert.equal(seesReadyDetail(req('127.0.0.1', { 'x-forwarded-for': '1.1.1.1' }, { role: 'superadmin' })), true);
});

test('the controller: anonymous remote caller gets {status} with the same HTTP status; loopback gets the booleans', async () => {
  const health = { ready: async () => ({ httpStatus: 503, body: { status: 'unavailable', db: false, migrations: false, models: true } }) };
  const c = new HealthController(health);
  const res = () => { const r = { code: 0, headers: {}, setHeader(k, v) { r.headers[k] = v; }, status(n) { r.code = n; return r; } }; return r; };
  const r1 = res();
  assert.deepEqual(await c.ready(req('127.0.0.1', { 'x-forwarded-for': '198.51.100.1' }), r1), { status: 'unavailable' });
  assert.equal(r1.code, 503);
  assert.equal(r1.headers['Cache-Control'], 'no-store');
  const r2 = res();
  assert.deepEqual(await c.ready(req('127.0.0.1'), r2), { status: 'unavailable', db: false, migrations: false, models: true });
  assert.equal(r2.code, 503);
  const r3 = res();
  assert.equal((await c.ready(req('10.0.0.5', {}, { role: 'admin' }), r3)).db, false, 'an admin sees the booleans');
});

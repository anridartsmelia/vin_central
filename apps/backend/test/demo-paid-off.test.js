/**
 * Unit tests for the per-provider paid switch (src/common/demo-paid-off.ts), against the compiled output.
 *
 *   npm test          (builds, then runs node --test)
 *
 * DEMO_PAID_OFF=true: scraping and worker-queue routes are always refused; a paid route is let through exactly when its
 * provider key is set; GET /api/collect/status reports each provider from key presence and never a key value.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const m = require('../dist/common/demo-paid-off');

const SCRAPE = [
  '/api/scrape/copart',
  '/api/scrape/iaai',
  '/api/autohelperbot/collect',
  '/api/myauto/collect',
  '/api/myauto/sync',
  '/api/myauto/ingest',
  '/api/import/copart',
  '/api/discovery/scan',
  '/api/workers/jobs',
  '/api/gathering/dead-letters/12/retry',
];
const NONE = { DEMO_PAID_OFF: 'true' };
const ALL = {
  DEMO_PAID_OFF: 'true',
  APIAUCTIONS_API_TOKEN: 'tok-value-1',
  CARFAX_USER: 'user-value-2',
  CARFAX_PASSWORD: 'pass-value-3',
  ANTHROPIC_API_KEY: 'ant-value-4',
};

test('paidOff reads DEMO_PAID_OFF', () => {
  assert.equal(m.paidOff({ DEMO_PAID_OFF: 'true' }), true);
  assert.equal(m.paidOff({ DEMO_PAID_OFF: ' TRUE ' }), true);
  assert.equal(m.paidOff({ DEMO_PAID_OFF: 'false' }), false);
  assert.equal(m.paidOff({}), false);
});

test('scrape and worker-queue routes are refused with or without keys', () => {
  for (const env of [NONE, ALL]) {
    for (const p of SCRAPE) {
      assert.equal(m.refusedWhenPaidOff('POST', p, env), true, `${p} must be refused`);
      assert.equal(m.refusedWhenPaidOff('POST', `${p}/?x=1`, env), true, `${p} with query/slash must be refused`);
    }
  }
});

test('reads are never refused', () => {
  for (const p of [...SCRAPE, '/api/collect/vin', '/api/carfax/collect']) {
    assert.equal(m.refusedWhenPaidOff('GET', p, NONE), false);
    assert.equal(m.refusedWhenPaidOff('HEAD', p, NONE), false);
  }
});

test('collect/submit and collect/vin pass exactly when APIAUCTIONS_API_TOKEN is set', () => {
  for (const p of ['/api/collect/submit', '/api/collect/vin', '/api/collect/vin?force=true']) {
    assert.equal(m.refusedWhenPaidOff('POST', p, NONE), true);
    assert.equal(m.refusedWhenPaidOff('POST', p, { ...NONE, APIAUCTIONS_API_TOKEN: '  ' }), true, 'blank is not set');
    assert.equal(m.refusedWhenPaidOff('POST', p, { ...NONE, APIAUCTIONS_API_TOKEN: 'x' }), false);
    assert.equal(m.refusedWhenPaidOff('POST', p, { ...NONE, CARFAX_USER: 'u', CARFAX_PASSWORD: 'p' }), true);
  }
});

test('carfax/collect passes exactly when CARFAX_USER and CARFAX_PASSWORD are set', () => {
  const p = '/api/carfax/collect';
  assert.equal(m.refusedWhenPaidOff('POST', p, NONE), true);
  assert.equal(m.refusedWhenPaidOff('POST', p, { ...NONE, CARFAX_USER: 'u' }), true);
  assert.equal(m.refusedWhenPaidOff('POST', p, { ...NONE, CARFAX_PASSWORD: 'p' }), true);
  assert.equal(m.refusedWhenPaidOff('POST', p, { ...NONE, APIAUCTIONS_API_TOKEN: 'x' }), true);
  assert.equal(m.refusedWhenPaidOff('POST', p, { ...NONE, CARFAX_USER: 'u', CARFAX_PASSWORD: 'p' }), false);
});

test('unrelated writes are not refused', () => {
  for (const p of ['/api/auth/login', '/api/ai/assess', '/api/collect', '/api/scrape', '/api/carfax/collect/x']) {
    assert.equal(m.refusedWhenPaidOff('POST', p, NONE), false, p);
  }
});

test('collectStatus: demo with every key', () => {
  const s = m.collectStatus(ALL);
  assert.deepEqual(s, {
    paid_off: false,
    demo_paid_off: true,
    scrapers: false,
    apiauctions: true,
    carfax: true,
    autohelperbot: false,
    ai: true,
  });
  const text = JSON.stringify(s);
  for (const v of ['tok-value-1', 'user-value-2', 'pass-value-3', 'ant-value-4']) assert.ok(!text.includes(v), 'no key value');
});

test('collectStatus: demo without keys', () => {
  assert.deepEqual(m.collectStatus(NONE), {
    paid_off: true,
    demo_paid_off: true,
    scrapers: false,
    apiauctions: false,
    carfax: false,
    autohelperbot: false,
    ai: false,
  });
});

test('collectStatus: ANTHROPIC_AUTH_TOKEN counts for ai; carfax needs both keys', () => {
  const s = m.collectStatus({ ...NONE, ANTHROPIC_AUTH_TOKEN: 'x', CARFAX_USER: 'u' });
  assert.equal(s.ai, true);
  assert.equal(s.carfax, false);
  assert.equal(s.paid_off, true);
});

test('collectStatus: a normal instance (no DEMO_PAID_OFF) keeps scrapers on', () => {
  const s = m.collectStatus({ APIAUCTIONS_API_TOKEN: 'x', CARFAX_USER: 'u', CARFAX_PASSWORD: 'p' });
  assert.equal(s.scrapers, true);
  assert.equal(s.autohelperbot, true);
  assert.equal(s.demo_paid_off, false);
  assert.equal(s.paid_off, false);
  assert.equal(m.scrapersOn({}), true);
  assert.equal(m.scrapersOn(NONE), false);
});

test('middleware: 503 provider_not_configured for a scrape, next() for a keyed paid route', () => {
  const saved = { ...process.env };
  try {
    Object.assign(process.env, { DEMO_PAID_OFF: 'true', APIAUCTIONS_API_TOKEN: 'x' });
    delete process.env.CARFAX_USER;
    delete process.env.CARFAX_PASSWORD;
    const mw = m.paidOffMiddleware();
    const call = (method, url) => {
      const out = { next: false, status: null, body: null };
      const res = { status(n) { out.status = n; return res; }, setHeader() {}, json(b) { out.body = b; } };
      mw({ method, originalUrl: url, rid: 'r1' }, res, () => { out.next = true; });
      return out;
    };
    const scrape = call('POST', '/api/scrape/copart');
    assert.equal(scrape.status, 503);
    assert.equal(scrape.body.code, 'provider_not_configured');
    assert.equal(call('POST', '/api/collect/submit').next, true);
    assert.equal(call('POST', '/api/carfax/collect').status, 503);
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});

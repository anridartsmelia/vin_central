'use strict';
// Gateway wiring tests, part 2: how requests flow under load and failure. The real gateway behind the real guards, tiny upstreams.
//   node --test src/gateway/test/flow.test.js      (needs `nest build` first)
const test = require('node:test');
const assert = require('node:assert/strict');
const { startUpstream, closedPort, bootApp, allTo, sleep, dist } = require('./helpers');

const { GATEWAY_ROUTES } = dist('gateway/access.table.generated');
const VIN = '4T1BF1FK2EU336816';
const rid = (r) => r.headers.get('x-request-id');

async function withApp(opts, fn) {
  const app = await bootApp(opts);
  try { return await fn(app); } finally { await app.close(); }
}
const slowEcho = (ms) => async (req, res, rec) => {
  if (req.url === '/readyz') return res.end('{"status":"ready"}');
  await sleep(ms);
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ url: rec.url }));
};

// ------------------------------------------------------------------------------------------------------------ concurrency
test('three requests in flight per user: the 4th and 5th wait a moment and are then refused with 429 concurrency_limited', async () => {
  const up = await startUpstream(slowEcho(700));
  await withApp({ routes: allTo(up.url), env: { GATEWAY_QUEUE_WAIT_MS: '300' } }, async (A) => {
    const a = await A.user('expert', 'a');
    const b = await A.user('expert', 'b');
    const t0 = Date.now();
    const five = Array.from({ length: 5 }, () => A.call('GET', '/api/m/lab/meta', { headers: a.bearer }));
    await sleep(100);
    const other = await A.call('GET', '/api/m/lab/series', { headers: b.bearer }); // another user is not held up
    assert.equal(other.status, 200, 'a second user has places of their own');
    const res = await Promise.all(five);
    const ok = res.filter((r) => r.status === 200).length;
    const refused = res.filter((r) => r.status === 429);
    assert.equal(ok, 3);
    assert.equal(refused.length, 2);
    for (const r of refused) {
      assert.equal(r.json.code, 'concurrency_limited');
      assert.equal(r.headers.get('retry-after'), '1');
      assert.equal(r.json.retry_after_s, 1);
      assert.equal(r.json.rid, rid(r));
      assert.deepEqual(r.json.params, { limit: 3 });
    }
    assert.ok(up.stats().peak <= 4, `peak ${up.stats().peak}: three of a, one of b`);
    assert.ok(up.calls().filter((c) => c.url.startsWith('/m/lab/meta')).length === 3, 'the refused ones never reached the upstream');
    assert.ok(Date.now() - t0 < 2000);
    // the places came back
    const again = await Promise.all(Array.from({ length: 3 }, () => A.call('GET', '/api/m/lab/meta', { headers: a.bearer })));
    assert.deepEqual(again.map((r) => r.status), [200, 200, 200]);
  });
  await up.close();
});

test('with a longer wait the 4th and 5th are queued and served, and the upstream never sees more than 3 at once', async () => {
  const up = await startUpstream(slowEcho(300));
  await withApp({ routes: allTo(up.url), env: { GATEWAY_QUEUE_WAIT_MS: '3000' } }, async (A) => {
    const a = await A.user('expert');
    const t0 = Date.now();
    const res = await Promise.all(Array.from({ length: 5 }, () => A.call('GET', '/api/m/lab/meta', { headers: a.bearer })));
    assert.deepEqual(res.map((r) => r.status), [200, 200, 200, 200, 200]);
    assert.equal(up.stats().peak, 3, 'exactly 3 in flight at the upstream');
    assert.ok(Date.now() - t0 >= 550, 'two waves');
  });
  await up.close();
});

test('an upstream cap protects the old services: more callers than places wait, then get 503 busy with Retry-After', async () => {
  const up = await startUpstream(slowEcho(600));
  const routes = allTo(up.url, 'platform', { max_in_flight: 2 });
  await withApp({ routes, env: { GATEWAY_QUEUE_WAIT_MS: '200' } }, async (A) => {
    const users = [await A.user('expert'), await A.user('expert'), await A.user('expert')];
    const res = await Promise.all(users.map((u) => A.call('GET', '/api/m/lab/meta', { headers: u.bearer })));
    assert.deepEqual(res.map((r) => r.status).sort(), [200, 200, 503]);
    const busy = res.find((r) => r.status === 503);
    assert.equal(busy.json.code, 'busy');
    assert.equal(busy.headers.get('retry-after'), '2');
    assert.equal(up.stats().peak, 2);
    // and the user place of the refused request was given back
    const u = users[2];
    assert.equal((await A.call('GET', '/api/m/lab/meta', { headers: u.bearer })).status, 200);
  });
  await up.close();
  const up2 = await startUpstream(slowEcho(300));
  await withApp({ routes: allTo(up2.url, 'platform', { max_in_flight: 2 }), env: { GATEWAY_QUEUE_WAIT_MS: '3000' } }, async (A) => {
    const users = await Promise.all([A.user('expert'), A.user('expert'), A.user('expert'), A.user('expert')]);
    const res = await Promise.all(users.map((u) => A.call('GET', '/api/m/lab/meta', { headers: u.bearer })));
    assert.deepEqual(res.map((r) => r.status), [200, 200, 200, 200]);
    assert.equal(up2.stats().peak, 2, 'the cap holds with queueing');
  });
  await up2.close();
});

test('a browser that goes away frees its places and the upstream request is dropped', async () => {
  const up = await startUpstream(slowEcho(2500));
  await withApp({ routes: allTo(up.url), env: { GATEWAY_QUEUE_WAIT_MS: '100' } }, async (A) => {
    const a = await A.user('expert');
    const gone = Array.from({ length: 3 }, () => A.raw('GET', '/api/m/lab/meta', a.bearer, undefined, { abortAfterMs: 150 }));
    await Promise.all(gone);
    await sleep(300);
    assert.equal(up.stats().cur, 0, 'the upstream sees its connections closed');
    assert.ok(up.closed.filter((c) => !c.finished).length >= 3, 'the three requests were abandoned, not finished');
    const t0 = Date.now();
    const fast = await A.call('GET', '/api/m/lab/series?delay_ms=0', { headers: a.bearer });
    // the upstream is slow (2.5 s) for this too; what matters is that it was ADMITTED, i.e. not refused for lack of places
    assert.ok([200].includes(fast.status), `status ${fast.status}`);
    assert.ok(Date.now() - t0 < 4000);
  });
  await up.close();
});

// ------------------------------------------------------------------------------------------------------------ timeouts and failures
test('a slow upstream is 504 upstream_timeout after the class timeout, and the upstream request is abandoned', async () => {
  const up = await startUpstream(slowEcho(3000));
  // light is 8 s, heavy 40 s, ops 8 s; the scale shortens them for the test (0.05: 400 ms, 2 s)
  await withApp({ routes: allTo(up.url), env: { GATEWAY_TIMEOUT_SCALE: '0.05' } }, async (A) => {
    const u = await A.user('admin');
    let t0 = Date.now();
    let r = await A.call('GET', '/api/m/lab/meta', { headers: u.bearer });
    assert.equal(r.status, 504);
    assert.equal(r.json.code, 'upstream_timeout');
    assert.equal(r.json.rid, rid(r));
    let took = Date.now() - t0;
    assert.ok(took >= 350 && took < 1500, `light class timed out after ${took} ms`);
    t0 = Date.now();
    r = await A.call('GET', '/api/m/ops/monitor', { headers: u.bearer });
    took = Date.now() - t0;
    assert.equal(r.status, 504);
    assert.ok(took >= 350 && took < 1500, `ops class timed out after ${took} ms`);
    t0 = Date.now();
    r = await A.call('GET', `/api/m/lab/vinprice?vin=${VIN}`, { headers: u.bearer });
    took = Date.now() - t0;
    assert.equal(r.status, 504);
    assert.ok(took >= 1900 && took < 3000, `heavy class timed out after ${took} ms (the 40 s class, scaled)`);
    await sleep(300);
    assert.ok(up.closed.filter((c) => !c.finished).length >= 3, 'every timed-out request was abandoned upstream');
  });
  await up.close();
});

test('an answer that stalls after its headers is cut at the deadline, never left hanging', async () => {
  const up = await startUpstream(async (req, res) => {
    if (req.url === '/readyz') return res.end('{"status":"ready"}');
    res.setHeader('content-type', 'application/json');
    res.write('{"partial":');
    // never ends
  });
  await withApp({ routes: allTo(up.url), env: { GATEWAY_TIMEOUT_SCALE: '0.05' } }, async (A) => {
    const u = await A.user('expert');
    const t0 = Date.now();
    const r = await A.raw('GET', '/api/m/lab/meta', u.bearer);
    const took = Date.now() - t0;
    assert.ok(r.truncated || r.status === 0, 'the browser sees a broken answer, not a hang');
    assert.ok(took < 2000, `cut after ${took} ms`);
  });
  await up.close();
});

test('an upstream that is not there is 503 models_unavailable, for a per-car route too; Nest-only paths keep working', async () => {
  const port = await closedPort();
  await withApp({ routes: allTo(`http://127.0.0.1:${port}`) }, async (A) => {
    const u = await A.user('expert');
    for (const p of ['/api/m/lab/meta', `/api/m/lab/vinprice?vin=${VIN}`, `/api/m/vin/${VIN}`, '/api/m/models']) {
      const r = await A.call('GET', p, { headers: u.bearer });
      assert.equal(r.status, 503, p);
      assert.equal(r.json.code, 'models_unavailable', p);
      assert.equal(r.json.rid, rid(r), p);
    }
    assert.equal((await A.call('GET', '/api/auth/me', { headers: u.bearer })).status, 200, 'the rest of the API is unaffected');
    const s = await A.gateway.status(true);
    assert.equal(s.upstreams[0].reachable, false);
    assert.equal(s.upstreams[0].ready, false);
  });
});

test('an upstream that drops the connection mid-request is 502 upstream_error', async () => {
  const up = await startUpstream(async (req, res) => {
    if (req.url === '/readyz') return res.end('{"status":"ready"}');
    req.socket.destroy();
  });
  await withApp({ routes: allTo(up.url) }, async (A) => {
    const u = await A.user('expert');
    const r = await A.call('GET', '/api/m/lab/meta', { headers: u.bearer });
    assert.equal(r.status, 502);
    assert.equal(r.json.code, 'upstream_error');
  });
  await up.close();
});

// ------------------------------------------------------------------------------------------------------------ stale-on-error
test('the catalog survives a Python outage: the last good copy with X-Served-From: cache and Warning 110', async () => {
  let mode = 'ok';
  let version = 1;
  const up = await startUpstream(async (req, res) => {
    if (req.url === '/readyz') return res.end('{"status":"ready"}');
    const j = (s, o) => { res.statusCode = s; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };
    if (mode === 'ok') { res.setHeader('etag', `"v${version}"`); return j(200, { cards: [{ id: 'resale.blend' }], version, url: req.url }); }
    if (mode === '503') return j(503, { code: 'models_unavailable', message: 'loading' });
    if (mode === '500') { res.statusCode = 500; return res.end('<html>boom</html>'); }
    if (mode === '401') return j(401, { code: 'assertion_invalid', message: 'x' });
    if (mode === '404') return j(404, { code: 'not_found', message: 'no such card' });
    if (mode === 'hang') return undefined;
    return undefined;
  });
  await withApp({ routes: allTo(up.url), env: { GATEWAY_TIMEOUT_SCALE: '0.05' } }, async (A) => {
    const one = await A.user('expert');
    const two = await A.user('admin');
    const fresh = await A.call('GET', '/api/m/models', { headers: one.bearer });
    assert.equal(fresh.status, 200);
    assert.equal(fresh.headers.get('x-served-from'), null, 'a live answer is not marked');
    assert.equal(fresh.headers.get('warning'), null);
    const glossary = await A.call('GET', '/api/m/glossary', { headers: one.bearer });
    assert.equal(glossary.status, 200);
    const card = await A.call('GET', '/api/m/models/resale.blend', { headers: one.bearer });
    assert.equal(card.status, 200);
    await sleep(50);
    assert.equal((await A.gateway.status()).staleCache.entries, 3);

    for (const m of ['503', '500', '401', 'close']) {
      if (m === 'close') await up.close(); else mode = m;
      // another user, same answer
      const r = await A.call('GET', '/api/m/models', { headers: two.bearer });
      assert.equal(r.status, 200, `${m}: ${r.text.slice(0, 100)}`);
      assert.equal(r.headers.get('x-served-from'), 'cache', m);
      assert.equal(r.headers.get('warning'), '110 - "stale"', m);
      assert.ok(Number(r.headers.get('age')) >= 0, m);
      assert.equal(r.headers.get('etag'), '"v1"', m);
      assert.deepEqual(r.json, fresh.json, `${m}: the same body`);
      assert.equal(r.headers.get('content-type'), 'application/json');
      assert.equal(r.json.rid, undefined);
      assert.equal((await A.call('GET', '/api/m/glossary', { headers: two.bearer })).headers.get('x-served-from'), 'cache', m);
      assert.equal((await A.call('GET', '/api/m/models/resale.blend', { headers: two.bearer })).headers.get('x-served-from'), 'cache', m);
      // never-seen catalog queries and every other route are NOT served from cache
      const other = await A.call('GET', '/api/m/models?cards=true', { headers: two.bearer });
      assert.ok(other.status >= 500, `${m}: a query never seen has no copy (${other.status})`);
      const lab = await A.call('GET', '/api/m/lab/meta', { headers: two.bearer });
      assert.ok(lab.status >= 500, `${m}: a route that is not a catalog is never answered from a copy (${lab.status})`);
      assert.equal(lab.headers.get('x-served-from'), null);
    }
    const s = await A.gateway.status();
    assert.ok(s.counters.staleServed >= 12);
  });
  // a no from the upstream is an answer, not an outage: the copy is not used
  const up2 = await startUpstream(async (req, res) => {
    if (req.url === '/readyz') return res.end('{"status":"ready"}');
    res.setHeader('content-type', 'application/json');
    if (mode === 'ok') return res.end('{"ok":true}');
    res.statusCode = 404; return res.end(JSON.stringify({ code: 'not_found', message: 'no such card' }));
  });
  mode = 'ok';
  await withApp({ routes: allTo(up2.url) }, async (A) => {
    const u = await A.user('expert');
    assert.equal((await A.call('GET', '/api/m/models/resale.blend', { headers: u.bearer })).status, 200);
    mode = '404';
    const r = await A.call('GET', '/api/m/models/resale.blend', { headers: u.bearer });
    assert.equal(r.status, 404);
    assert.equal(r.headers.get('x-served-from'), null);
    mode = 'ok';
  });
  await up2.close();
});

test('a copy never leaves the process in a way the browser did not ask for: the copy is replaced by the newer good answer', async () => {
  let n = 1;
  let down = false;
  const up = await startUpstream(async (req, res) => {
    if (req.url === '/readyz') return res.end('{"status":"ready"}');
    if (down) { res.statusCode = 503; res.setHeader('content-type', 'application/json'); return res.end('{"code":"models_unavailable","message":"x"}'); }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ n }));
  });
  await withApp({ routes: allTo(up.url) }, async (A) => {
    const u = await A.user('expert');
    assert.deepEqual((await A.call('GET', '/api/m/glossary', { headers: u.bearer })).json, { n: 1 });
    n = 2;
    assert.deepEqual((await A.call('GET', '/api/m/glossary', { headers: u.bearer })).json, { n: 2 });
    down = true;
    assert.deepEqual((await A.call('GET', '/api/m/glossary', { headers: u.bearer })).json, { n: 2 }, 'the newest good copy');
  });
  await up.close();
});

// ------------------------------------------------------------------------------------------------------------ warming
test('a per-car route to a platform upstream that is still loading answers 202 warming, never a verdict and never an error', async () => {
  let ready = { code: 503, body: { status: 'not_ready', state: 'loading', reason: 'store_loading', store_generation: 0, last_assertion_skew_s: null } };
  const up = await startUpstream(async (req, res, rec) => {
    if (req.url === '/readyz') { res.statusCode = ready.code; res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify(ready.body)); }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ url: rec.url }));
  });
  await withApp({ routes: allTo(up.url) }, async (A) => {
    const u = await A.user('expert');
    const url = `/api/m/lab/vinprice?vin=${VIN}&as_of=2026-10-20&lang=en`;
    let r = await A.call('GET', url, { headers: u.bearer });
    assert.equal(r.status, 202);
    assert.equal(r.json.status, 'warming');
    assert.equal(r.json.reason_code, 'store_loading');
    assert.equal(r.json.rid, rid(r));
    assert.equal(r.json.retry_after_s, 2);
    assert.equal(r.json.poll_after_ms, 2000);
    assert.equal(r.json.result_url, url, 'result_url is the request as sent');
    assert.equal(r.json.snapshot_set_id, null);
    assert.equal(r.headers.get('retry-after'), '2');
    assert.equal(up.calls().length, 0, 'the request did not go upstream');
    for (const p of [`/api/m/vin/${VIN}`, `/api/m/vin/${VIN}/prices`, '/api/m/lab/vinprice/estimate?make=TOYOTA&model=Camry&year=2015&mileage_km=120000']) {
      const x = await A.call('GET', p, { headers: u.bearer });
      assert.equal(x.status, 202, p);
      assert.equal(x.json.status, 'warming', p);
    }
    // a route that is not per-car is the upstream's own business: it is not held back
    r = await A.call('GET', '/api/m/lab/meta', { headers: u.bearer });
    assert.equal(r.status, 200);
    // ready: through
    ready = { code: 200, body: { status: 'ready', state: 'ready', reason: null, store_generation: 1, last_assertion_skew_s: 0.2 } };
    await sleep(2200);
    r = await A.call('GET', url, { headers: u.bearer });
    assert.equal(r.status, 200);
    assert.match(r.json.url, /^\/m\/lab\/vinprice\?vin=/);
    // a swap that still serves from the old store is not a warm-up
    ready = { code: 200, body: { status: 'ready', state: 'swapping', reason: null } };
    await sleep(2200);
    assert.equal((await A.call('GET', url, { headers: u.bearer })).status, 200);
    // not ready for a reason that is not a warm-up: forwarded; the upstream says what it says
    ready = { code: 503, body: { status: 'not_ready', state: 'loading', reason: 'db_unavailable' } };
    await sleep(2200);
    assert.equal((await A.call('GET', url, { headers: u.bearer })).status, 200);
    assert.equal((await A.gateway.status()).counters.warming, 4);
    // a store that is swapping and not ready: pointer_swapping
    ready = { code: 503, body: { status: 'not_ready', state: 'swapping', reason: null } };
    await sleep(2200);
    r = await A.call('GET', url, { headers: u.bearer });
    assert.equal(r.status, 202);
    assert.equal(r.json.reason_code, 'pointer_swapping');
  });
  await up.close();
});

// ------------------------------------------------------------------------------------------------------------ hot flip
test('one word flips a route family to another upstream; the table is re-read without a restart; a bad edit changes nothing', async () => {
  const one = await startUpstream();
  const two = await startUpstream();
  const table = (to) => ({
    version: 1,
    upstreams: { 'lab-legacy': { kind: 'legacy', url: one.url }, models: { kind: 'platform', url: two.url } },
    rules: [{ match: '/m/*', to }],
  });
  await withApp({ routes: table('lab-legacy') }, async (A) => {
    const u = await A.user('expert');
    let r = await A.call('GET', '/api/m/lab/price?unit=X&as_of=2026-10-12', { headers: u.bearer });
    assert.equal(r.json.url, '/api/price?unit=X&asof=2026-10-12', 'day 1: translated to the old path and spelling');
    assert.equal(r.headers.get('x-served-from'), 'legacy_upstream');
    assert.equal(two.calls().length, 0);
    await A.setRoutes(table('models'));
    await sleep(1300);
    r = await A.call('GET', '/api/m/lab/price?unit=X&as_of=2026-10-12', { headers: u.bearer });
    assert.equal(r.json.url, '/m/lab/price?unit=X&asof=2026-10-12', 'flipped: the public path, the library’s own spelling, signed');
    assert.ok(two.calls().pop().headers['x-platform-identity']);
    assert.equal(r.headers.get('x-served-from'), null, 'the platform upstream says its own');
    // a broken edit: the table in force stays, the error is reported
    await A.setRoutes({ version: 1, upstreams: {}, rules: [] });
    await sleep(1300);
    r = await A.call('GET', '/api/m/lab/price?unit=X', { headers: u.bearer });
    assert.equal(r.status, 200);
    assert.equal(r.json.url, '/m/lab/price?unit=X');
    const s = await A.gateway.status();
    assert.match(s.table.error, /gateway route table/);
    await A.setRoutes(table('lab-legacy'));
    await sleep(1300);
    r = await A.call('GET', '/api/m/lab/price?unit=X', { headers: u.bearer });
    assert.equal(r.json.url, '/api/price?unit=X');
    assert.equal((await A.gateway.status()).table.error, null);
  });
  await one.close();
  await two.close();
});

// ------------------------------------------------------------------------------------------------------------ audit
test('the audit sink is told of every VIN read after the answer, with the request id, and cannot break an answer', async () => {
  const events = [];
  const sink = { record: (e) => { events.push(e); } };
  const up = await startUpstream();
  await withApp({ routes: allTo(up.url), audit: sink }, async (A) => {
    const u = await A.user('expert');
    const su = await A.user('superadmin');
    const lower = VIN.toLowerCase();
    const a = await A.call('GET', `/api/m/lab/vinprice?vin=${lower}&as_of=2026-10-20`, { headers: u.bearer });
    const b = await A.call('GET', `/api/m/vin/${lower}`, { headers: u.bearer });
    const c = await A.call('GET', `/api/m/vin/${lower}/profile`, { headers: u.bearer });
    await A.call('GET', '/api/m/lab/meta', { headers: u.bearer });
    await A.call('GET', '/api/m/lab/vinprice/estimate?make=TOYOTA', { headers: u.bearer });
    const d = await A.call('POST', '/api/m/ops/promote', { headers: su.bearer, body: {} });
    const denied = await A.call('GET', `/api/m/ops/monitor`, { headers: u.bearer });
    await sleep(80);
    assert.equal(events.length, 4, `vin x3 and admin_write x1; none for meta, estimate, or the denied monitor read: ${JSON.stringify(events.map((e) => e.routeId))}`);
    const byRoute = Object.fromEntries(events.map((e) => [e.routeId, e]));
    assert.equal(byRoute['lab.vinprice'].vin, VIN, 'upper case');
    assert.equal(byRoute['lab.vinprice'].rid, rid(a));
    assert.equal(byRoute['vin.answer'].vin, VIN);
    assert.equal(byRoute['vin.answer'].rid, rid(b));
    assert.equal(byRoute['vin.profile'].rid, rid(c));
    assert.equal(byRoute['vin.profile'].kind, 'vin');
    assert.equal(byRoute['ops.promote'].kind, 'admin_write');
    assert.equal(byRoute['ops.promote'].vin, undefined);
    assert.equal(byRoute['ops.promote'].rid, rid(d));
    assert.deepEqual([byRoute['vin.answer'].userId, byRoute['vin.answer'].email, byRoute['vin.answer'].role, byRoute['vin.answer'].status, byRoute['vin.answer'].method], [u.id, u.email, 'expert', 200, 'GET']);
    assert.ok(typeof byRoute['vin.answer'].ms === 'number');
    assert.equal(denied.status, 403);
  });
  await up.close();
  // a sink that throws, and one that rejects, change nothing for the browser
  for (const bad of [{ record() { throw new Error('boom'); } }, { record() { return Promise.reject(new Error('boom async')); } }]) {
    const up2 = await startUpstream();
    await withApp({ routes: allTo(up2.url), audit: bad }, async (A) => {
      const u = await A.user('expert');
      const r = await A.call('GET', `/api/m/vin/${VIN}`, { headers: u.bearer });
      assert.equal(r.status, 200);
      await sleep(50);
      assert.equal((await A.call('GET', `/api/m/vin/${VIN}`, { headers: u.bearer })).status, 200);
    });
    await up2.close();
  }
  // no sink at all: answers as usual
  const up3 = await startUpstream();
  await withApp({ routes: allTo(up3.url) }, async (A) => {
    const u = await A.user('expert');
    assert.equal((await A.call('GET', `/api/m/vin/${VIN}`, { headers: u.bearer })).status, 200);
  });
  await up3.close();
});

test('the VIN is never written to the gateway log line', async () => {
  const up = await startUpstream();
  const { Logger } = require('@nestjs/common');
  const lines = [];
  const orig = Logger.prototype.log;
  Logger.prototype.log = function (m, ...rest) { lines.push(String(m)); return orig.call(this, m, ...rest); };
  try {
    await withApp({ routes: allTo(up.url) }, async (A) => {
      const u = await A.user('expert');
      await A.call('GET', `/api/m/lab/vinprice?vin=${VIN}&as_of=2026-10-20`, { headers: u.bearer });
      await A.call('GET', `/api/m/vin/${VIN}`, { headers: u.bearer });
      await sleep(80);
    });
  } finally { Logger.prototype.log = orig; }
  const gw = lines.filter((l) => l.includes('"ev":"gateway"'));
  assert.ok(gw.length >= 2);
  for (const l of gw) {
    assert.equal(l.includes(VIN), false, 'no VIN in the log');
    const j = JSON.parse(l);
    assert.deepEqual(Object.keys(j).sort(), ['ev', 'ms', 'rid', 'role', 'route', 'served_from', 'status', 'upstream', 'user']);
  }
  await up.close();
});

// ------------------------------------------------------------------------------------------------------------ day 1: the old services
const SHIPPED = (lab, oracle, monitor) => ({
  version: 1,
  upstreams: {
    'lab-legacy': { kind: 'legacy', url: lab.url, max_in_flight: 3 },
    'oracle-legacy': { kind: 'legacy', url: oracle.url, max_in_flight: 3 },
    'monitor-legacy': { kind: 'legacy', url: monitor.url, max_in_flight: 2 },
    models: { kind: 'platform', url: 'http://127.0.0.1:8199' },
  },
  rules: [{ match: '/m/vin/*', to: 'oracle-legacy' }, { match: '/m/ops/*', to: 'monitor-legacy' }, { match: '/m/*', to: 'lab-legacy' }],
});

test('day 1: every route that the old services have is translated to the old path; the rest answers 503; nothing is signed', async () => {
  const lab = await startUpstream();
  const oracle = await startUpstream();
  const monitor = await startUpstream();
  await withApp({ routes: SHIPPED(lab, oracle, monitor), withKey: false }, async (A) => {
    const su = await A.user('superadmin');
    let legacyRoutes = 0;
    let noLegacy = 0;
    for (const r of GATEWAY_ROUTES) {
      if (r.method !== 'GET') continue;
      const url = `/api${r.path.replace('{vin}', VIN).replace('{card_id}', 'resale.blend').replace('{run_id}', 'r1')}`;
      const res = await A.call('GET', url, { headers: su.bearer });
      if (r.legacy && r.answer !== 'html') {
        legacyRoutes++;
        assert.equal(res.status, 200, `${r.id}: ${res.text.slice(0, 120)}`);
        const want = r.legacy.replace('{vin}', VIN).replace('{card_id}', 'resale.blend').replace('{run_id}', 'r1');
        assert.equal(res.json.url, want, `${r.id} goes to ${want}`);
        assert.equal(res.headers.get('x-served-from'), 'legacy_upstream', r.id);
        assert.equal(res.headers.get('x-snapshot-set-id'), r.answer === 'number' ? 'legacy' : null, r.id);
        // the old services see neither credentials nor an identity
        const seen = (r.path.startsWith('/m/vin/') ? oracle : r.path.startsWith('/m/ops/') ? monitor : lab).calls().pop();
        for (const h of ['authorization', 'cookie', 'x-platform-identity', 'x-vc-csrf']) assert.ok(!(h in seen.headers), `${r.id}: ${h} reached an old service`);
        assert.equal(seen.method, 'GET');
      } else {
        noLegacy++;
        assert.equal(res.status, 503, `${r.id} has no old route`);
        assert.equal(res.json.code, 'models_unavailable', r.id);
      }
    }
    assert.equal(legacyRoutes, 37, '26 lab + models list, card, glossary + 3 vin + 5 ops json');
    assert.equal(noLegacy, 6, 'freshness, snapshots, runs, run, and the two html pages (the three POST routes are not GET)');
    const total = lab.calls().length + oracle.calls().length + monitor.calls().length;
    assert.equal(total, legacyRoutes, 'only the routes the old services have were sent to them');
  });
  await lab.close(); await oracle.close(); await monitor.close();
});

test('day 1: which old service gets which family', async () => {
  const lab = await startUpstream();
  const oracle = await startUpstream();
  const monitor = await startUpstream();
  await withApp({ routes: SHIPPED(lab, oracle, monitor), withKey: false }, async (A) => {
    const ad = await A.user('admin');
    await A.call('GET', '/api/m/lab/meta', { headers: ad.bearer });
    await A.call('GET', `/api/m/vin/${VIN}/profile`, { headers: ad.bearer });
    await A.call('GET', '/api/m/ops/training', { headers: ad.bearer });
    await A.call('GET', '/api/m/models', { headers: ad.bearer });
    await A.call('GET', '/api/m/glossary', { headers: ad.bearer });
    assert.deepEqual(lab.calls().map((c) => c.url), ['/api/meta', '/api/models', '/api/glossary']);
    assert.deepEqual(oracle.calls().map((c) => c.url), [`/api/vin/${VIN}/profile`]);
    assert.deepEqual(monitor.calls().map((c) => c.url), ['/api/training']);
    const ex = await A.user('expert');
    assert.equal((await A.call('GET', '/api/m/ops/training', { headers: ex.bearer })).status, 403, 'role first, then upstream');
    assert.equal(monitor.calls().length, 1);
  });
  await lab.close(); await oracle.close(); await monitor.close();
});

test('day 1: the query goes through as it came (encoding kept), as_of becomes the old spelling, and a bad date is refused here', async () => {
  const lab = await startUpstream();
  const oracle = await startUpstream();
  const monitor = await startUpstream();
  await withApp({ routes: SHIPPED(lab, oracle, monitor), withKey: false }, async (A) => {
    const u = await A.user('expert');
    let r = await A.call('GET', '/api/m/lab/price?unit=TOYOTA%20Camry%20%5BXV50%5D&year=2015&mileage=120000&as_of=2026-10-12&lang=en', { headers: u.bearer });
    assert.equal(r.json.url, '/api/price?unit=TOYOTA%20Camry%20%5BXV50%5D&year=2015&mileage=120000&asof=2026-10-12&lang=en');
    assert.equal(r.headers.get('x-as-of'), '2026-10-12');
    r = await A.call('GET', `/api/m/lab/vinprice?vin=${VIN}&as_of=2026-10-20&lang=en`, { headers: u.bearer });
    assert.equal(r.json.url, `/api/vinprice?vin=${VIN}&as_of=2026-10-20&lang=en`, 'vinprice spells it as_of upstream too');
    r = await A.call('GET', `/api/m/lab/vinprice?vin=${VIN}&asof=2026-10-20`, { headers: u.bearer });
    assert.equal(r.json.url, `/api/vinprice?vin=${VIN}&as_of=2026-10-20`, 'the old spelling is still accepted');
    r = await A.call('GET', '/api/m/models?cards=true', { headers: u.bearer });
    assert.equal(r.json.url, '/api/models?cards=true');
    assert.equal(r.headers.get('x-as-of'), null);
    const n = lab.calls().length;
    for (const bad of ['2026-02-30', 'tomorrow', '2026-10-1']) {
      r = await A.call('GET', `/api/m/lab/price?unit=X&as_of=${bad}`, { headers: u.bearer });
      assert.equal(r.status, 422, bad);
      assert.equal(r.json.code, 'as_of_invalid', bad);
      assert.doesNotMatch(r.text, new RegExp(bad));
    }
    assert.equal(lab.calls().length, n, 'a bad as_of never reaches the old service');
  });
  await lab.close(); await oracle.close(); await monitor.close();
});

test('day 1: the old services’ own errors become the platform’s error body', async () => {
  let mode = '404';
  const lab = await startUpstream(async (req, res) => {
    res.setHeader('content-type', 'application/json');
    if (mode === '404') { res.statusCode = 404; return res.end(JSON.stringify({ detail: 'unknown unit TOYOTA Nope' })); }
    if (mode === '422') { res.statusCode = 422; return res.end(JSON.stringify({ detail: [{ type: 'missing', loc: ['query', 'unit'], msg: 'Field required', input: null }] })); }
    if (mode === '500') { res.statusCode = 500; return res.end(JSON.stringify({ detail: 'Traceback (most recent call last): ...' })); }
    res.end('{}');
  });
  const oracle = await startUpstream(async (req, res) => {
    res.statusCode = 404; res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ detail: `${VIN} is not in vin-central` }));
  });
  const monitor = await startUpstream();
  await withApp({ routes: SHIPPED(lab, oracle, monitor), withKey: false }, async (A) => {
    const u = await A.user('expert');
    let r = await A.call('GET', '/api/m/lab/price?unit=X', { headers: u.bearer });
    assert.deepEqual([r.status, r.json.code, r.json.message], [404, 'not_found', 'unknown unit TOYOTA Nope']);
    mode = '422';
    r = await A.call('GET', '/api/m/lab/price', { headers: u.bearer });
    assert.deepEqual([r.status, r.json.code], [422, 'validation_failed']);
    assert.deepEqual(r.json.details.map((d) => [d.field, d.issue]), [['unit', 'missing']]);
    mode = '500';
    r = await A.call('GET', '/api/m/lab/price?unit=X', { headers: u.bearer });
    assert.deepEqual([r.status, r.json.code], [502, 'upstream_error']);
    assert.doesNotMatch(r.text, /Traceback/);
    r = await A.call('GET', `/api/m/vin/${VIN}`, { headers: u.bearer });
    assert.deepEqual([r.status, r.json.code], [404, 'vin_not_found']);
    assert.doesNotMatch(r.text, new RegExp(VIN), 'the old message that repeats the VIN is not passed on');
  });
  await lab.close(); await oracle.close(); await monitor.close();
});

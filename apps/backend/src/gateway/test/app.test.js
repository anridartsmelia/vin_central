'use strict';
// Gateway wiring tests, part 1: the REAL gateway behind the REAL guards, filter, throttler, body parsers and auth controller, booted through
// the same configureApp() as main.ts, with a fake user table and tiny upstream servers. What reaches the upstream is recorded, so the
// tests check both what the browser gets and what the old or new Python service is sent.
//   node --test src/gateway/test/app.test.js      (needs `nest build` first)
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startUpstream, closedPort, bootApp, allTo, verifyAssertion, sleep, dist } = require('./helpers');

const { GATEWAY_ROUTES } = dist('gateway/access.table.generated');
const VIN = '4T1BF1FK2EU336816';
const concrete = (p) => p.replace('{vin}', VIN).replace('{card_id}', 'resale.blend').replace('{run_id}', 'r1');
const rid = (r) => r.headers.get ? r.headers.get('x-request-id') : r.headers['x-request-id'];

async function withApp(opts, fn) {
  const app = await bootApp(opts);
  try { return await fn(app); } finally { await app.close(); }
}

test('no session: 401 auth_required, and the upstream is never asked', async () => {
  const up = await startUpstream();
  await withApp({ routes: allTo(up.url) }, async (A) => {
    const r = await A.call('GET', '/api/m/lab/meta');
    assert.equal(r.status, 401);
    assert.equal(r.json.code, 'auth_required');
    assert.match(r.json.rid, /^[0-9a-f-]{36}$/);
    assert.equal((await A.call('GET', '/api/m/lab/meta', { headers: { authorization: 'Bearer nonsense' } })).status, 401);
    assert.equal((await A.call('GET', '/api/m/nothing')).status, 401, 'an unknown path is 401 before it is 404: nothing is revealed to a stranger');
    assert.equal(up.calls().length, 0);
  });
  await up.close();
});

test('a cookie-authenticated POST needs X-VC-Csrf; Bearer does not', async () => {
  const up = await startUpstream();
  await withApp({ routes: allTo(up.url) }, async (A) => {
    const su = await A.user('superadmin');
    let r = await A.call('POST', '/api/m/ops/jobs', { headers: su.jar, body: { kind: 'backtest.market' } });
    assert.equal(r.status, 403);
    assert.equal(r.json.code, 'csrf_required');
    r = await A.call('POST', '/api/m/ops/jobs', { headers: { ...su.jar, 'x-vc-csrf': '1' }, body: { kind: 'backtest.market' } });
    assert.equal(r.status, 200);
    r = await A.call('POST', '/api/m/ops/jobs', { headers: su.bearer, body: { kind: 'backtest.market' } });
    assert.equal(r.status, 200);
    assert.equal(up.calls().length, 2, 'the refused one never went upstream');
  });
  await up.close();
});

test('unknown paths, routes the policy does not expose, and odd paths are 404 and never reach an upstream', async () => {
  const up = await startUpstream();
  await withApp({ routes: allTo(up.url) }, async (A) => {
    const u = await A.user('superadmin');
    for (const p of ['/api/m/nothing', '/api/m', '/api/m/', '/api/m/lab', '/api/m/lab/analyst/break', '/api/m/lab/narrate', '/api/m/lab/models', '/api/m/lab/models/x', '/api/m/lab/glossary',
      '/api/m/search?q=ab', '/api/m/myauto', '/api/m/price-path', '/api/m/jobs/j1', '/api/m/livez', '/api/m/readyz', '/api/m/lab/meta/extra']) {
      const r = await A.call('GET', p, { headers: u.bearer });
      assert.equal(r.status, 404, p);
      assert.equal(r.json.code, 'not_found', p);
    }
    for (const p of ['/api/m/lab/%2e%2e/meta', '/api/m/lab/../meta', '/api/m//lab/meta', '/api/m/lab/meta%00', '/api/m/lab%2Fmeta', '/api/m/lab/./meta', '/api/m/models/%2e%2e', '/api/m/vin/%2e%2e']) {
      const r = await A.raw('GET', p, u.bearer);
      assert.ok([404, 400].includes(r.status), `${p} -> ${r.status}`);
    }
    // a method the route does not have
    assert.equal((await A.call('DELETE', '/api/m/lab/meta', { headers: u.bearer })).status, 404, 'a superadmin may DELETE in general; this route has no DELETE');
    const exp = await A.user('expert');
    assert.equal((await A.call('DELETE', '/api/m/lab/meta', { headers: exp.bearer })).json.code, 'delete_requires_superadmin');
    assert.equal((await A.call('PATCH', '/api/m/lab/meta', { headers: u.bearer, body: {} })).status, 404);
    assert.equal((await A.call('POST', '/api/m/lab/meta', { headers: u.bearer, body: {} })).status, 404);
    assert.equal((await A.call('GET', '/api/m/ops/jobs', { headers: u.bearer })).status, 404);
    // a malformed VIN is a 422, a malformed card id a 404; neither goes upstream
    const bad = await A.call('GET', '/api/m/vin/not-a-vin', { headers: u.bearer });
    assert.equal(bad.status, 422);
    assert.deepEqual([bad.json.code, bad.json.details[0].field, bad.json.details[0].issue], ['validation_failed', 'vin', 'invalid_vin']);
    assert.equal((await A.call('GET', '/api/m/models/-x', { headers: u.bearer })).status, 404);
    assert.equal(up.calls().length, 0);
  });
  await up.close();
});

test('every route of the policy: each role gets exactly what the table says, and a refused role never reaches the upstream', async () => {
  const up = await startUpstream();
  await withApp({ routes: allTo(up.url) }, async (A) => {
    let expected = 0;
    for (const role of ['expert', 'admin', 'superadmin']) {
      const u = await A.user(role);
      for (const r of GATEWAY_ROUTES) {
        const url = `/api${concrete(r.path)}`;
        const before = up.calls().length;
        const res = await A.call(r.method, url, { headers: u.bearer, body: r.method === 'POST' ? {} : undefined });
        if (r.roles.includes(role)) {
          expected++;
          assert.equal(res.status, 200, `${role} ${r.id}: ${res.status} ${res.text.slice(0, 120)}`);
          assert.equal(up.calls().length, before + 1, `${role} ${r.id} reached the upstream`);
          assert.equal(up.calls()[before].url.split('?')[0], concrete(r.path), `${role} ${r.id}: the platform upstream gets the public path unchanged`);
        } else {
          assert.equal(res.status, 403, `${role} ${r.id}`);
          assert.equal(res.json.code, 'forbidden_role', `${role} ${r.id}`);
          assert.deepEqual(res.json.params, { required: [...r.roles], yourRole: role });
          assert.equal(up.calls().length, before, `${role} ${r.id} did not reach the upstream`);
        }
      }
    }
    assert.equal(up.calls().length, expected);
    // the plan's own example, spelled out
    const ex = await A.user('expert');
    assert.equal((await A.call('GET', '/api/m/ops/monitor', { headers: ex.bearer })).status, 403);
    assert.equal((await A.call('GET', '/api/m/lab/meta', { headers: ex.bearer })).status, 200);
    const ad = await A.user('admin');
    assert.equal((await A.call('GET', '/api/m/ops/monitor', { headers: ad.bearer })).status, 200);
    assert.equal((await A.call('POST', '/api/m/ops/promote', { headers: ad.bearer, body: {} })).status, 403, 'ops run is superadmin only');
  });
  await up.close();
});

test('the identity assertion: ES256, exactly the contract claims, rid equals X-Request-Id, a fresh one each time', async () => {
  const up = await startUpstream();
  await withApp({ routes: allTo(up.url) }, async (A) => {
    const roles = { expert: ['models:read', 'vin:read'], admin: ['models:read', 'vin:read', 'ops:read'], superadmin: ['models:read', 'vin:read', 'ops:read', 'ops:run'] };
    const seenTokens = new Set();
    for (const role of Object.keys(roles)) {
      const u = await A.user(role);
      const r = await A.call('GET', `/api/m/lab/meta`, { headers: u.bearer });
      const call = up.calls().pop();
      const token = call.headers['x-platform-identity'];
      assert.ok(token, 'an identity header goes to the platform upstream');
      const { header, claims } = verifyAssertion(token, A.key.publicKey, { rid: rid(r) });
      assert.equal(header.kid, 'vin-nest-test');
      assert.equal(claims.sub, String(u.id));
      assert.equal(claims.email, u.email);
      assert.equal(claims.role, role);
      assert.deepEqual(claims.scopes, roles[role]);
      assert.equal(call.headers['x-request-id'], rid(r), 'X-Request-Id upstream equals the one the browser gets');
      assert.equal(claims.rid, call.headers['x-request-id']);
      seenTokens.add(token);
    }
    const u = await A.user('expert');
    const a = await A.call('GET', '/api/m/lab/meta', { headers: u.bearer });
    const b = await A.call('GET', '/api/m/lab/meta', { headers: u.bearer });
    assert.notEqual(rid(a), rid(b));
    const [t1, t2] = up.calls().slice(-2).map((c) => c.headers['x-platform-identity']);
    assert.notEqual(t1, t2, 'one assertion per request, never reused');
    // a signature by another key is not accepted by the verifier (the check itself works)
    assert.throws(() => verifyAssertion(t1, require('./helpers').newKey().publicKey), /bad signature/);
  });
  await up.close();
});

test('credentials and everything else the browser sent stay behind: an allow-list, not a deny-list', async () => {
  const up = await startUpstream();
  await withApp({ routes: allTo(up.url) }, async (A) => {
    const u = await A.user('expert');
    const forged = 'forged.identity.value';
    const r = await A.call('GET', '/api/m/lab/meta?x=1', {
      headers: {
        ...u.bearer, cookie: `vc_session_stage=${u.cookie}; other=1`, 'x-vc-csrf': '1', 'x-service-token': 'svc-secret', 'x-worker-token': 'worker-secret',
        'x-platform-identity': forged, 'x-request-id': 'client-chose-this', 'x-forwarded-for': '9.9.9.9', 'x-forwarded-host': 'evil.example', 'x-real-ip': '9.9.9.9',
        'x-custom-secret': 'abc', 'proxy-authorization': 'Basic abc', accept: 'application/json', 'accept-language': 'ka', origin: 'http://localhost:3101', referer: 'http://localhost:3101/', 'user-agent': 'a browser',
      },
    });
    assert.equal(r.status, 200);
    const call = up.calls().pop();
    const names = Object.keys(call.headers).sort();
    for (const gone of ['authorization', 'cookie', 'x-vc-csrf', 'x-service-token', 'x-worker-token', 'x-forwarded-for', 'x-forwarded-host', 'x-real-ip', 'x-custom-secret', 'proxy-authorization', 'origin', 'referer', 'accept-language']) {
      assert.ok(!(gone in call.headers), `${gone} reached the upstream (${names.join(', ')})`);
    }
    assert.notEqual(call.headers['x-platform-identity'], forged, 'a forged identity header is replaced, never forwarded');
    verifyAssertion(call.headers['x-platform-identity'], A.key.publicKey);
    assert.notEqual(call.headers['x-request-id'], 'client-chose-this');
    assert.equal(call.headers['user-agent'], 'vin-central-gateway');
    const allowed = new Set(['accept', 'connection', 'host', 'user-agent', 'x-platform-identity', 'x-request-id']);
    for (const n of names) assert.ok(allowed.has(n), `unexpected header sent upstream: ${n}`);
    assert.equal(JSON.stringify(call).includes(u.token), false, 'the JWT is nowhere in what the upstream saw');
    assert.equal(JSON.stringify(call).includes(u.cookie), false);
  });
  await up.close();
});

test('the browser never gets what the upstream should not say: cookies, CORS, its own request id, redirects, server banners', async () => {
  const up = await startUpstream(async (req, res) => {
    if (req.url === '/readyz') return res.end('{"status":"ready"}');
    res.setHeader('content-type', 'application/json');
    res.setHeader('set-cookie', 'sneaky=1; Path=/');
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-credentials', 'true');
    res.setHeader('x-request-id', 'upstream-chose-this');
    res.setHeader('server', 'uvicorn');
    res.setHeader('x-powered-by', 'something');
    res.setHeader('location', 'http://127.0.0.1:8099/elsewhere');
    res.setHeader('x-snapshot', '2026-10-11T09-07Z');
    res.setHeader('etag', '"abc"');
    res.setHeader('retry-after', '0');
    res.end('{"ok":true}');
  });
  await withApp({ routes: allTo(up.url) }, async (A) => {
    const u = await A.user('expert');
    const r = await A.call('GET', '/api/m/lab/meta', { headers: { ...u.bearer, origin: 'http://localhost:3101' } });
    assert.equal(r.status, 200);
    for (const gone of ['set-cookie', 'server', 'x-powered-by', 'location']) assert.equal(r.headers.get(gone), null, gone);
    assert.notEqual(r.headers.get('x-request-id'), 'upstream-chose-this');
    assert.match(r.headers.get('x-request-id'), /^[0-9a-f-]{36}$/);
    assert.equal(r.headers.get('access-control-allow-origin'), 'http://localhost:3101', 'CORS is the API’s own exact-origin answer, not the upstream’s *');
    assert.equal(r.headers.get('x-snapshot'), '2026-10-11T09-07Z', 'the facts headers of Python pass through');
    assert.equal(r.headers.get('etag'), '"abc"');
  });
  await up.close();
});

test('errors: every upstream failure is the platform’s one error body with this request’s id', async () => {
  let mode = 'ok';
  const up = await startUpstream(async (req, res) => {
    if (req.url === '/readyz') return res.end('{"status":"ready"}');
    const j = (s, o, h = {}) => { res.statusCode = s; res.setHeader('content-type', 'application/json'); for (const [k, v] of Object.entries(h)) res.setHeader(k, v); res.end(JSON.stringify(o)); };
    switch (mode) {
      case 'u401': return j(401, { code: 'assertion_invalid', message: 'x' });
      case 'f403': return j(403, { code: 'forbidden_role', message: 'drift' });
      case 'vin404': return j(404, { code: 'vin_not_found', message: 'We do not have this VIN yet.' });
      case 'asof422': return j(422, { code: 'as_of_before_data', message: 'too early', params: { earliest: '2024-01-02' } });
      case 'full429': return j(429, { code: 'route_class_full', message: 'full' }, { 'retry-after': '3' });
      case 'mu503': return j(503, { code: 'models_unavailable', message: 'The store is loading.' });
      case 'busy503': return j(503, { code: 'busy', message: 'full' }, { 'retry-after': '7' });
      case 'html500': res.statusCode = 500; res.setHeader('content-type', 'text/html'); return res.end('<html>Traceback (most recent call last): /home/someone/secret.py password=hunter2</html>');
      case 'env500': return j(500, { code: 'internal_error', message: 'select * from users where password=hunter2' });
      case 'redirect': res.statusCode = 307; res.setHeader('location', 'http://127.0.0.1:8099/x'); return res.end();
      case 'notmodified': res.statusCode = 304; res.setHeader('etag', '"abc"'); return res.end();
      case 'accepted-bad-location': return j(202, { status: 'warming', rid: 'x', reason_code: 'fits_loading', poll_after_ms: 1500, retry_after_s: 2, result_url: '/api/m/lab/vinprice?x=1' }, { location: 'http://127.0.0.1:8199/elsewhere', 'retry-after': '2' });
      case 'accepted': return j(202, { status: 'pending', rid: 'x', job_id: 'j1', status_url: '/api/jobs/j1', kind: 'price.estimate', queue: 'estimate', eta_s: 7, queue_position: 1, poll_after_ms: 1500, retry_after_s: 2, result_url: '/api/m/lab/vinprice?x=1' }, { location: '/api/jobs/j1', 'retry-after': '2' });
      default: return j(200, { ok: true });
    }
  });
  await withApp({ routes: allTo(up.url) }, async (A) => {
    const u = await A.user('expert');
    const expect = {
      u401: [502, 'upstream_auth_failed'], f403: [403, 'forbidden_role'], vin404: [404, 'vin_not_found'], asof422: [422, 'as_of_before_data'],
      full429: [429, 'route_class_full'], mu503: [503, 'models_unavailable'], busy503: [503, 'busy'], html500: [502, 'upstream_error'], env500: [502, 'upstream_error'],
      redirect: [502, 'upstream_error'],
    };
    for (const [m, [status, code]] of Object.entries(expect)) {
      mode = m;
      const r = await A.call('GET', '/api/m/lab/meta', { headers: u.bearer });
      assert.equal(r.status, status, `${m}: ${r.text.slice(0, 200)}`);
      assert.equal(r.json.code, code, m);
      assert.equal(r.json.rid, rid(r), `${m}: the body's rid is this request's id`);
      assert.equal(r.json.statusCode, status, m);
      assert.equal(r.headers.get('location'), null, m);
      assert.doesNotMatch(r.text, /hunter2|Traceback|\/home\/someone|select \*/, `${m}: nothing of the upstream's text leaks`);
    }
    mode = 'asof422';
    assert.deepEqual((await A.call('GET', '/api/m/lab/meta', { headers: u.bearer })).json.params, { earliest: '2024-01-02' });
    mode = 'full429';
    let r = await A.call('GET', '/api/m/lab/meta', { headers: u.bearer });
    assert.deepEqual([r.headers.get('retry-after'), r.json.retry_after_s], ['3', 3]);
    mode = 'busy503';
    r = await A.call('GET', '/api/m/lab/meta', { headers: u.bearer });
    assert.deepEqual([r.headers.get('retry-after'), r.json.retry_after_s], ['7', 7]);
    // not errors: a 304 and a 202 pass through untouched (the 202 body is Python's contract body)
    mode = 'notmodified';
    r = await A.call('GET', '/api/m/lab/meta', { headers: { ...u.bearer, 'if-none-match': '"abc"' } });
    assert.equal(r.status, 304);
    assert.equal(r.headers.get('etag'), '"abc"');
    mode = 'accepted';
    r = await A.call('GET', '/api/m/lab/vinprice?vin=' + VIN, { headers: u.bearer });
    assert.equal(r.status, 202);
    assert.equal(r.json.job_id, 'j1');
    assert.equal(r.headers.get('retry-after'), '2');
    assert.equal(r.headers.get('location'), '/api/jobs/j1', 'the 202 keeps its Location, which is the Nest job URL');
    mode = 'accepted-bad-location';
    r = await A.call('GET', '/api/m/lab/vinprice?vin=' + VIN, { headers: u.bearer });
    assert.equal(r.status, 202);
    assert.equal(r.headers.get('location'), null, 'an upstream address is never passed on as a Location');
    // an If-None-Match goes upstream on a GET only
    mode = 'ok';
    await A.call('GET', '/api/m/lab/meta', { headers: { ...u.bearer, 'if-none-match': '"zzz"' } });
    assert.equal(up.calls().pop().headers['if-none-match'], '"zzz"');
  });
  await up.close();
});

test('streaming: a large answer arrives intact and starts arriving before the upstream has finished', async () => {
  const total = 6 * 1024 * 1024;
  const data = crypto.randomBytes(total);
  const sha = crypto.createHash('sha256').update(data).digest('hex');
  const up = await startUpstream(async (req, res) => {
    if (req.url === '/readyz') return res.end('{"status":"ready"}');
    res.setHeader('content-type', 'application/octet-stream');
    res.setHeader('content-length', String(total));
    res.write(data.subarray(0, 64 * 1024));
    await sleep(500);
    for (let o = 64 * 1024; o < total; o += 256 * 1024) {
      res.write(data.subarray(o, Math.min(total, o + 256 * 1024)));
    }
    res.end();
  });
  await withApp({ routes: allTo(up.url) }, async (A) => {
    const u = await A.user('expert');
    const r = await A.raw('GET', '/api/m/lab/series?grain=market', u.bearer);
    assert.equal(r.status, 200);
    assert.equal(r.buf.length, total);
    assert.equal(crypto.createHash('sha256').update(r.buf).digest('hex'), sha, 'byte for byte');
    assert.ok(r.firstByteMs < 400, `the first bytes came before the upstream finished (${r.firstByteMs} ms)`);
    assert.equal(r.headers['content-length'], String(total));
  });
  await up.close();
});

test('HEAD is answered from a HEAD to the upstream, with no body', async () => {
  const up = await startUpstream();
  await withApp({ routes: allTo(up.url) }, async (A) => {
    const u = await A.user('expert');
    const r = await A.raw('HEAD', '/api/m/lab/meta', u.bearer);
    assert.equal(r.status, 200);
    assert.equal(r.text, '');
    assert.equal(up.calls().pop().method, 'HEAD');
  });
  await up.close();
});

test('a POST body is forwarded as JSON; the headers that matter go, the rest do not', async () => {
  const up = await startUpstream();
  await withApp({ routes: allTo(up.url) }, async (A) => {
    const su = await A.user('superadmin');
    const body = { kind: 'backtest.market', grain: 'market', note: 'pä' };
    let r = await A.call('POST', '/api/m/ops/jobs', { headers: { ...su.bearer, 'idempotency-key': 'abc-123' }, body });
    assert.equal(r.status, 200);
    let c = up.calls().pop();
    assert.equal(c.method, 'POST');
    assert.equal(c.url, '/m/ops/jobs');
    assert.deepEqual(JSON.parse(c.body.toString('utf8')), body);
    assert.equal(c.headers['content-type'], 'application/json');
    assert.equal(c.headers['idempotency-key'], 'abc-123');
    assert.equal(c.headers['content-length'], String(c.body.length));
    await A.call('POST', '/api/m/ops/jobs', { headers: { ...su.bearer, 'idempotency-key': 'has spaces and ; odd' }, body });
    assert.ok(!('idempotency-key' in up.calls().pop().headers), 'a malformed key is dropped');
    await A.call('POST', '/api/m/ops/promote', { headers: su.bearer });
    c = up.calls().pop();
    assert.equal(c.url, '/m/ops/promote');
    assert.equal(c.body.toString('utf8'), '{}', 'no body is an empty JSON object');
    // text is refused, an unparsable body and a 2 MB body are answered by the API itself
    r = await A.call('POST', '/api/m/ops/jobs', { headers: { ...su.bearer, 'content-type': 'text/plain' }, raw: 'hello' });
    assert.equal(r.status, 415);
    r = await A.call('POST', '/api/m/ops/jobs', { headers: su.bearer, raw: '{ not json' });
    assert.equal(r.status, 400);
    assert.equal(r.json.code, 'bad_request');
    r = await A.call('POST', '/api/m/ops/jobs', { headers: su.bearer, raw: JSON.stringify({ pad: 'x'.repeat(2 * 1024 * 1024) }) });
    assert.equal(r.status, 413);
    assert.equal(r.json.code, 'payload_too_large');
    const n = up.calls().length;
    await A.call('GET', '/api/m/lab/meta', { headers: { ...su.bearer, 'idempotency-key': 'abc-123' } });
    assert.ok(!('idempotency-key' in up.calls().pop().headers), 'GET never carries an idempotency key');
    assert.equal(up.calls().length, n + 1);
  });
  await up.close();
});

test('status() reports the table, the upstreams and the counters for the health and metrics endpoints', async () => {
  const up = await startUpstream();
  await withApp({ routes: allTo(up.url) }, async (A) => {
    const u = await A.user('expert');
    await A.call('GET', '/api/m/lab/meta', { headers: u.bearer });
    await A.call('GET', '/api/m/ops/monitor', { headers: u.bearer });
    await sleep(50);
    const s = await A.gateway.status(true);
    assert.deepEqual(s.rules, [{ match: '/m/*', to: 'up' }]);
    assert.equal(s.upstreams[0].kind, 'platform');
    assert.equal(s.upstreams[0].ready, true);
    assert.equal(s.upstreams[0].skewS, 0.01);
    assert.equal(s.table.error, null);
    assert.equal(s.counters.requests, 2);
    assert.equal(s.counters.byStatus['200'], 1);
    assert.equal(s.counters.byStatus['403'], 1);
    assert.deepEqual(s.staleCache, { entries: 0, bytes: 0 });
  });
  await up.close();
});

test('boot: a table that needs the signing key refuses to start without it; a bad key is refused without echoing it', async () => {
  const up = await startUpstream();
  await assert.rejects(bootApp({ routes: allTo(up.url), withKey: false }), (e) => /ASSERTION_PRIVATE_KEY/.test(e.message) && /ASSERTION_KID/.test(e.message));
  const bad = 'AAAAbadkeyvalueAAAA';
  await assert.rejects(bootApp({ routes: allTo(up.url), env: { ASSERTION_PRIVATE_KEY: bad, ASSERTION_KID: 'vin-nest-test' } }), (e) => /ASSERTION_PRIVATE_KEY/.test(e.message) && !e.message.includes(bad));
  // legacy upstreams only: no key is needed
  await withApp({ routes: allTo(up.url, 'legacy'), withKey: false }, async (A) => {
    const u = await A.user('expert');
    assert.equal((await A.call('GET', '/api/m/lab/meta', { headers: u.bearer })).status, 200);
  });
  await assert.rejects(bootApp({ routes: { version: 1, upstreams: {}, rules: [] } }), /gateway route table/);
  await up.close();
});

test('a route table flipped to a platform upstream while the key is missing answers 502 upstream_auth_failed, not a crash', async () => {
  const up = await startUpstream();
  const legacy = allTo(up.url, 'legacy');
  await withApp({ routes: legacy, withKey: false }, async (A) => {
    const u = await A.user('expert');
    assert.equal((await A.call('GET', '/api/m/lab/meta', { headers: u.bearer })).status, 200);
    await A.setRoutes(allTo(up.url, 'platform'));
    await sleep(1300);
    const r = await A.call('GET', '/api/m/lab/meta', { headers: u.bearer });
    assert.equal(r.status, 502);
    assert.equal(r.json.code, 'upstream_auth_failed');
  });
  await up.close();
});

test('the old services must be on loopback and are only ever sent GET and HEAD', async () => {
  const up = await startUpstream();
  await withApp({ routes: allTo(up.url, 'legacy') }, async (A) => {
    const su = await A.user('superadmin');
    const n = up.calls().length;
    for (const [m, p] of [['POST', '/api/m/ops/jobs'], ['POST', '/api/m/ops/promote'], ['POST', '/api/m/ops/rollback']]) {
      const r = await A.call(m, p, { headers: su.bearer, body: {} });
      assert.equal(r.status, 503, p);
      assert.equal(r.json.code, 'models_unavailable', p);
    }
    assert.equal(up.calls().length, n, 'nothing but GET goes to a legacy upstream');
  });
  await up.close();
  assert.ok(await closedPort() > 0);
});

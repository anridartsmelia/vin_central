'use strict';
// Gateway unit tests: the access table and matcher, the route-table parser and its hot reload, the ES256 signer, the limiter, the stale
// cache, the as_of mapping, the upstream error mapping and the readiness reader. No server, no database.
//   node --test src/gateway/test/unit.test.js      (needs `nest build` first)
// POLICY_JSON=<path to docs/contracts/route-policy.json> adds the check that the generated table equals the contract.
require('reflect-metadata');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const dist = (p) => require(path.join(__dirname, '..', '..', '..', 'dist', p));
const access = dist('gateway/access');
const table = dist('gateway/access.table.generated');
const cfgmod = dist('gateway/gateway.config');
const signer = dist('gateway/identity-signer');
const { KeyedLimiter, LimitRejected } = dist('gateway/limiter');
const { StaleCache } = dist('gateway/stale-cache');
const uerr = dist('gateway/upstream-errors');
const { warmingReason } = dist('gateway/readiness');
const svc = dist('gateway/gateway.service');
const { renderError } = dist('common/exception.filter');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------------------------------------------- access table
test('the table has every gateway route of the contract and the numbers the contract fixes', () => {
  assert.equal(table.GATEWAY_ROUTES.length, 46);
  assert.equal(table.PER_USER_IN_FLIGHT, 3);
  assert.equal(table.PER_USER_RATE_PER_MIN, 120);
  assert.equal(table.BODY_LIMIT_BYTES, 1048576);
  assert.deepEqual(table.CLASS_LIMITS.light.timeoutS, 8);
  assert.deepEqual(table.CLASS_LIMITS.heavy.timeoutS, 40);
  assert.deepEqual(table.CLASS_LIMITS.ops.timeoutS, 8);
  const ids = new Set(table.GATEWAY_ROUTES.map((r) => r.id));
  assert.equal(ids.size, 46, 'ids are unique');
  access.assertTableConsistent();
});

test('the generated table equals docs/contracts/route-policy.json (when the policy file is at hand)', { skip: !process.env.POLICY_JSON }, () => {
  const p = JSON.parse(fs.readFileSync(process.env.POLICY_JSON, 'utf8'));
  assert.equal(p.gateway.length, table.GATEWAY_ROUTES.length);
  for (const r of p.gateway) {
    const t = table.GATEWAY_ROUTES.find((x) => x.id === r.id);
    assert.ok(t, `route ${r.id} is in the table`);
    assert.equal(t.method, r.method, r.id);
    assert.equal(t.path, r.path, r.id);
    assert.deepEqual([...t.roles], p.role_sets[r.roles], r.id);
    assert.equal(t.scope, r.scope, r.id);
    assert.equal(t.cls, r.class, r.id);
    assert.equal(t.audit, r.audit, r.id);
    assert.equal(t.cache, r.cache, r.id);
    assert.equal(t.csrf, !!r.csrf, r.id);
    assert.equal(t.asOf, r.as_of || 'none', r.id);
    assert.equal(t.legacy, r.legacy, r.id);
    assert.equal(t.auditParam, r.audit_param, r.id);
  }
  assert.equal(table.NOT_EXPOSED.length, p.not_exposed.length);
  assert.equal(p.defaults.per_user_in_flight, table.PER_USER_IN_FLIGHT);
  for (const c of ['light', 'heavy', 'ops']) assert.equal(p.defaults.classes[c].timeout_s, table.CLASS_LIMITS[c].timeoutS);
});

test('matchRoute: exact, parameter, trailing slash, HEAD, wrong method, unknown', () => {
  const m = (method, p) => access.matchRoute(method, p);
  assert.equal(m('GET', '/m/lab/meta').route.id, 'lab.meta');
  assert.equal(m('GET', '/m/lab/price/units').route.id, 'lab.price_units');
  assert.equal(m('GET', '/m/lab/price').route.id, 'lab.price');
  assert.equal(m('GET', '/m/lab/vinprice/estimate').route.id, 'lab.vinprice_estimate');
  assert.equal(m('GET', '/m/models').route.id, 'models.list');
  const card = m('GET', '/m/models/resale.blend');
  assert.equal(card.route.id, 'models.card');
  assert.deepEqual(card.params, { card_id: 'resale.blend' });
  assert.equal(m('GET', '/m/glossary').route.id, 'models.glossary');
  const vin = m('GET', '/m/vin/4T1BF1FK2EU336816/profile');
  assert.equal(vin.route.id, 'vin.profile');
  assert.equal(vin.params.vin, '4T1BF1FK2EU336816');
  assert.equal(m('GET', '/m/vin/4T1BF1FK2EU336816').route.id, 'vin.answer');
  assert.equal(m('GET', '/m/ops/legacy/').route.id, 'ops.legacy_monitor');
  assert.equal(m('GET', '/m/ops/legacy').route.id, 'ops.legacy_monitor', 'with or without the trailing slash');
  assert.equal(m('GET', '/m/ops/legacy/outcomes').route.id, 'ops.legacy_outcomes');
  assert.equal(m('HEAD', '/m/lab/meta').route.id, 'lab.meta', 'HEAD matches the GET route');
  assert.equal(m('POST', '/m/ops/jobs').route.id, 'ops.enqueue');
  assert.equal(m('GET', '/m/ops/jobs'), null, 'a POST route does not answer GET');
  assert.equal(m('POST', '/m/lab/meta'), null);
  assert.equal(m('DELETE', '/m/lab/meta'), null);
  assert.equal(m('GET', '/m/nothing'), null);
  assert.equal(m('GET', '/m/lab/meta/extra'), null);
  assert.equal(m('GET', '/m'), null);
  assert.equal(m('GET', '/auth/me'), null);
});

test('matchRoute: the routes the policy does not expose are not routes', () => {
  for (const p of ['/m/lab/analyst/break', '/m/lab/narrate', '/m/lab/models', '/m/lab/models/resale.blend', '/m/lab/glossary', '/m/search', '/m/myauto', '/m/price-path', '/m/jobs/j1', '/livez', '/readyz']) {
    assert.equal(access.matchRoute('GET', p), null, p);
  }
  assert.equal(access.isNotExposed('GET', '/m/lab/narrate'), true);
  assert.equal(access.isNotExposed('GET', '/m/lab/meta'), false);
});

test('matchRoute: odd paths are refused, never normalised', () => {
  const m = (p) => access.matchRoute('GET', p);
  for (const p of ['/m/lab/../lab/meta', '/m/lab/./meta', '/m//lab/meta', '/m/lab/%2e%2e/meta', '/m/lab/%2E/meta', '/m/lab%2Fmeta', '/m/lab/meta%00', '/m/lab/me%5Cta', '/m/lab/%E0%A4%A', '/m/lab/meta%0a']) {
    assert.equal(m(p), null, p);
  }
  assert.equal(m('/m/lab/meta/').route.id, 'lab.meta', 'a trailing slash is not odd');
  assert.equal(m('/m/lab/meta?x=1').route.id, 'lab.meta', 'the query is not part of the path');
});

test('path parameters are checked against their pattern', () => {
  const bad = access.matchRoute('GET', '/m/vin/ab-cd');
  assert.equal(bad.badParam, 'vin');
  assert.equal(access.matchRoute('GET', '/m/vin/' + 'A'.repeat(33)).badParam, 'vin');
  assert.equal(access.matchRoute('GET', '/m/models/-x').badParam, 'card_id');
  assert.equal(access.matchRoute('GET', '/m/ops/runs/12').route.id, 'ops.run');
  assert.equal(access.matchRoute('GET', '/m/models/a%20b').badParam, 'card_id');
});

test('fillTemplate encodes every value and keeps the trailing slash of the template', () => {
  assert.equal(access.fillTemplate('/api/vin/{vin}/profile', { vin: 'ABC123' }), '/api/vin/ABC123/profile');
  assert.equal(access.fillTemplate('/m/ops/legacy/', {}), '/m/ops/legacy/');
  assert.equal(access.fillTemplate('/api/models/{card_id}', { card_id: 'a b/c' }), '/api/models/a%20b%2Fc');
  assert.throws(() => access.fillTemplate('/x/{nope}', {}));
});

test('role gating: the roles of the policy', () => {
  const r = (id) => table.GATEWAY_ROUTES.find((x) => x.id === id);
  assert.equal(access.mayCallRoute(r('lab.meta'), 'expert'), true);
  assert.equal(access.mayCallRoute(r('ops.monitor'), 'expert'), false);
  assert.equal(access.mayCallRoute(r('ops.monitor'), 'admin'), true);
  assert.equal(access.mayCallRoute(r('ops.enqueue'), 'admin'), false);
  assert.equal(access.mayCallRoute(r('ops.enqueue'), 'superadmin'), true);
  assert.equal(access.mayCallRoute(r('lab.meta'), undefined), false);
  assert.equal(access.mayCallRoute(r('lab.meta'), 'viewer'), false, 'a role the contract does not know has no access');
});

// ---------------------------------------------------------------------------------------------------------------- as_of mapping
test('mapQuery: as_of is renamed to the upstream spelling and the rest of the query is untouched', () => {
  const q = svc.mapQuery;
  assert.deepEqual(q('unit=TOYOTA%20Camry%20%5BXV50%5D&as_of=2026-10-12&lang=en', 'asof'), { query: 'unit=TOYOTA%20Camry%20%5BXV50%5D&asof=2026-10-12&lang=en', asOf: '2026-10-12' });
  assert.deepEqual(q('vin=X&asof=2026-10-20', 'as_of'), { query: 'vin=X&as_of=2026-10-20', asOf: '2026-10-20' });
  assert.deepEqual(q('as_of=2026-10-20&asof=2026-01-01', 'asof').query, 'asof=2026-10-20', 'both spellings: the new one wins');
  assert.deepEqual(q('asof=2026-01-01&as_of=2026-10-20&x=1', 'as_of').query, 'as_of=2026-10-20&x=1');
  assert.deepEqual(q('grain=market', 'asof'), { query: 'grain=market', asOf: undefined });
  assert.deepEqual(q('as_of=&x=1', 'asof'), { query: 'asof=&x=1', asOf: undefined }, 'an empty value is forwarded as the upstream reads it (absent)');
  assert.deepEqual(q('as_of=2026-10-20', 'none'), { query: 'as_of=2026-10-20' }, 'a route without as_of is not touched');
  assert.deepEqual(q('', 'asof'), { query: '' });
});

test('mapQuery: a value that is not a real day is 422 as_of_invalid and is never echoed', () => {
  for (const v of ['2026-13-01', '2026-02-30', 'yesterday', '2026-1-1', '20261020', '2026-10-20T00:00:00Z', '2026-10-20%20']) {
    let err;
    try { svc.mapQuery(`as_of=${v}`, 'asof'); } catch (e) { err = e; }
    assert.ok(err, v);
    const out = renderError(err, 'rid-1');
    assert.equal(out.status, 422, v);
    assert.equal(out.body.code, 'as_of_invalid', v);
    assert.equal(JSON.stringify(out.body).includes(decodeURIComponent(v).trim()), false, 'the value is not echoed: ' + v);
    assert.deepEqual(out.body.details, [{ field: 'as_of', issue: 'as_of_invalid' }]);
  }
  assert.equal(svc.isCalendarDate('2024-02-29'), true);
  assert.equal(svc.isCalendarDate('2026-02-29'), false);
});

test('mapQuery: control characters and absurd length are refused', () => {
  assert.throws(() => svc.mapQuery('a=b%0A&c=\u0001', 'none'));
  assert.throws(() => svc.mapQuery('a=' + 'x'.repeat(9000), 'none'));
  assert.equal(renderError((() => { try { svc.mapQuery('a=' + 'x'.repeat(9000), 'none'); } catch (e) { return e; } })(), 'r').status, 414);
});

// ---------------------------------------------------------------------------------------------------------------- route table
// The route-table tests below use a legacy table on purpose: GATEWAY_ALLOW_LEGACY=1 is the explicit flag every environment now needs for one.
const env = (m = {}) => (k) => ({ GATEWAY_ALLOW_LEGACY: '1', ...m })[k];
const base = () => ({
  version: 1,
  upstreams: {
    'lab-legacy': { kind: 'legacy', url: 'http://127.0.0.1:8099', max_in_flight: 3 },
    'oracle-legacy': { kind: 'legacy', url: 'http://127.0.0.1:8110' },
    models: { kind: 'platform', url: 'http://127.0.0.1:8199', url_env: 'MODELS_URL' },
  },
  rules: [
    { match: '/m/vin/*', to: 'oracle-legacy' },
    { match: '/m/glossary', to: 'models' },
    { match: '/m/*', to: 'lab-legacy' },
  ],
});

test('route table: first matching rule wins; prefix, exact and catch-all', () => {
  const c = cfgmod.parseGatewayConfig(base(), env(), 't');
  assert.equal(c.resolve('/m/vin/ABC').name, 'oracle-legacy');
  assert.equal(c.resolve('/m/vin/ABC/prices').name, 'oracle-legacy');
  assert.equal(c.resolve('/m/vin').name, 'oracle-legacy', 'the prefix rule also fits the bare prefix');
  assert.equal(c.resolve('/m/glossary').name, 'models');
  assert.equal(c.resolve('/m/glossary/').name, 'models');
  assert.equal(c.resolve('/m/glossaryx').name, 'lab-legacy');
  assert.equal(c.resolve('/m/lab/meta').name, 'lab-legacy');
  assert.equal(c.resolve('/m/vinx/y').name, 'lab-legacy', 'a prefix rule fits whole segments only');
  assert.equal(c.usesPlatform(), true);
  assert.equal(cfgmod.parseGatewayConfig({ ...base(), rules: [{ match: '/m/*', to: 'lab-legacy' }] }, env(), 't').usesPlatform(), false);
});

test('route table: url_env replaces the url; max_in_flight and ready_path are read', () => {
  const c = cfgmod.parseGatewayConfig(base(), env({ MODELS_URL: 'http://models.internal:8099' }), 't');
  assert.equal(c.upstreams.get('models').url.origin, 'http://models.internal:8099');
  assert.equal(c.upstreams.get('lab-legacy').maxInFlight, 3);
  assert.equal(c.upstreams.get('models').readyPath, '/readyz');
  assert.equal(cfgmod.parseGatewayConfig(base(), env(), 't').upstreams.get('models').url.origin, 'http://127.0.0.1:8199');
});

test('route table: every mistake is refused with a message that says what and where', () => {
  const bad = (mut, re) => {
    const b = base();
    mut(b);
    assert.throws(() => cfgmod.parseGatewayConfig(b, env(), 't'), re);
  };
  bad((b) => { b.versoin = 1; }, /unknown key "versoin"/);
  bad((b) => { b.version = 2; }, /version must be 1/);
  bad((b) => { b.upstreams.models.knd = 'x'; }, /unknown key "knd"/);
  bad((b) => { b.upstreams.models.kind = 'weird'; }, /kind must be/);
  bad((b) => { b.upstreams['lab-legacy'].url = 'http://10.0.0.5:8099'; }, /legacy upstream must be on loopback/);
  bad((b) => { b.upstreams.models.url = 'http://u:p@127.0.0.1:8199'; }, /credentials/);
  bad((b) => { b.upstreams.models.url = 'http://127.0.0.1:8199/api'; }, /origin only/);
  bad((b) => { b.upstreams.models.url = 'ftp://127.0.0.1'; }, /http or https/);
  bad((b) => { b.upstreams.models.url = 'not a url'; }, /is not a URL/);
  bad((b) => { b.upstreams['lab-legacy'].max_in_flight = 0; }, /max_in_flight/);
  bad((b) => { b.upstreams.models.ready_path = 'readyz'; }, /ready_path/);
  bad((b) => { b.upstreams.models.url_env = 'lower'; }, /environment key name/);
  bad((b) => { b.rules[0].to = 'nowhere'; }, /must name one of the upstreams/);
  bad((b) => { b.rules[0].match = '/api/*'; }, /match "\/api\/\*"/);
  bad((b) => { b.rules[0].extra = 1; }, /unknown key "extra"/);
  bad((b) => { b.rules.pop(); }, /LAST rule must be "\/m\/\*"/);
  bad((b) => { b.rules = []; }, /non-empty/);
  assert.throws(() => cfgmod.parseGatewayConfig(null, env(), 't'), /not a JSON object/);
  assert.throws(() => cfgmod.parseGatewayConfig([], env(), 't'), /not a JSON object/);
});

test('a STAGE process refuses a live service port in a legacy upstream, unless the run is explicitly approved (Phase 2 review)', () => {
  // the shipped day-1 table names the live Lab :8099, Oracle :8110 and monitor :8600
  assert.throws(() => cfgmod.parseGatewayConfig(base(), env({ VIN_STAGE: '1' }), 't'), /LIVE service port.*stage process/);
  const mon = base();
  mon.upstreams['lab-legacy'].url = 'http://127.0.0.1:8600';
  assert.throws(() => cfgmod.parseGatewayConfig(mon, env({ VIN_STAGE: '1', ALLOW_LIVE_LEGACY_READS: '0' }), 't'), /LIVE service port/);
  // approved for this run
  assert.doesNotThrow(() => cfgmod.parseGatewayConfig(base(), env({ VIN_STAGE: '1', ALLOW_LIVE_LEGACY_READS: '1' }), 't'));
  // a stage stub upstream on a stage port is fine, and so is the live demo's own process (VIN_STAGE unset)
  const stub = base();
  for (const u of Object.values(stub.upstreams)) if (u.kind === 'legacy') u.url = 'http://127.0.0.1:3194';
  assert.doesNotThrow(() => cfgmod.parseGatewayConfig(stub, env({ VIN_STAGE: '1' }), 't'));
  assert.doesNotThrow(() => cfgmod.parseGatewayConfig(base(), env(), 't'));
  // the all-models table (what the stage runs) never trips it
  const all = base();
  all.rules = all.rules.map((r) => ({ ...r, to: 'models' }));
  assert.doesNotThrow(() => cfgmod.parseGatewayConfig(all, env({ VIN_STAGE: '1' }), 't'));
});

test('the shipped gateway.routes.json is valid and routes everything to the local Python app (never the live services)', () => {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'dist', 'gateway', 'gateway.routes.json'), 'utf8'));
  const none = (k) => ({})[k];
  const c = cfgmod.parseGatewayConfig(raw, none, 'shipped');
  for (const p of ['/m/vin/X', '/m/lab/meta', '/m/models', '/m/glossary', '/m/ops/monitor']) {
    assert.equal(c.resolve(p).kind, 'platform', p);
    assert.equal(c.resolve(p).url.origin, 'http://127.0.0.1:8199', p);
  }
  assert.equal(c.usesPlatform(), true);
  // it also loads in a stage process with no flag at all
  assert.doesNotThrow(() => cfgmod.parseGatewayConfig(raw, (k) => ({ VIN_STAGE: '1' })[k], 'shipped'));
  // a flip back to a legacy upstream is refused without the explicit flag, and accepted with it
  raw.rules[2].to = 'lab-legacy';
  assert.throws(() => cfgmod.parseGatewayConfig(raw, none, 'flipped'), /GATEWAY_ALLOW_LEGACY=1/);
  assert.equal(cfgmod.parseGatewayConfig(raw, env(), 'flipped').resolve('/m/lab/meta').kind, 'legacy');
});

test('the route table is re-read when its file changes, and a bad edit keeps the good table', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p21-routes-'));
  const f = path.join(dir, 'routes.json');
  fs.writeFileSync(f, JSON.stringify(base()));
  const stub = { get: (k) => (k === 'GATEWAY_ROUTES_FILE' ? f : k === 'GATEWAY_ALLOW_LEGACY' ? '1' : undefined) };
  const s = new cfgmod.GatewayConfigService(stub);
  assert.equal(s.current().resolve('/m/lab/meta').name, 'lab-legacy');
  const b = base();
  b.rules[2].to = 'models';
  fs.writeFileSync(f, JSON.stringify(b));
  await sleep(1100);
  assert.equal(s.current().resolve('/m/lab/meta').name, 'models', 'one word changed, no restart');
  fs.writeFileSync(f, '{ not json');
  await sleep(1100);
  assert.equal(s.current().resolve('/m/lab/meta').name, 'models', 'the table in force stays');
  assert.match(s.status().error, /JSON|Unexpected|position/i);
  fs.writeFileSync(f, JSON.stringify(base()));
  await sleep(1100);
  assert.equal(s.current().resolve('/m/lab/meta').name, 'lab-legacy');
  assert.equal(s.status().error, null);
  assert.throws(() => new cfgmod.GatewayConfigService({ get: (k) => (k === 'GATEWAY_ROUTES_FILE' ? path.join(dir, 'missing.json') : undefined) }), /ENOENT/, 'a named file that is missing is an error, not a fallback');
  fs.writeFileSync(f, '{ bad');
  assert.throws(() => new cfgmod.GatewayConfigService(stub), /JSON|Unexpected|position/i, 'a bad file at boot refuses to start');
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------------------------------------------- signer
function keypair(curve = 'prime256v1') {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: curve });
  return { b64: Buffer.from(privateKey.export({ type: 'pkcs8', format: 'pem' })).toString('base64'), publicKey };
}
const b64uJson = (s) => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));

test('the signer makes the exact ES256 assertion of the contract', () => {
  const { b64, publicKey } = keypair();
  const sg = new signer.AssertionSigner(b64, 'vin-nest-202610');
  const t = sg.sign({ id: 7, email: 'a@b.test', role: 'admin' }, 'rid-123', 1_800_000_000);
  const [h, c, s] = t.split('.');
  assert.deepEqual(b64uJson(h), { alg: 'ES256', typ: 'JWT', kid: 'vin-nest-202610' }, 'header: exactly alg, typ, kid');
  const claims = b64uJson(c);
  assert.deepEqual(Object.keys(claims).sort(), ['aud', 'email', 'exp', 'iat', 'iss', 'kid', 'rid', 'role', 'scopes', 'sub'], 'claims: exactly the contract set');
  assert.equal(claims.iss, 'vin-nest');
  assert.equal(claims.aud, 'vin-models');
  assert.equal(claims.sub, '7', 'sub is a decimal string');
  assert.equal(claims.role, 'admin');
  assert.deepEqual(claims.scopes, ['models:read', 'vin:read', 'ops:read']);
  assert.equal(claims.rid, 'rid-123');
  assert.equal(claims.exp - claims.iat, 60, 'exp = iat + 60 exactly');
  assert.equal(claims.kid, 'vin-nest-202610', 'the claim mirrors the header kid');
  const sig = Buffer.from(s, 'base64url');
  assert.equal(sig.length, 64, 'raw R||S, not DER');
  assert.equal(crypto.verify('sha256', Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, sig), true);
  const tampered = `${h}.${Buffer.from(JSON.stringify({ ...claims, role: 'superadmin' })).toString('base64url')}.${s}`;
  const [th, tc, ts] = tampered.split('.');
  assert.equal(crypto.verify('sha256', Buffer.from(`${th}.${tc}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(ts, 'base64url')), false);
});

test('the scope set of each role is exactly the contract table', () => {
  const { b64 } = keypair();
  const sg = new signer.AssertionSigner(b64, 'kid-one');
  const scopes = (role) => b64uJson(sg.sign({ id: 1, email: 'e@x.test', role }, 'r').split('.')[1]).scopes;
  assert.deepEqual(scopes('expert'), ['models:read', 'vin:read']);
  assert.deepEqual(scopes('admin'), ['models:read', 'vin:read', 'ops:read']);
  assert.deepEqual(scopes('superadmin'), ['models:read', 'vin:read', 'ops:read', 'ops:run']);
  assert.throws(() => sg.sign({ id: 1, email: 'e@x.test', role: 'viewer' }, 'r'), /no assertion for role/);
});

test('two assertions for two requests differ (never reused) and the clock is read per call', () => {
  const { b64 } = keypair();
  const sg = new signer.AssertionSigner(b64, 'kid-one');
  const a = sg.sign({ id: 1, email: 'e@x.test', role: 'expert' }, 'r1');
  const b = sg.sign({ id: 1, email: 'e@x.test', role: 'expert' }, 'r2');
  assert.notEqual(a, b);
  const iat = b64uJson(a.split('.')[1]).iat;
  assert.ok(Math.abs(iat - Math.floor(Date.now() / 1000)) <= 2);
});

test('the signer refuses a key that is not a P-256 key, and says which key, never the value', () => {
  const secret = 'SUPERSECRETVALUE';
  const p384 = keypair('secp384r1').b64;
  assert.throws(() => new signer.AssertionSigner(p384, 'kid-one'), (e) => /P-256/.test(e.message) && !e.message.includes(p384));
  const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  assert.throws(() => new signer.AssertionSigner(Buffer.from(rsa).toString('base64'), 'kid-one'), /P-256/);
  assert.throws(() => new signer.AssertionSigner(Buffer.from(secret).toString('base64'), 'kid-one'), (e) => /ASSERTION_PRIVATE_KEY/.test(e.message) && !e.message.includes(secret) && !e.message.includes(Buffer.from(secret).toString('base64')));
  assert.throws(() => new signer.AssertionSigner('!!!', 'kid-one'), /ASSERTION_PRIVATE_KEY/);
  const { b64 } = keypair();
  for (const kid of ['', 'AB', 'x', 'Upper-Case', '-lead', 'has space', 'a'.repeat(40)]) assert.throws(() => new signer.AssertionSigner(b64, kid), /ASSERTION_KID/, JSON.stringify(kid));
});

test('signerFromEnv: none, both, or an error naming the missing half', () => {
  const { b64 } = keypair();
  assert.equal(signer.signerFromEnv(env()), null);
  assert.equal(signer.signerFromEnv(env({ ASSERTION_PRIVATE_KEY: b64, ASSERTION_KID: 'kid-one' })).kid, 'kid-one');
  assert.throws(() => signer.signerFromEnv(env({ ASSERTION_KID: 'kid-one' })), /ASSERTION_PRIVATE_KEY is empty/);
  assert.throws(() => signer.signerFromEnv(env({ ASSERTION_PRIVATE_KEY: b64 })), /ASSERTION_KID is empty/);
});

// ---------------------------------------------------------------------------------------------------------------- limiter
test('limiter: places up to the limit, the rest wait, a release hands the place on', async () => {
  const l = new KeyedLimiter(4, 500);
  const r1 = await l.acquire('u', 2);
  const r2 = await l.acquire('u', 2);
  assert.equal(l.active('u'), 2);
  let got = false;
  const p = l.acquire('u', 2).then((r) => { got = true; return r; });
  await sleep(30);
  assert.equal(got, false, 'the third waits');
  assert.equal(l.waiting('u'), 1);
  r1();
  const r3 = await p;
  assert.equal(got, true);
  assert.equal(l.active('u'), 2, 'the place passed to the waiter');
  r1(); // a second release is harmless
  assert.equal(l.active('u'), 2);
  r2(); r3();
  assert.equal(l.active('u'), 0);
  assert.equal(l.totalActive(), 0);
});

test('limiter: keys are independent; a full queue and a timeout reject', async () => {
  const l = new KeyedLimiter(1, 80);
  const a = await l.acquire('a', 1);
  const b = await l.acquire('b', 1);
  const w = l.acquire('a', 1);
  await assert.rejects(l.acquire('a', 1), (e) => e instanceof LimitRejected && e.reason === 'queue_full');
  await assert.rejects(w, (e) => e instanceof LimitRejected && e.reason === 'timeout');
  assert.equal(l.waiting('a'), 0);
  a(); b();
  assert.equal(l.totalActive(), 0);
  const l0 = new KeyedLimiter(5, 0);
  const x = await l0.acquire('k', 1);
  await assert.rejects(l0.acquire('k', 1), (e) => e.reason === 'queue_full', 'no wait allowed: refused at once');
  x();
});

test('limiter: a waiter whose client went away is dropped and never holds a place', async () => {
  const l = new KeyedLimiter(3, 1000);
  const a = await l.acquire('k', 1);
  const ac = new AbortController();
  const w = l.acquire('k', 1, ac.signal);
  ac.abort();
  await assert.rejects(w, (e) => e.reason === 'aborted');
  assert.equal(l.waiting('k'), 0);
  a();
  assert.equal(l.active('k'), 0);
  const pre = new AbortController();
  pre.abort();
  await assert.rejects(l.acquire('k', 1, pre.signal), (e) => e.reason === 'aborted');
  assert.equal(l.active('k'), 0);
});

test('limiter: a burst never exceeds the limit', async () => {
  const l = new KeyedLimiter(50, 2000);
  let now = 0, peak = 0;
  await Promise.all(Array.from({ length: 30 }, async () => {
    const r = await l.acquire('u', 3);
    now++; peak = Math.max(peak, now);
    await sleep(5);
    now--;
    r();
  }));
  assert.equal(peak, 3);
  assert.equal(l.totalActive(), 0);
});

// ---------------------------------------------------------------------------------------------------------------- stale cache
test('stale cache: LRU by bytes, entry limit, age limit', () => {
  const c = new StaleCache(100, 60, 1000);
  const ans = (n, at = 1000) => ({ status: 200, headers: {}, body: Buffer.alloc(n), storedAt: at });
  assert.equal(c.set('a', ans(50)), true);
  assert.equal(c.set('b', ans(40)), true);
  assert.equal(c.set('big', ans(61)), false, 'over the entry limit');
  c.get('a', 1500); // a becomes the most recent
  c.set('c', ans(40), 1000);
  assert.equal(c.get('b', 1500), null, 'the least recently used went first');
  assert.ok(c.get('a', 1500));
  assert.ok(c.get('c', 1500));
  assert.equal(c.get('a', 3000), null, 'older than the age limit');
  assert.ok(c.stats().bytes <= 100);
  c.set('c', ans(10, 5000));
  assert.equal(c.stats().entries, 1);
});

// ---------------------------------------------------------------------------------------------------------------- upstream errors
const E = (o) => renderError(uerr.errorFromUpstream({ routeId: 'lab.meta', kind: 'platform', body: Buffer.from(''), ...o }), 'rid-9');
const J = (o) => Buffer.from(JSON.stringify(o));

test('platform: any 401 is 502 upstream_auth_failed and never a user logout', () => {
  for (const body of [J({ code: 'assertion_invalid', message: 'x' }), J({ code: 'assertion_expired' }), Buffer.from('nope'), Buffer.from('')]) {
    const r = E({ status: 401, body });
    assert.equal(r.status, 502);
    assert.equal(r.body.code, 'upstream_auth_failed');
    assert.equal(r.body.rid, 'rid-9');
  }
});

test('platform: a 4xx envelope passes with its status, code, params and retry', () => {
  let r = E({ status: 404, routeId: 'vin.answer', body: J({ code: 'vin_not_found', message: 'We do not have this VIN yet.' }) });
  assert.deepEqual([r.status, r.body.code], [404, 'vin_not_found']);
  r = E({ status: 422, body: J({ code: 'as_of_before_data', message: 'too early', params: { earliest: '2024-01-02' } }) });
  assert.deepEqual([r.status, r.body.code, r.body.params], [422, 'as_of_before_data', { earliest: '2024-01-02' }]);
  r = E({ status: 429, body: J({ code: 'route_class_full', message: 'busy', retry_after_s: 3 }) });
  assert.deepEqual([r.status, r.body.code, r.body.retry_after_s, r.headers['Retry-After']], [429, 'route_class_full', 3, '3']);
  r = E({ status: 403, body: J({ code: 'forbidden_role', message: 'drift' }) });
  assert.deepEqual([r.status, r.body.code], [403, 'forbidden_role']);
  r = E({ status: 422, body: J({ code: 'validation_failed', message: 'bad', details: [{ field: 'unit', issue: 'missing' }, { nope: 1 }] }) });
  assert.deepEqual(r.body.details, [{ field: 'unit', issue: 'missing' }]);
  r = E({ status: 404, body: J({ code: 'made_up_code', message: 'x' }) });
  assert.deepEqual([r.status, r.body.code], [404, 'not_found'], 'an unknown code falls back to the status');
});

test('platform: 5xx is 502 upstream_error except busy, models_unavailable and db_unavailable', () => {
  assert.deepEqual(((r) => [r.status, r.body.code])(E({ status: 500, body: J({ code: 'internal_error', message: 'Traceback (most recent call last)' }) })), [502, 'upstream_error']);
  assert.deepEqual(((r) => [r.status, r.body.code])(E({ status: 500, body: Buffer.from('<html>boom</html>') })), [502, 'upstream_error']);
  assert.deepEqual(((r) => [r.status, r.body.code])(E({ status: 502, body: Buffer.from('') })), [502, 'upstream_error']);
  assert.deepEqual(((r) => [r.status, r.body.code])(E({ status: 504, body: Buffer.from('') })), [502, 'upstream_error']);
  let r = E({ status: 503, body: J({ code: 'models_unavailable', message: 'The store is loading.' }) });
  assert.deepEqual([r.status, r.body.code], [503, 'models_unavailable']);
  r = E({ status: 503, body: J({ code: 'db_unavailable', message: 'db' }) });
  assert.deepEqual([r.status, r.body.code], [503, 'db_unavailable']);
  r = E({ status: 503, body: J({ code: 'busy', message: 'full' }) });
  assert.deepEqual([r.status, r.body.code, r.body.retry_after_s], [503, 'busy', 5]);
  const msg = E({ status: 500, body: J({ code: 'internal_error', message: 'select * from users /home/someone/x.py' }) }).body.message;
  assert.doesNotMatch(msg, /select|home/);
});

test('legacy: FastAPI answers become the platform body; a VIN route 404 says vin_not_found; 5xx never leaks', () => {
  const L = (o) => E({ kind: 'legacy', ...o });
  let r = L({ status: 404, routeId: 'vin.answer', body: J({ detail: '4T1BF1FK2EU336816 is not in vin-central' }) });
  assert.deepEqual([r.status, r.body.code], [404, 'vin_not_found']);
  assert.doesNotMatch(r.body.message, /4T1B/, 'the VIN is not echoed back');
  r = L({ status: 404, routeId: 'lab.price', body: J({ detail: 'unknown unit TOYOTA Nope' }) });
  assert.deepEqual([r.status, r.body.code, r.body.message], [404, 'not_found', 'unknown unit TOYOTA Nope']);
  r = L({ status: 422, body: J({ detail: [{ type: 'missing', loc: ['query', 'unit'], msg: 'Field required', input: null }, { type: 'int_parsing', loc: ['query', 'year'], msg: 'Input should be a valid integer', input: 'secret-input' }] }) });
  assert.equal(r.status, 422);
  assert.equal(r.body.code, 'validation_failed');
  assert.deepEqual(r.body.details.map((d) => [d.field, d.issue]), [['unit', 'missing'], ['year', 'int_parsing']]);
  assert.doesNotMatch(JSON.stringify(r.body), /secret-input/, 'the echoed input is never copied');
  r = L({ status: 400, body: J({ detail: 'asof must be a date' }) });
  assert.deepEqual([r.status, r.body.code, r.body.message], [400, 'bad_request', 'asof must be a date']);
  r = L({ status: 500, body: J({ detail: 'Traceback (most recent call last): File "/home/someone/x.py"' }) });
  assert.deepEqual([r.status, r.body.code], [502, 'upstream_error']);
  assert.doesNotMatch(JSON.stringify(r.body), /Traceback|home/);
  r = L({ status: 429, body: J({ detail: 'slow down' }), retryAfterS: 4 });
  assert.deepEqual([r.status, r.body.code, r.body.retry_after_s], [429, 'rate_limited', 4]);
  r = L({ status: 404, body: Buffer.from('<html>') });
  assert.deepEqual([r.status, r.body.code], [404, 'not_found']);
});

test('safeMessage: one line, cut, and never a trace or a path', () => {
  assert.equal(uerr.safeMessage('a\nb\tc', 'f'), 'a b c');
  assert.equal(uerr.safeMessage('x'.repeat(400), 'f').length, 300);
  for (const bad of ['Traceback (most recent call last)', 'see /home/someone/a.py', 'at foo (/x/y.js:1:2)', 'postgres://u:p@h/db', '/Users/x/y', 'node_modules/foo']) assert.equal(uerr.safeMessage(bad, 'fallback'), 'fallback', bad);
  assert.equal(uerr.safeMessage(5, 'f'), 'f');
  assert.equal(uerr.safeMessage('   ', 'f'), 'f');
});

test('which upstream statuses may be answered from the stale cache', () => {
  assert.equal(uerr.isUpstreamFailureStatus('platform', 500), true);
  assert.equal(uerr.isUpstreamFailureStatus('platform', 503), true);
  assert.equal(uerr.isUpstreamFailureStatus('platform', 401), true);
  assert.equal(uerr.isUpstreamFailureStatus('platform', 404), false);
  assert.equal(uerr.isUpstreamFailureStatus('platform', 422), false);
  assert.equal(uerr.isUpstreamFailureStatus('legacy', 401), false);
});

// ---------------------------------------------------------------------------------------------------------------- readiness
test('warmingReason: only a warm-up is a 202; everything else is the upstream’s own answer', () => {
  const R = (o) => ({ reachable: true, ready: false, reason: null, state: null, skewS: null, generation: null, checkedAt: 0, ...o });
  assert.equal(warmingReason(R({ reason: 'store_loading', state: 'loading' })), 'store_loading');
  assert.equal(warmingReason(R({ reason: 'starting', state: 'starting' })), 'store_loading');
  assert.equal(warmingReason(R({ state: 'loading' })), 'store_loading');
  assert.equal(warmingReason(R({ state: 'swapping' })), 'pointer_swapping');
  assert.equal(warmingReason(R({ ready: true, state: 'ready' })), null);
  assert.equal(warmingReason(R({ ready: true, state: 'swapping' })), null, 'a swap serves from the old store: not a warm-up');
  assert.equal(warmingReason(R({ reason: 'db_unavailable', state: 'loading' })), null);
  assert.equal(warmingReason(R({ reason: 'pointer_missing' })), null);
  assert.equal(warmingReason(R({ reachable: false, reason: 'store_loading' })), null);
});

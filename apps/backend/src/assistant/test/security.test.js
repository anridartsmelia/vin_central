'use strict';
// The assistant's secrets and infrastructure scanner, the redaction of tool results and answers, the knowledge packs,
// the shaping of tool results, number tracing, input validation and the loopback-only platform client. No network, no database.
//   node --test src/assistant/test/security.test.js      (needs `nest build` first)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const dist = (p) => require(path.join(__dirname, '..', '..', '..', 'dist', p));
const { scanKnowledge, redactText, StreamRedactor, REDACTED } = dist('assistant/security/scanner');
const { KnowledgeBase, PACK_FILES } = dist('assistant/knowledge/knowledge');
const { shapeForEngine } = dist('assistant/tools/shape');
const { untracedNumbers } = dist('assistant/provenance');
const { validateInput } = dist('assistant/tools/validate');
const { checkSelfUrl, safePath, LoopbackPlatformClient } = dist('assistant/tools/platform-client');
const { RULES } = dist('assistant/prompts');

const SRC_PACKS = path.join(__dirname, '..', 'knowledge');
const DIST_PACKS = path.join(__dirname, '..', '..', '..', 'dist', 'assistant', 'knowledge');
const readPacks = (dir) => Object.fromEntries(PACK_FILES.map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));

// Strings a pack or a tool result must never carry. Built by concatenation so no secret-looking literal sits in this file.
const PLANTED = {
  ipv4: 'the box is at 10.' + '36.0.14 now',
  ipv6: 'listen on fe80:0:0:0:200:f8ff:fe21:67cf please',
  loopback: 'open http-less local' + 'host for it',
  url: 'see https://' + 'gitlab.example.com/x',
  hostname: 'the api is on vin-central-test.cauc' + 'asusauto.com today',
  port: 'the door is port ' + '3103 for stage',
  hostport: 'call db' + ':5434 then',
  path: 'logs are in /home/' + 'someone/platform/logs',
  homepath: 'the file ~/' + 'platform/env/x',
  envfile: 'keep it in .' + 'env.local',
  anthropic: 'key sk-' + 'ant-api03-abcdefghijklmnop',
  jwt: 'token eyJ' + 'hbGciOiJIUzI1NiJ9.eyJzdWIiOjF9.c2lnbmF0dXJlLXN0cmluZw',
  pem: '-----BEGIN ' + 'PRIVATE KEY-----',
  credential: 'pass' + 'word: hunter2hunter2',
  envassign: 'DATABASE' + '_URL=postgres://u:p@h/db',
  envname: 'set JWT' + '_SECRET first',
  email: 'mail someone' + '@caucasusauto.com',
  phone: 'call +995 ' + '555 12 34 56',
  long_token: 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0',
};

test('every shipped knowledge pack and the rules pass the strict scan (source and dist copies)', () => {
  for (const dir of [SRC_PACKS, DIST_PACKS]) {
    const kb = new KnowledgeBase(readPacks(dir));
    const st = kb.status();
    assert.equal(st.ok, true, `${dir}: ${JSON.stringify(st.refused)}`);
    for (const role of ['expert', 'admin', 'superadmin']) assert.ok(kb.pack(role).length > 500, role);
  }
  assert.deepEqual(scanKnowledge(RULES, { allowInfraWords: true }), []);
});

test('KnowledgeBase.load() reads the dist packs (the asset rule copied them) and is ready', () => {
  const kb = KnowledgeBase.load(DIST_PACKS);
  assert.equal(kb.status().ok, true);
});

test('the scanner refuses a pack with ANY planted secret or infrastructure detail, and refuses all packs then', () => {
  const clean = readPacks(SRC_PACKS);
  for (const [name, planted] of Object.entries(PLANTED)) {
    const findings = scanKnowledge(`Some text.\n${planted}\nMore text.`);
    assert.ok(findings.length >= 1, `${name} not detected`);
    assert.equal(findings[0].line, 2, `${name} line`);
    assert.ok(findings.every((f) => f.sample.includes('***')), `${name}: the sample must be masked`);
    const kb = new KnowledgeBase({ ...clean, 'admin.md': clean['admin.md'] + '\n' + planted + '\n' });
    assert.equal(kb.status().ok, false, `${name}: pack accepted`);
    assert.equal(kb.pack('expert'), null, `${name}: an expert pack is refused too (one finding refuses all)`);
    assert.equal(kb.system('superadmin', []), null);
  }
});

test('infrastructure words are refused in packs, allowed in the fixed rules only', () => {
  for (const w of ['connect over ssh', 'the VPN drops', 'restart nginx', 'the Postgres cluster', 'deploy to Kubernetes', 'the GPU host', 'rotate the API keys']) {
    assert.ok(scanKnowledge(w).some((f) => f.kind === 'infrastructure'), w);
    assert.equal(scanKnowledge(w, { allowInfraWords: true }).length, 0, w);
  }
  const clean = readPacks(SRC_PACKS);
  assert.equal(new KnowledgeBase({ ...clean, 'common.md': clean['common.md'] + '\nWe connect over ssh.\n' }).status().ok, false);
});

test('a missing pack file refuses everything', () => {
  const clean = readPacks(SRC_PACKS);
  delete clean['superadmin.md'];
  assert.equal(new KnowledgeBase(clean).status().ok, false);
});

test('allowed public data-source domains pass; others do not', () => {
  assert.equal(scanKnowledge('Listings come from myauto.ge and copart.com.').length, 0);
  assert.ok(scanKnowledge('Listings come from internal.caucasusauto.com.').length > 0);
});

test('redactText removes every planted value and keeps ordinary data', () => {
  for (const [name, planted] of Object.entries(PLANTED)) {
    const r = redactText(planted);
    assert.ok(r.count >= 1 && r.text.includes(REDACTED), `${name}: ${r.text}`);
  }
  const data = 'VIN 4T1BF1FK2EU336816, resale $6,437 on 2026-10-21, 120,000 km, 18% VAT, Camry [XV50], 4.5 months, myauto.ge';
  assert.equal(redactText(data).text, data);
});

test('StreamRedactor catches a value split across deltas and never releases it', () => {
  const ip = '10.' + '36.0.14';
  const parts = ['The server ', 'is at 10.', '36.', '0.14 and', ' the key is sk-', 'ant-api03-abcdefgh', 'ijklmnop. Done.'];
  const r = new StreamRedactor();
  let out = '';
  for (const p of parts) out += r.push(p);
  out += r.flush();
  assert.ok(!out.includes(ip), out);
  assert.ok(!/sk-ant/.test(out), out);
  assert.match(out, /The server is at \[removed\] and the key is \[removed\]\. Done\./);
  assert.equal(r.removed, 2);
});

test('StreamRedactor releases a long unbroken token after maxHold, redacted', () => {
  const r = new StreamRedactor(50);
  const out = r.push('x'.repeat(60));
  assert.equal(out.length, 60);
});

test('shapeForEngine drops contact, staff, link and secret fields, redacts strings, caps size', () => {
  const v = {
    vin: '4T1BF1FK2EU336816',
    price_usd: 6437,
    seller_phone: '555123456',
    contact: { email: 'x@y.ge' },
    photos: ['a', 'b'],
    listingUrl: 'https://example.ge/1',
    manager: 'someone',
    expert_login: 'e1',
    note: 'call me at ' + 'someone' + '@caucasusauto.com or see /home/' + 'someone/x',
    rows: Array.from({ length: 50 }, (_, i) => ({ i, text: 'y'.repeat(900) })),
  };
  const s = shapeForEngine(v, { budget: 6000 });
  const j = JSON.parse(s.json);
  assert.equal(j.vin, '4T1BF1FK2EU336816');
  assert.equal(j.price_usd, 6437);
  for (const k of ['seller_phone', 'contact', 'photos', 'listingUrl', 'manager', 'expert_login']) assert.ok(!(k in j), k);
  assert.ok(!s.json.includes('caucasusauto'), 'e-mail redacted');
  assert.ok(!s.json.includes('/home/'), 'path redacted');
  assert.ok(s.json.length <= 6000);
  assert.equal(s.truncated, true);
  assert.ok(j.rows.some((r) => r._total_items === 50), 'says how many items there were');
  const named = JSON.parse(shapeForEngine({ dealers: [{ id: 'GE1319', name: 'Somebody LLC', score: 2.4 }] }, { dropAlso: ['name'] }).json);
  assert.deepEqual(named.dealers[0], { id: 'GE1319', score: 2.4 });
});

test('sp-chat3: plain key names - statistical keys get everyday names, values and other keys stay, no value is lost', () => {
  const { plainKey } = dist('assistant/tools/shape');
  assert.equal(plainKey('median'), 'most_likely');
  assert.equal(plainKey('profit_q10'), 'profit_usual_low');
  assert.equal(plainKey('profit_median_after_holding'), 'profit_most_likely_after_holding');
  assert.equal(plainKey('p_profit'), 'chance_of_profit');
  assert.equal(plainKey('resale_price'), 'resale_price');
  const v = { price: { median: 5885, q25: 5386, q90: 6900, mean: 5970 }, profit_q10: 1563, both: { median: 1, most_likely: 2 }, vin: '4T1BF1FK2EU336816' };
  const plainJ = JSON.parse(shapeForEngine(v, { plainKeys: true }).json);
  assert.deepEqual(plainJ.price, { most_likely: 5885, lower_quarter: 5386, usual_high: 6900, average: 5970 });
  assert.equal(plainJ.profit_usual_low, 1563);
  assert.deepEqual(plainJ.both, { median: 1, most_likely: 2 }, 'a collision keeps the original name');
  assert.deepEqual(JSON.parse(shapeForEngine(v).json), v, 'off by default (the math tools keep the statistical names)');
});

test('untracedNumbers: traced, rounded and percentage numbers pass; invented ones are reported', () => {
  const sources = [JSON.stringify({ resale_usd: 6437.42, months: 4.6, chance: 0.62, km: 120000, year: 2015 }), 'what about 4T1BF1FK2EU336816?'];
  assert.deepEqual(untracedNumbers('Resale is $6,437 (about $6,400), it takes 4.6 months, 62% chance, 120,000 km, model year 2015.', sources), []);
  assert.deepEqual(untracedNumbers('See [car](#/car/vin/4T1BF1FK2EU336816) on 2026-10-21, top 3 dealers.', sources), []);
  assert.deepEqual(untracedNumbers('Resale is $7,900 and it sells in 9.5 months.', sources), ['$7,900', '9.5']);
  // Numbers inside a JSON array are read one by one (they used to be glued by the comma-group rule)
  const arr = [JSON.stringify({ most_likely: [695.5, 702.4, 683.3, 668.4], usual_high: [844.8, 854.3, 856.2, 850.5], sold: [655, 638, 570] })];
  assert.deepEqual(untracedNumbers('About 670 in January, at most about 860; 638 sold.', arr), []);
  assert.deepEqual(untracedNumbers('About 990 in January.', arr), ['990']);
});

test('validateInput: required, types, patterns, ranges and no extra fields', () => {
  const schema = { type: 'object', properties: { vin: { type: 'string', pattern: '^[A-Za-z0-9]{6,17}$' }, repair_usd: { type: 'number', minimum: 0 } }, required: ['vin'], additionalProperties: false };
  assert.equal(validateInput(schema, { vin: '4T1BF1FK2EU336816' }).ok, true);
  assert.equal(validateInput(schema, {}).ok, false);
  assert.equal(validateInput(schema, { vin: '4T1BF1FK2EU336816', admin: true }).ok, false);
  assert.equal(validateInput(schema, { vin: '../../users' }).ok, false);
  assert.equal(validateInput(schema, { vin: 'ABCDEF', repair_usd: -1 }).ok, false);
  assert.equal(validateInput(schema, 'x').ok, false);
});

test('the platform client: loopback base only, safe paths only, Bearer token of the user, GET only, 202 followed', async () => {
  assert.throws(() => checkSelfUrl('http://example.com:3103'));
  assert.throws(() => checkSelfUrl('https://127.0.0.1:3103'));
  assert.throws(() => checkSelfUrl('http://127.0.0.1:3103/api'));
  assert.equal(checkSelfUrl('http://127.0.0.1:3103'), 'http://127.0.0.1:3103');
  assert.equal(safePath('/vehicles/4T1BF1FK2EU336816'), true);
  for (const bad of ['/vehicles/../users', '//evil', '/a?b=1', 'vehicles', '/x/./y']) assert.equal(safePath(bad), false, bad);
  const calls = [];
  let n = 0;
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    n++;
    if (n === 1) return { status: 202, headers: { get: () => null }, text: async () => JSON.stringify({ status: 'pending', status_url: '/api/jobs/j42', poll_after_ms: 500 }) };
    if (url.endsWith('/api/jobs/j42')) return { status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ status: 'succeeded' }) };
    return { status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ resale: 1 }) };
  };
  const c = new LoopbackPlatformClient({ base: 'http://127.0.0.1:3103', token: 'user-token', rid: 'r1', timeoutMs: 2000, pendingWaitMs: 5000, fetchImpl });
  const r = await c.get('/m/lab/vinprice', { vin: 'ABC123', repair: undefined });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { resale: 1 });
  assert.equal(calls[0].url, 'http://127.0.0.1:3103/api/m/lab/vinprice?vin=ABC123');
  for (const x of calls) {
    assert.equal(x.init.method, 'GET');
    assert.equal(x.init.headers.authorization, 'Bearer user-token');
  }
  await assert.rejects(() => c.get('/../etc'), /refused path/);
});

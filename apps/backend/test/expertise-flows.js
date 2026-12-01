/**
 * API flows of the expertise app (/api/expertise), against a private door with the fake AI engine. HOST ONLY.
 *
 *   BASE=http://127.0.0.1:3107 CREDS=<seed.cjs creds.json> VIN=<a collected VIN>  node --test test/expertise-flows.js
 *
 * tools/stage/expertise-flows.sh starts the door (EXPERTISE_AI_FAKE=true, no paid key), seeds the users, picks the VIN and
 * removes the fake check afterwards. Runs in order: later tests read the check the earlier ones created.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const BASE = process.env.BASE;
const VIN = process.env.VIN;
const creds = JSON.parse(fs.readFileSync(process.env.CREDS, 'utf8'));

async function req(method, path, { token, body, headers = {} } = {}) {
  const h = { Accept: 'application/json', ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE}/api${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json, headers: res.headers };
}

async function login(who) {
  const r = await req('POST', '/auth/login', { body: { email: creds[who].email, password: creds[who].password } });
  assert.equal(r.status, 200, `login ${who}`);
  const cookie = (r.headers.get('set-cookie') ?? '').split(';')[0];
  return { token: r.json.accessToken, cookie };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let expert;
let admin;
let checkId;

test('setup: the inputs are there', async () => {
  assert.ok(BASE && VIN && creds.expert && creds.admin, 'BASE, VIN and CREDS must be set');
  expert = await login('expert');
  admin = await login('admin');
});

test('signed out: every expertise route answers 401', async () => {
  for (const [m, p] of [['GET', '/expertise/status'], ['GET', '/expertise/checks'], ['POST', '/expertise/checks'], ['GET', '/expertise/checks/1']]) {
    const r = await req(m, p, m === 'POST' ? { body: { vin: VIN } } : {});
    assert.equal(r.status, 401, `${m} ${p}`);
  }
});

test('status: configured, with the fake engine', async () => {
  const r = await req('GET', '/expertise/status', { token: expert.token });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { configured: true, fake: true });
});

test('a cookie session needs the CSRF header to start a check', async () => {
  const r = await req('POST', '/expertise/checks', { headers: { Cookie: expert.cookie }, body: { vin: VIN } });
  assert.equal(r.status, 403);
  assert.equal(r.json.code, 'csrf_required');
});

test('a VIN that is not one is refused', async () => {
  for (const vin of ['12-34', 'ABC', 'X'.repeat(18), '']) {
    const r = await req('POST', '/expertise/checks', { token: expert.token, body: { vin } });
    assert.equal(r.status, 422, vin);
  }
  const extra = await req('POST', '/expertise/checks', { token: expert.token, body: { vin: VIN, force: true } });
  assert.equal(extra.status, 422, 'an unknown field is refused');
});

test('start: answers at once with the check; the same VIN again is the same check', async () => {
  const r = await req('POST', '/expertise/checks', { token: expert.token, body: { vin: VIN.toLowerCase() } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  checkId = r.json.id;
  assert.equal(r.json.vin, VIN);
  assert.ok(['collecting', 'assessing', 'photos', 'done'].includes(r.json.status), r.json.status);
  assert.deepEqual(r.json.sources.map((s) => s.key), ['nhtsa', 'apiauctions', 'carfax', 'autohelperbot']);
  const again = await req('POST', '/expertise/checks', { token: expert.token, body: { vin: VIN } });
  assert.equal(again.json.id, checkId);
});

test('the check runs to the end: first answer, then the photo answer', async (t) => {
  let v;
  let sawFirst = false;
  const deadline = Date.now() + 240_000;
  for (;;) {
    const r = await req('GET', `/expertise/checks/${checkId}`, { token: expert.token });
    assert.equal(r.status, 200);
    v = r.json;
    if (v.answer && !v.answer.final) sawFirst = true;
    if (v.status === 'done' || v.status === 'error') break;
    assert.ok(Date.now() < deadline, `still ${v.status} after 4 minutes`);
    await sleep(2000);
  }
  assert.equal(v.status, 'done', v.error ?? '');
  assert.equal(v.answer.final, true);
  assert.equal(v.answer.guarantee, 'yes');
  assert.ok(['no', 'suspect'].includes(v.answer.kukla));
  assert.equal(v.answer.checks.length, 5);
  assert.equal(v.answer.dollSignals.length, 5);
  assert.ok(v.answer.recommendation.length > 0);
  assert.ok(v.sources.every((s) => ['received', 'empty', 'failed'].includes(s.state)), 'no source left waiting');
  // the flows' VIN has all four sources held: each answered and has the car, reused rather than asked again
  for (const s of v.sources) assert.deepEqual([s.key, s.check, s.car, s.reason], [s.key, 'ok', 'found', null]);
  assert.ok(v.sources.every((s) => s.asked === false), 'held sources are reused, not asked again');
  assert.equal(v.feedback.allowed, true);
  assert.equal(v.feedback.sent, false);
  if (v.damage) {
    for (const f of v.damage.findings) assert.ok(f.photo === null || (f.photo >= 0 && f.photo < v.photos.urls.length));
    assert.equal(v.answer.dollSignals.find((s) => s.key === 'LOOKS_RESTORED').state, 'yes');
  } else {
    assert.ok(v.photos.note, 'a check without the photo answer says why');
  }
  t.diagnostic(`first answer seen while photos ran: ${sawFirst}; photos: ${v.photos.urls.length}; damage: ${!!v.damage}`);
});

test('feedback: unknown items are refused; nothing ticked means all correct; ticked items are kept and replaced', async () => {
  const bad = await req('POST', `/expertise/checks/${checkId}/feedback`, { token: expert.token, body: { wrong: [{ key: 'price' }] } });
  assert.equal(bad.status, 422);
  const far = await req('POST', `/expertise/checks/${checkId}/feedback`, { token: expert.token, body: { wrong: [{ key: 'finding:99' }] } });
  assert.equal(far.status, 400);

  const none = await req('POST', `/expertise/checks/${checkId}/feedback`, { token: expert.token, body: { wrong: [] } });
  assert.equal(none.status, 200);
  assert.equal(none.json.feedback.sent, true);
  assert.deepEqual(none.json.feedback.wrong, []);

  const some = await req('POST', `/expertise/checks/${checkId}/feedback`, {
    token: expert.token,
    body: { wrong: [{ key: 'kukla', comment: '  ფოტოზე შეკეთება არ ჩანს.  ' }, { key: 'guarantee' }, { key: 'kukla' }] },
  });
  assert.equal(some.status, 200);
  assert.deepEqual(some.json.feedback.wrong, [
    { key: 'kukla', comment: 'ფოტოზე შეკეთება არ ჩანს.' },
    { key: 'guarantee', comment: null },
  ]);
  const mine = await req('GET', `/expertise/checks/${checkId}`, { token: expert.token });
  assert.equal(mine.json.feedback.wrong.length, 2);
  const theirs = await req('GET', `/expertise/checks/${checkId}`, { token: admin.token });
  assert.equal(theirs.json.feedback.sent, false, 'feedback is per user');
});

test('history: mine has the search with its answer; another user sees it only after searching it', async () => {
  const mine = await req('GET', '/expertise/checks', { token: expert.token });
  assert.equal(mine.status, 200);
  const row = mine.json.find((h) => h.id === checkId);
  assert.ok(row, 'the check is in my history');
  assert.equal(row.guarantee, 'yes');
  assert.equal(row.feedbackSent, true);
  const filtered = await req('GET', `/expertise/checks?q=${VIN.slice(-6)}`, { token: expert.token });
  assert.ok(filtered.json.some((h) => h.id === checkId));
  const none = await req('GET', '/expertise/checks?q=zzzz-none', { token: expert.token });
  assert.equal(none.json.length, 0);

  const before = await req('GET', '/expertise/checks', { token: admin.token });
  assert.equal(before.json.some((h) => h.id === checkId), false);
  const open = await req('POST', '/expertise/checks', { token: admin.token, body: { vin: VIN } });
  assert.equal(open.json.id, checkId, 'the VIN is not bought again for another user');
  const after = await req('GET', '/expertise/checks', { token: admin.token });
  assert.equal(after.json.some((h) => h.id === checkId), true);
});

test('an unknown check is 404, a bad id 400', async () => {
  assert.equal((await req('GET', '/expertise/checks/999999999', { token: expert.token })).status, 404);
  assert.equal((await req('GET', '/expertise/checks/abc', { token: expert.token })).status, 400);
});

test('the redesign fields: facts with agreement, the timeline, source times, thumb, error code', async () => {
  const r = await req('GET', `/expertise/checks/${checkId}`, { token: expert.token });
  const v = r.json;
  assert.ok(Array.isArray(v.facts) && v.facts.length > 0, 'facts');
  for (const g of v.facts) {
    assert.ok(['auction', 'factory', 'history'].includes(g.key));
    for (const row of g.rows) assert.ok(['all', 'one', 'conflict'].includes(row.agreement), row.key);
  }
  assert.ok(v.timeline && Array.isArray(v.timeline.events));
  assert.ok(v.sources.some((s) => s.at), 'a source carries its fetch time');
  assert.equal(v.errorCode, null);
  assert.equal(v.canRecheck, false, 'every source has the car and there is an answer: nothing to ask again');
  assert.equal(v.previousId, null);
  assert.equal(v.answerFrom, null);
  assert.ok(Array.isArray(v.runs) && v.runs[0].id === checkId && v.runs[0].answer === 'new', JSON.stringify(v.runs?.[0]));
  assert.equal(v.runs[0].sources.length, 4, 'the run keeps each source\'s answers');
  assert.ok(v.answer.checks.every((c) => Array.isArray(c.sources) && typeof c.conflict === 'boolean'));
  assert.ok(v.answer.dollSignals.every((s) => typeof s.known === 'boolean'));
});

test('check again with nothing new: a new check linked to the old one keeps its answer (no AI), and the run history says so', async () => {
  // two clicks at the same moment make one check
  const [a, b] = await Promise.all([
    req('POST', `/expertise/checks/${checkId}/recheck`, { token: expert.token }),
    req('POST', `/expertise/checks/${checkId}/recheck`, { token: admin.token }),
  ]);
  assert.equal(a.status, 200, JSON.stringify(a.json));
  assert.notEqual(a.json.id, checkId);
  assert.equal(a.json.previousId, checkId);
  assert.equal(b.json.id, a.json.id, 'two clicks make one check');
  const deadline = Date.now() + 240_000;
  let v;
  for (;;) {
    v = (await req('GET', `/expertise/checks/${a.json.id}`, { token: expert.token })).json;
    if (v.status === 'done' || v.status === 'error') break;
    assert.ok(Date.now() < deadline, `still ${v.status}`);
    await sleep(2000);
  }
  assert.equal(v.status, 'done', v.error ?? '');
  assert.equal(v.answerFrom, checkId, 'every source that has the car had it before: the earlier answer stands');
  assert.equal(v.answer.guarantee, 'yes');
  assert.deepEqual(v.runs.slice(0, 2).map((r) => [r.id, r.answer]), [[a.json.id, 'same'], [checkId, 'new']]);
  assert.ok(v.sources.every((s) => s.asked === false), 'nothing was asked again');
  const open = await req('POST', '/expertise/checks', { token: expert.token, body: { vin: VIN } });
  assert.equal(open.json.id, a.json.id, 'a search opens the newest check');
  const old = await req('GET', `/expertise/checks/${checkId}`, { token: expert.token });
  assert.equal(old.json.status, 'done', 'the earlier check stays as it was');
  const mine = await req('GET', '/expertise/checks?limit=200', { token: expert.token });
  const rows = mine.json.filter((h) => h.vin === VIN);
  assert.equal(rows.length, 1, 'history shows the VIN once');
  assert.equal(rows[0].id, a.json.id, 'the newest');
  checkId = a.json.id;
  assert.equal((await req('POST', '/expertise/checks/999999999/recheck', { token: expert.token })).status, 404);
});

// ---- a car no source could check: a synthetic VIN on a door without paid keys or scrapers. API Auctions and CarFax are not
// configured there and AutoHelperBot is switched off, so each says why it could not check; NHTSA (free) answers.
const OUTCOME_VIN = process.env.OUTCOME_VIN ?? '';

async function untilStopped(id, token) {
  const deadline = Date.now() + 240_000;
  for (;;) {
    const v = (await req('GET', `/expertise/checks/${id}`, { token })).json;
    if (v.status === 'done' || v.status === 'error') return v;
    assert.ok(Date.now() < deadline, `still ${v.status}`);
    await sleep(2000);
  }
}

function assertCouldNotCheck(v) {
  const by = Object.fromEntries(v.sources.map((s) => [s.key, s]));
  assert.deepEqual([by.apiauctions.check, by.apiauctions.reason, by.apiauctions.state], ['failed', 'not_configured', 'failed'], JSON.stringify(by.apiauctions));
  assert.deepEqual([by.carfax.check, by.carfax.reason], ['failed', 'not_configured'], JSON.stringify(by.carfax));
  assert.deepEqual([by.autohelperbot.check, by.autohelperbot.reason], ['failed', 'scrapers_off'], JSON.stringify(by.autohelperbot));
  assert.equal(by.nhtsa.check, 'ok', JSON.stringify(by.nhtsa));
  // whatever NHTSA decoded: no history source has the car and three could not check, so "try again", not "not found"
  assert.equal(v.status, 'error');
  assert.equal(v.errorCode, 'sources_failed', JSON.stringify(v.error));
  assert.match(v.error, /ვერ შემოწმდა/);
  assert.equal(v.answer, null, 'no AI without a history source');
  assert.equal(v.canRecheck, true);
}

let outcomeId;
test('a source that could not be checked says why; the check does not stop at the first one', { skip: !OUTCOME_VIN && 'OUTCOME_VIN not set' }, async () => {
  const r = await req('POST', '/expertise/checks', { token: expert.token, body: { vin: OUTCOME_VIN } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  outcomeId = r.json.id;
  const v = await untilStopped(outcomeId, expert.token);
  assertCouldNotCheck(v);
  assert.ok(v.sources.filter((s) => s.check === 'failed').every((s) => s.asked), 'the failures are of this check');
  const mine = await req('GET', '/expertise/checks?limit=200', { token: expert.token });
  const row = mine.json.find((h) => h.id === outcomeId);
  assert.equal(row.errorCode, 'sources_failed');
});

test('check again asks the failed sources once more and keeps the car\'s run history', { skip: !OUTCOME_VIN && 'OUTCOME_VIN not set' }, async () => {
  const a = await req('POST', `/expertise/checks/${outcomeId}/recheck`, { token: expert.token });
  assert.equal(a.status, 200, JSON.stringify(a.json));
  assert.equal(a.json.previousId, outcomeId);
  const v = await untilStopped(a.json.id, expert.token);
  assertCouldNotCheck(v);
  assert.ok(v.sources.filter((s) => s.check === 'failed').every((s) => s.asked), 'asked again, not reused');
  assert.deepEqual(v.runs.slice(0, 2).map((x) => x.id), [a.json.id, outcomeId]);
  for (const run of v.runs.slice(0, 2)) {
    const ahb = run.sources.find((s) => s.key === 'autohelperbot');
    assert.deepEqual([ahb.check, ahb.reason], ['failed', 'scrapers_off'], JSON.stringify(run));
  }
  const first = await req('GET', `/expertise/checks/${outcomeId}`, { token: expert.token });
  assert.equal(first.json.runs.length, v.runs.length, 'every check of the car shows the same history');
});

test('history pages: offset moves on, the first page matches limit', async () => {
  const p1 = await req('GET', '/expertise/checks?limit=1&offset=0', { token: expert.token });
  assert.equal(p1.status, 200);
  assert.ok(p1.json.length <= 1);
  const p2 = await req('GET', '/expertise/checks?limit=1&offset=1', { token: expert.token });
  assert.equal(p2.status, 200);
  if (p1.json[0] && p2.json[0]) assert.notEqual(p1.json[0].id, p2.json[0].id);
});

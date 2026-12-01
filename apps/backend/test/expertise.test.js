/**
 * Unit tests for the expertise app's pure parts (src/expertise), against the compiled output.
 *
 *   npm test          (builds, then runs node --test)
 *
 * The source blocks (which source is in which state, which facts are read), the yes/no answers before and after the
 * photos, the photo a finding points at, the feedback keys, and the prompts: both ask for Georgian and none for English.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const v = require('../dist/expertise/expertise.view');
const p = require('../dist/expertise/expertise.prompts');
const fake = require('../dist/expertise/expertise.fake');
const { FirstAnswerSchema, PhotoAnswerSchema } = require('../dist/expertise/expertise.schemas');

const s = require('../dist/expertise/expertise.sources');

/** Source answers for the view: found unless named; a string is found / not_found / waiting, a {reason} is a failure. */
const outs = (states = {}) =>
  ['apiauctions', 'nhtsa', 'carfax', 'autohelperbot'].map((source) => {
    const st = states[source] ?? 'found';
    if (st === 'waiting') return { source, check: 'waiting', car: null, reason: null, detail: null, asked: true, at: null };
    if (typeof st === 'object') return { source, check: 'failed', car: null, reason: st.reason, detail: st.detail ?? 'd', asked: true, at: null };
    return { source, check: 'ok', car: st, reason: null, detail: null, asked: false, at: null };
  });
const rows = (o = {}) => ({ apiAuctionsRaw: null, nhtsaRaw: null, carfax: null, autohelperbotRaw: null, ...o });
const keyed = (facts) => Object.fromEntries(facts.map((f) => [f.key, f.value]));

test('NHTSA facts: name in title case with the trim, one-decimal displacement, empty values dropped', () => {
  const f = keyed(
    v.nhtsaFacts({
      Make: 'TOYOTA', Model: 'Camry', Trim: 'SE', ModelYear: '2014', BodyClass: 'Sedan/Saloon',
      DisplacementL: '2.494600', EngineCylinders: '4', FuelTypePrimary: 'Gasoline', TransmissionStyle: '',
      DriveType: 'Not Applicable', PlantCountry: 'UNITED STATES (USA)',
    }),
  );
  assert.equal(f.make_model, 'Toyota Camry SE');
  assert.equal(f.year, '2014');
  assert.equal(f.displacement, '2.5');
  assert.equal(f.cylinders, '4');
  assert.equal(f.transmission, undefined);
  assert.equal(f.drive, undefined);
});

test('API Auctions facts: first record, the newest sale that has a price, counts', () => {
  const f = keyed(
    v.apiAuctionsFacts([
      { auction_name: 'Copart', lot_number: 123, odometer: 98400, primary_damage: 'FRONT END', doc_type: 'SALVAGE',
        keys: 'YES', car_photo: { photo: ['a', 'b', 'c'] }, sale_date: '2026-07-20' },
      { site: 'iaai', price: 1100, sale_date: '2026-07-20' },
      { price: 900, sale_date: '2024-01-02' },
    ]),
  );
  assert.equal(f.auction, 'Copart');
  assert.equal(f.lot, '123');
  assert.equal(f.odometer, '98400');
  assert.equal(f.damage_primary, 'FRONT END');
  assert.equal(f.title, 'SALVAGE');
  assert.equal(f.keys, 'YES');
  assert.equal(f.sale_price, '1100');
  assert.equal(f.sale_date, '2026-07-20');
  assert.equal(f.sales_count, '3');
  assert.equal(f.photos, '3');
  assert.deepEqual(v.apiAuctionsFacts(null), []);
  assert.deepEqual(v.apiAuctionsFacts([]), []);
});

test('AutoHelperBot facts: known labels only, first match wins, history and photo counts', () => {
  const f = keyed(
    v.autohelperbotFacts({
      headline: '2014 TOYOTA CAMRY',
      characteristics: { Odometer: '98,400 mi', 'Primary damage': 'Front End', Keys: 'Yes', 'Something else': 'x' },
      trade_history: [{}, {}],
      photos: ['p1'],
    }),
  );
  assert.equal(f.odometer, '98,400 mi');
  assert.equal(f.damage_primary, 'Front End');
  assert.equal(f.keys, 'Yes');
  assert.equal(f.sales_count, '2');
  assert.equal(f.photos, '1');
  assert.equal(Object.keys(f).includes('Something else'), false);
});

test('source blocks: fixed order; each carries both answers; state is waiting / received / empty / failed', () => {
  const collecting = v.sourceViews(outs({ carfax: 'waiting', autohelperbot: 'waiting' }), rows(), null);
  assert.deepEqual(collecting.map((x) => x.key), ['nhtsa', 'apiauctions', 'carfax', 'autohelperbot']);
  assert.equal(collecting[2].state, 'waiting');
  assert.equal(collecting[3].check, 'waiting');

  const mixed = v.sourceViews(
    outs({ apiauctions: 'not_found', carfax: 'not_found', autohelperbot: { reason: 'worker_offline', detail: 'no worker' } }),
    rows(),
    null,
  );
  assert.deepEqual([mixed[1].state, mixed[1].check, mixed[1].car], ['empty', 'ok', 'not_found']);
  assert.equal(mixed[2].state, 'empty');
  assert.deepEqual([mixed[3].state, mixed[3].check, mixed[3].car, mixed[3].reason], ['failed', 'failed', null, 'worker_offline']);
  assert.equal(mixed[3].detail, 'no worker');
  assert.equal(mixed[1].detail, null, 'a source that answered has no failure text');
});

test('CarFax block: owners and events come from the first answer', () => {
  const first = fake.fakeFirst();
  const c = v.sourceViews(outs(), rows({ carfax: { status: 'Success', message: null } }), first)[2];
  assert.equal(c.state, 'received');
  assert.deepEqual(c.facts[0], { key: 'owners', value: '2' });
  assert.equal(c.facts[1].key, 'event:03/2026');
  assert.equal(v.sourceViews(outs(), rows(), null)[2].facts.length, 0);
  assert.equal(v.sourceViews(outs({ carfax: 'not_found' }), rows(), first)[2].facts.length, 0, 'not found: no facts');
});

test('first answer: guarantee yes, doll no, LOOKS_RESTORED still being checked', () => {
  const a = v.answerView(fake.fakeFirst(), null, true);
  assert.equal(a.final, false);
  assert.equal(a.guarantee, 'yes');
  assert.equal(a.kukla, 'no');
  assert.equal(a.dollSignals.length, 5);
  assert.equal(a.dollSignals.find((s) => s.key === 'LOOKS_RESTORED').state, 'checking');
  assert.equal(a.checks.length, 5);
  assert.equal(v.answerView(null, null, true), null);
});

test('photo answer: the final verdict, notes and doll replace the first; the reason is shown only on a change', () => {
  const first = fake.fakeFirst();
  const photo = fake.fakePhotos(4);
  const a = v.answerView(first, photo, false);
  assert.equal(a.final, true);
  assert.equal(a.verdict, 'ELIGIBLE_DOLL_RISK');
  assert.equal(a.guarantee, 'yes');
  assert.equal(a.kukla, 'suspect');
  assert.equal(a.dollSignals.find((s) => s.key === 'LOOKS_RESTORED').state, 'yes');
  assert.equal(a.recommendation, photo.recommendation);
  assert.ok(a.verdictChangedReason);

  const same = v.answerView(first, { ...photo, final_verdict: 'ELIGIBLE', looks_restored: { triggered: false, evidence: '' } }, false);
  assert.equal(same.verdictChangedReason, null);
  assert.equal(same.kukla, 'no');

  const rejected = v.answerView(first, { ...photo, final_verdict: 'REJECTED' }, false);
  assert.equal(rejected.guarantee, 'no');
});

test('no photos: the first answer is final, LOOKS_RESTORED is reported as the history says', () => {
  const a = v.answerView(fake.fakeFirst(), null, false);
  assert.equal(a.final, true);
  assert.equal(a.dollSignals.find((s) => s.key === 'LOOKS_RESTORED').state, 'no');
});

test('damage: a finding points at a photo the check holds, or at none', () => {
  const photo = fake.fakePhotos(3);
  photo.findings.push({ ...photo.findings[0], photo_index: 7 });
  const d = v.damageView(photo, 3);
  assert.equal(d.findings[0].photo, 0);
  assert.equal(d.findings[1].photo, 1);
  assert.equal(d.findings[2].photo, null);
  assert.equal(d.restorationSigns[0].photo, 2);
  assert.equal(v.damageView(null, 3), null);
});

test('feedback keys: the answers, the recommendation, each finding and each repair sign', () => {
  assert.deepEqual(v.feedbackKeys(null), ['guarantee', 'kukla', 'recommendation']);
  assert.deepEqual(v.feedbackKeys(fake.fakePhotos(3)), [
    'guarantee', 'kukla', 'recommendation', 'finding:0', 'finding:1', 'restoration:0',
  ]);
});

test('prompts: both passes ask for Georgian, none for English, and keep the platform policy', () => {
  for (const s of [p.FIRST_SYSTEM, p.PHOTO_SYSTEM]) {
    assert.doesNotMatch(s, /Write in English/);
    assert.match(s, /Write every free-text field in Georgian/);
    assert.match(s, /კუკლა/);
  }
  assert.match(p.FIRST_SYSTEM, /Mileage limit/);
  assert.match(p.PHOTO_SYSTEM, /Mileage limit/);
  assert.match(p.EXPERTISE_PROMPT_SHA, /^[0-9a-f]{16}$/);
  assert.equal(p.toGeorgian('no such line', /Write in English\./, 'test').includes('Georgian'), true);
});

test('the fake answers satisfy the schemas the model is held to', () => {
  assert.equal(FirstAnswerSchema.safeParse(fake.fakeFirst()).success, true);
  assert.equal(PhotoAnswerSchema.safeParse(fake.fakePhotos(2)).success, true);
});

// ---------------------------------------------------------------------------------------------- the redesign (prompt ka-2)

test('facts: agreement across sources — all, one source, and a conflict with the other value', () => {
  const attrs = {
    mileage: [{ value: '1', unit: 'mi', source: 'apiauctions' }, { value: '1 mi', unit: null, source: 'autohelperbot' }],
    make: [{ value: 'NISSAN', source: 'nhtsa' }, { value: 'Nissan', source: 'apiauctions' }],
    model: [{ value: 'Altima', source: 'nhtsa' }, { value: 'ALTIMA', source: 'apiauctions' }],
    year: [{ value: '2014', source: 'nhtsa' }, { value: '2014', source: 'apiauctions' }],
    title: [{ value: 'Clear (Florida)', source: 'apiauctions' }],
    primary_damage: [{ value: 'FRONT END', source: 'apiauctions' }, { value: 'Front End', source: 'autohelperbot' }],
  };
  const first = { ...fake.fakeFirst(), carfax_odometer: 110000, carfax_owners: 4 };
  const groups = v.factGroups(attrs, rows({ apiAuctionsRaw: [{ lot_number: 45667622, car_photo: { photo: ['a', 'b'] } }] }), first);
  const row = (g, k) => groups.find((x) => x.key === g).rows.find((r) => r.key === k);
  const mileage = row('auction', 'mileage');
  assert.equal(mileage.agreement, 'conflict');
  assert.deepEqual(mileage.others, [{ source: 'carfax', value: '110000' }]);
  assert.equal(row('factory', 'make_model').agreement, 'all');
  assert.equal(row('factory', 'make_model').value, 'NISSAN Altima');
  assert.equal(row('factory', 'year').agreement, 'all');
  assert.equal(row('auction', 'title').agreement, 'one');
  assert.equal(row('auction', 'primary_damage').agreement, 'all');
  assert.equal(row('auction', 'lot').value, '45667622');
  assert.equal(row('auction', 'photos').value, '2');
  assert.equal(row('history', 'owners').value, '4');
  assert.deepEqual(v.factGroups({}, rows(), null), []);
});

test('facts: numbers, dates and text compare as people would', () => {
  assert.equal(v.sameValue('mileage', '98,400 mi (Actual)', '98400'), true);
  assert.equal(v.sameValue('mileage', '98400', '100000'), true, 'within 5%');
  assert.equal(v.sameValue('mileage', '1 mi', '110000'), false);
  assert.equal(v.sameValue('mileage', '158 000 km', '98177'), true, 'km converted');
  assert.equal(v.sameValue('sale_date', '07/27/2026 13:30', '2026-07-27'), true);
  assert.equal(v.sameValue('sale_date', '07/27/2026', '2026-08-03'), false);
  assert.equal(v.sameValue('body', 'Sedan/Saloon', 'SEDAN'), true);
  assert.equal(v.sameValue('color', 'Silver', 'Black'), false);
  assert.equal(v.sameValue('market_value', '$2,150', '2100'), true);
  assert.equal(v.factRow('x', []), null);
  assert.equal(v.factRow('x', [{ source: 'a', value: 'N/A' }]), null);
});

test('answer: sources and conflicts per check; unknown and source per doll sign; old checks keep working', () => {
  const a = v.answerView(fake.fakeFirst(), null, true);
  assert.deepEqual(a.checks[0].sources, ['CarFax', 'API Auctions']);
  assert.equal(a.checks[0].conflict, true);
  const insurer = a.dollSignals.find((s) => s.key === 'INSURER_THEN_DEALER');
  assert.equal(insurer.known, false);
  assert.equal(insurer.state, 'no');
  const restored = a.dollSignals.find((s) => s.key === 'LOOKS_RESTORED');
  assert.equal(restored.state, 'checking');
  assert.equal(restored.source, 'photos');
  const after = v.answerView(fake.fakeFirst(), fake.fakePhotos(3), false).dollSignals.find((s) => s.key === 'LOOKS_RESTORED');
  assert.deepEqual([after.state, after.known, after.source], ['yes', true, 'photos']);

  const old = fake.fakeFirst();
  old.policy_checks = old.policy_checks.map(({ sources, conflict, ...c }) => c);
  old.doll_signals = old.doll_signals.map(({ known, source, ...s }) => s);
  const o = v.answerView(old, null, false);
  assert.deepEqual(o.checks[0].sources, []);
  assert.equal(o.checks[0].conflict, false);
  assert.equal(o.dollSignals[0].known, true);
  assert.equal(o.dollSignals[0].source, null);
});

test('photo boxes: kept inside the photo, dropped when empty or when the photo is not held', () => {
  assert.deepEqual(v.cleanBox({ x: 0.2, y: 0.55, w: 0.5, h: 0.3 }), { x: 0.2, y: 0.55, w: 0.5, h: 0.3 });
  assert.deepEqual(v.cleanBox({ x: 0.9, y: 0.9, w: 0.5, h: 0.5 }), { x: 0.9, y: 0.9, w: 0.1, h: 0.1 });
  assert.equal(v.cleanBox(null), null);
  assert.equal(v.cleanBox({ x: 0.1, y: 0.1, w: 0, h: 0.3 }), null);
  assert.equal(v.cleanBox({ x: 'a', y: 0, w: 1, h: 1 }), null);
  const d = v.damageView(fake.fakePhotos(3), 3);
  assert.deepEqual(d.findings[0].box, { x: 0.2, y: 0.55, w: 0.5, h: 0.3 });
  assert.equal(d.findings[1].box, null);
  assert.ok(d.restorationSigns[0].box);
  const out = fake.fakePhotos(3);
  out.findings[0].photo_index = 9;
  assert.equal(v.damageView(out, 3).findings[0].box, null, 'no box on a photo the check does not hold');
});

test('timeline: CarFax events with their tone; tone defaults to info for older checks', () => {
  const t = v.timelineView(fake.fakeFirst());
  assert.equal(t.owners, 2);
  assert.deepEqual(t.events[0], { date: '03/2026', event: 'სატესტო: ავარია, წინა მხარე', tone: 'bad' });
  const old = fake.fakeFirst();
  old.carfax_events = [{ date: '2019', event: 'x' }];
  assert.equal(v.timelineView(old).events[0].tone, 'info');
  assert.equal(v.timelineView(null), null);
});

test('not found: nothing in any source; any one record is enough to go on', () => {
  assert.equal(v.nothingFound(rows({ apiAuctionsRaw: [], nhtsaRaw: { Make: '' }, carfax: { status: 'NotFound', message: null } })), true);
  assert.equal(v.nothingFound(rows({ apiAuctionsRaw: [{}] })), false);
  assert.equal(v.nothingFound(rows({ nhtsaRaw: { Make: 'TOYOTA' } })), false);
  assert.equal(v.nothingFound(rows({ carfax: { status: 'Success', message: null } })), false);
  assert.equal(v.nothingFound(rows({ autohelperbotRaw: { photos: [] } })), false);
});

test('sources carry the time of their answer; nothing while still waiting', () => {
  const o = outs({ carfax: 'waiting' });
  o[0].at = new Date('2026-11-25T07:20:00Z'); // apiauctions: the answer's own time wins over the row's
  const x = v.sourceViews(o, rows({ fetchedAt: { nhtsa: '2026-11-25T07:26:02Z', carfax: '2026-11-25T07:26:19Z' } }), null);
  assert.equal(x[0].at, '2026-11-25T07:26:02.000Z');
  assert.equal(x[1].at, '2026-11-25T07:20:00.000Z');
  assert.equal(x[2].at, null, 'carfax still waiting');
});

test('prompts ka-2: sources, unknowns, tone and boxes are asked for', () => {
  assert.match(p.FIRST_SYSTEM, /names the sources it rests on/);
  assert.match(p.FIRST_SYSTEM, /known=false/);
  assert.match(p.FIRST_SYSTEM, /Give each event a tone/);
  assert.match(p.PHOTO_SYSTEM, /box: where the damage/);
});

test('facts: a number keeps the unit written after it; a CVT is an automatic; 4x2 is two-wheel drive', () => {
  assert.equal(v.toMiles('16,655 mi 26,804 km'), 16655);
  assert.equal(v.toMiles('26,804 km'), 16659);
  assert.equal(v.toMiles('98400'), 98400);
  assert.equal(v.sameValue('mileage', '16655', '16,655 mi 26,804 km'), true);
  assert.equal(v.sameValue('transmission', 'Continuously Variable Transmission (CVT)', 'Automatic'), true);
  assert.equal(v.sameValue('transmission', 'Manual/Standard', 'Automatic'), false);
  assert.equal(v.sameValue('drive', '4x2', 'FWD/Front-Wheel Drive'), true);
  assert.equal(v.sameValue('drive', 'AWD/All-Wheel Drive', '4x2'), false);
});

// ------------------------------------------------------------------------------------- the two answers of each source

const T = (m) => new Date(Date.UTC(2026, 11, 1, 10, m)); // 10:mm on 2026-12-01
const SINCE = T(0);
const ev = (o = {}) => ({ apiauctions: null, nhtsa: null, carfax: null, ahbRecord: null, ahbJob: null, gathering: {}, ...o });
const g = (status, lastError = null, created = 1, finished = 2) => ({ status, lastError, createdAt: T(created), finishedAt: T(finished) });
const pick = (o) => ({ check: o.check, car: o.car, reason: o.reason, asked: o.asked });

test('failure reasons: worker offline, sign-in, connection, limit, not configured, busy, scrapers off, other', () => {
  const cases = {
    'AutoHelperBot job #9 did not finish within 150s — is a worker online and on the VPN?': 'worker_offline',
    "Login rejected: 'These credentials do not match our records.'": 'auth',
    'Login could not be verified within 30s. Wrong credentials, a bot challenge, or an unexpected page': 'auth',
    'CarFax login failed (401).': 'auth',
    'page.goto: net::ERR_NAME_NOT_RESOLVED at https://autohelperbot.com/en': 'connection',
    'Timed out after 60 polls. Last status: Pending': 'connection',
    'API Auctions request failed: 503 Service Unavailable': 'connection',
    'spend cap reached for apiauctions': 'limit',
    'APIAUCTIONS_API_TOKEN is not configured.': 'not_configured',
    'AUTOHELPERBOT_EMAIL / AUTOHELPERBOT_PASSWORD not configured': 'not_configured',
    'A autohelperbot job is already pending.': 'busy',
    'AutoHelperBot is switched off on this instance (no scraper worker runs here); collected without it.': 'scrapers_off',
    'Could not find the VIN search box.': 'other',
  };
  for (const [msg, want] of Object.entries(cases)) assert.equal(s.failReason(msg), want, msg);
  assert.equal(s.failReason(null), 'other');
});

test('API Auctions and NHTSA: records / a make are "found", none is "not found", a failed request is "could not check"', () => {
  assert.deepEqual(pick(s.classify('apiauctions', ev({ apiauctions: { recordCount: 2, at: T(3) } }), false, SINCE)),
    { check: 'ok', car: 'found', reason: null, asked: true });
  assert.deepEqual(pick(s.classify('apiauctions', ev({ apiauctions: { recordCount: 0, at: T(3) } }), false, SINCE)),
    { check: 'ok', car: 'not_found', reason: null, asked: true });
  // the request failed and nothing is stored: the collection's dead letter says why
  const failed = s.classify('apiauctions', ev({ gathering: { apiauctions: g('dead_letter', 'APIAUCTIONS_API_TOKEN is not configured.') } }), false, SINCE);
  assert.deepEqual(pick(failed), { check: 'failed', car: null, reason: 'not_configured', asked: true });
  // a "check again" whose request failed: the older "not found" row does not hide the failure
  const again = s.classify('apiauctions',
    ev({ apiauctions: { recordCount: 0, at: T(-60) }, gathering: { apiauctions: g('dead_letter', 'socket hang up') } }), false, SINCE);
  assert.deepEqual(pick(again), { check: 'failed', car: null, reason: 'connection', asked: true });
  // data that has the car stays "found" when a later refresh fails (it is held, and the AI reads it)
  assert.deepEqual(pick(s.classify('apiauctions',
    ev({ apiauctions: { recordCount: 2, at: T(-60) }, gathering: { apiauctions: g('dead_letter', 'socket hang up') } }), false, SINCE)),
    { check: 'ok', car: 'found', reason: null, asked: false });
  // held from before and not asked again: reused, not asked
  assert.deepEqual(pick(s.classify('apiauctions', ev({ apiauctions: { recordCount: 1, at: T(-60) }, gathering: { apiauctions: g('skipped') } }), false, SINCE)),
    { check: 'ok', car: 'found', reason: null, asked: false });
  assert.equal(s.classify('nhtsa', ev({ nhtsa: { make: 'TOYOTA', at: T(2) } }), false, SINCE).car, 'found');
  assert.equal(s.classify('nhtsa', ev({ nhtsa: { make: '', at: T(2) } }), false, SINCE).car, 'not_found');
  assert.equal(s.classify('nhtsa', ev({ gathering: { nhtsa: g('dead_letter', 'fetch failed') } }), false, SINCE).reason, 'connection');
});

test('CarFax: Success found, NotFound not found (although the collection dead-letters it), failures with their reason', () => {
  const nf = s.classify('carfax', ev({ carfax: { status: 'NotFound', message: 'CarFax reported status: Failed', at: T(2) },
    gathering: { carfax: g('dead_letter', 'CarFax reported status: Failed', 1, 3) } }), false, SINCE);
  assert.deepEqual(pick(nf), { check: 'ok', car: 'not_found', reason: null, asked: true });
  const row = (status, message = null) => s.classify('carfax', ev({ carfax: { status, message, at: T(2) } }), false, SINCE);
  assert.equal(row('Success').car, 'found');
  assert.equal(row('Timeout', 'Timed out').reason, 'connection');
  assert.equal(row('CapReached', 'spend cap').reason, 'limit');
  assert.equal(row('NotConfigured', 'CarFax is not configured').reason, 'not_configured');
  assert.equal(row('NotConfigured', 'CarFax login failed (401).').reason, 'auth');
  assert.equal(row('Error', 'boom').check, 'failed');
});

test('AutoHelperBot: a record is found, the worker\'s "no lot" is not found, a worker error or no worker is "could not check"', () => {
  const job = (status, message, found = null, m = 3) => ({ status, message, found, at: T(m) });
  const c = (e) => pick(s.classify('autohelperbot', ev(e), false, SINCE));
  assert.deepEqual(c({ ahbRecord: { at: T(2) }, ahbJob: job('success', 'ok', true) }), { check: 'ok', car: 'found', reason: null, asked: true });
  assert.deepEqual(c({ ahbJob: job('success', 'not found: AutoHelperBot has no lot for this VIN', false) }),
    { check: 'ok', car: 'not_found', reason: null, asked: true });
  // the worker before this change reported "no lot" as an error; it still reads as not found
  assert.equal(c({ ahbJob: job('error', 'Search did not reach a car detail page (url=https://autohelperbot.com/en/car-search).') }).car, 'not_found');
  assert.deepEqual(c({ ahbJob: job('error', "Login rejected: 'bad'") }), { check: 'failed', car: null, reason: 'auth', asked: true });
  assert.equal(c({ ahbJob: job('error', 'Could not find the VIN search box.') }).reason, 'other');
  // no worker took the job: only the collection knows, and an older "not found" does not hide it
  assert.deepEqual(c({ ahbJob: job('success', 'not found', false, -60),
    gathering: { autohelperbot: g('dead_letter', 'AutoHelperBot job #7 did not finish within 150s — is a worker online and on the VPN?') } }),
    { check: 'failed', car: null, reason: 'worker_offline', asked: true });
  // a worker that came back later and found it: the record (written after the collection gave up) wins
  assert.equal(c({ ahbRecord: { at: T(9) }, ahbJob: job('success', 'ok', true, 9),
    gathering: { autohelperbot: g('dead_letter', 'did not finish within 150s') } }).car, 'found');
  assert.equal(c({ gathering: { autohelperbot: g('dead_letter', 'AutoHelperBot is switched off on this instance (no scraper worker runs here); collected without it.') } }).reason, 'scrapers_off');
  // a record from before, nothing newer: found, reused; a later failed job does not hide a held record
  assert.deepEqual(c({ ahbRecord: { at: T(-60) } }), { check: 'ok', car: 'found', reason: null, asked: false });
  assert.equal(c({ ahbRecord: { at: T(-60) }, ahbJob: job('error', "Login rejected: 'bad'") }).car, 'found');
});

test('while collecting: asked sources wait, a source that already has the car shows it; nothing asked is a failure after', () => {
  const e = ev({ apiauctions: { recordCount: 0, at: T(-60) }, nhtsa: { make: 'TOYOTA', at: T(-60) },
    gathering: { apiauctions: g('running', null, 1, null), nhtsa: g('skipped') } });
  assert.equal(s.classify('apiauctions', e, true, SINCE).check, 'waiting');
  assert.equal(s.classify('nhtsa', e, true, SINCE).car, 'found');
  assert.equal(s.classify('carfax', e, true, SINCE).check, 'waiting', 'not reached yet');
  // a row of an older collection while this one is still queued: waiting, not the old answer
  assert.equal(s.classify('apiauctions', ev({ apiauctions: { recordCount: 0, at: T(-60) }, gathering: { apiauctions: g('succeeded', null, -61, -60) } }), true, SINCE).check, 'waiting');
  assert.deepEqual(pick(s.classify('carfax', ev(), false, SINCE)), { check: 'failed', car: null, reason: 'other', asked: false });
});

test('verdict: found anywhere answers; nowhere with every source checked is "not found"; nowhere with a failure is "try again"', () => {
  const o = (x) => outs(x);
  // NHTSA decodes nearly any VIN's pattern: it does not make a car "found"
  assert.equal(s.verdict(o({ apiauctions: 'not_found', carfax: 'not_found', autohelperbot: 'not_found' })), 'not_found', 'a decode alone is not the car');
  assert.equal(s.verdict(o({ nhtsa: 'not_found', apiauctions: 'not_found', carfax: 'not_found', autohelperbot: 'not_found' })), 'not_found');
  assert.equal(s.verdict(o({ nhtsa: { reason: 'connection' }, apiauctions: 'not_found', carfax: 'not_found', autohelperbot: 'not_found' })), 'not_found', 'NHTSA down does not hide the answer');
  assert.equal(s.verdict(o({ nhtsa: 'not_found', apiauctions: 'not_found', carfax: 'not_found', autohelperbot: { reason: 'worker_offline' } })), 'sources_failed');
  assert.equal(s.verdict(o({ apiauctions: 'not_found', carfax: 'found', autohelperbot: 'not_found' })), 'found');
  assert.equal(s.verdict(o({ autohelperbot: { reason: 'worker_offline' } })), 'found', 'a partial answer');
  assert.deepEqual(s.toAskAgain(o({ apiauctions: 'not_found', autohelperbot: { reason: 'auth' } })), ['apiauctions', 'autohelperbot']);
  assert.deepEqual(s.toAskAgain(o()), []);
  const now = o({ autohelperbot: 'found' });
  assert.equal(s.newData(now), false, 'found sources reused from before are not new');
  now[3].asked = true;
  assert.equal(s.newData(now), true);
});

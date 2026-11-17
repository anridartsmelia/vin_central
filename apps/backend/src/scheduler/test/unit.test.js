'use strict';
// Scheduler pure tests (no database, no network): the cron evaluator, the pipeline definition parser, the DAG planner, the demo hold,
// the scrape queue's capability rules, the job status derivation. Run after `nest build`:
//   node --test src/scheduler/test/unit.test.js
require('reflect-metadata');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const dist = (p) => require(path.join(__dirname, '..', '..', '..', 'dist', p));
const cron = dist('scheduler/cron');
const pl = dist('scheduler/pipeline');
const { DemoHoldService } = dist('scheduler/demo-hold.service');
const q = dist('workers/scrape-queue');
const jobs = dist('workers/jobs-api.service');

// ---- cron ---------------------------------------------------------------------------------------------------------------------
test('cron: fields, lists, ranges, steps, Sunday as 0 and 7', () => {
  const c = cron.parseCron('*/15 2,3 * * 0');
  assert.deepEqual([...c.minute], [0, 15, 30, 45]);
  assert.deepEqual([...c.hour], [2, 3]);
  assert.equal(c.domAny, true);
  assert.equal(c.dowAny, false);
  assert.deepEqual([...cron.parseCron('0 0 * * 7').dow], [0]);
  assert.deepEqual([...cron.parseCron('10-40/10 * * * *').minute], [10, 20, 30, 40]);
  assert.deepEqual([...cron.parseCron('5/20 * * * *').minute], [5, 25, 45]);
  for (const bad of ['', '* * * *', '61 * * * *', '* 24 * * *', '* * 0 * *', '* * * 13 *', '*/0 * * * *', 'a * * * *', '5-1 * * * *', '1//2 * * * *', '* * * * * *']) {
    assert.throws(() => cron.parseCron(bad), Error, `"${bad}" must be refused`);
  }
});

test('cron: wall clock in Asia/Tbilisi (UTC+4, no DST), slots and the catch-up window', () => {
  const spec = cron.parseCron('0 2 * * *');
  // 2026-10-21 02:00 in Tbilisi is 2026-10-20 22:00 UTC
  const at = new Date('2026-10-20T22:00:00Z');
  const p = cron.localParts(at, 'Asia/Tbilisi');
  assert.deepEqual([p.year, p.month, p.day, p.hour, p.minute], [2026, 10, 21, 2, 0]);
  assert.equal(cron.cronMatches(spec, p), true);
  assert.equal(cron.slotKey(p), '2026-10-21T02:00');
  assert.equal(cron.cronMatches(spec, cron.localParts(new Date('2026-10-20T22:01:00Z'), 'Asia/Tbilisi')), false);
  // 30 minutes after the slot: found inside a 60 minute window, not inside a 10 minute one
  const later = new Date('2026-10-20T22:30:20Z');
  const s = cron.latestSlot(spec, 'Asia/Tbilisi', later, 60);
  assert.equal(s.key, '2026-10-21T02:00');
  assert.equal(s.at.toISOString(), '2026-10-20T22:00:00.000Z');
  assert.equal(cron.latestSlot(spec, 'Asia/Tbilisi', later, 10), null);
  // the same instant in UTC is another slot key
  assert.equal(cron.latestSlot(cron.parseCron('0 22 * * *'), 'UTC', later, 60).key, '2026-10-20T22:00');
  assert.equal(cron.isValidTimeZone('Asia/Tbilisi'), true);
  assert.equal(cron.isValidTimeZone('Mars/Olympus'), false);
});

test('cron: day-of-month and day-of-week are OR when both are restricted; weekly Sunday 03:00', () => {
  const weekly = cron.parseCron('0 3 * * 0');
  // 2026-10-25 is a Sunday. 2026-10-25T23:00Z is Monday 03:00 in Tbilisi (UTC+4), 2026-10-24T23:00Z is Sunday 03:00 there.
  const monday = cron.localParts(new Date('2026-10-25T23:00:00Z'), 'Asia/Tbilisi');
  assert.equal(monday.dow, 1);
  assert.equal(cron.cronMatches(weekly, monday), false);
  const sun = cron.localParts(new Date('2026-10-24T23:00:00Z'), 'Asia/Tbilisi');
  assert.equal(sun.dow, 0);
  assert.equal(cron.cronMatches(weekly, sun), true);
  const both = cron.parseCron('0 3 1 * 0');
  assert.equal(cron.cronMatches(both, { year: 2026, month: 10, day: 1, hour: 3, minute: 0, dow: 4 }), true, 'the 1st (a Thursday) matches by day of month');
  assert.equal(cron.cronMatches(both, { year: 2026, month: 10, day: 4, hour: 3, minute: 0, dow: 0 }), true, 'a Sunday matches by day of week');
  assert.equal(cron.cronMatches(both, { year: 2026, month: 10, day: 6, hour: 3, minute: 0, dow: 2 }), false);
});

// ---- pipeline definitions -----------------------------------------------------------------------------------------------------
const step = (id, extra = {}) => ({ id, kind: `p24.${id}`, queue: 'batch', ...extra });
const nightly = (steps, extra = {}) => ({ enabled: true, schedule: '0 2 * * *', timezone: 'Asia/Tbilisi', steps, ...extra });

test('pipeline: a valid definition gets its defaults', () => {
  const d = pl.parsePipeline('nightly', nightly([step('a'), step('b', { after: ['a'] })]));
  assert.equal(d.holdable, true);
  assert.equal(d.catchUpMinutes, 60);
  assert.equal(d.maxRunMinutes, 480);
  assert.equal(d.steps[0].maxAttempts, 3);
  assert.equal(d.steps[0].onFail, 'stop');
  assert.deepEqual(d.steps[1].after, ['a']);
  assert.equal(pl.parsePipeline('manual_only', { steps: [step('a')] }).schedule, null);
});

test('pipeline: every kind of mistake is named and refused', () => {
  const bad = (name, def, re) => assert.throws(() => pl.parsePipeline(name, def), re);
  bad('Nightly', nightly([step('a')]), /name/);
  bad('n', nightly([]), /non-empty/);
  bad('n', nightly([step('a'), step('a')]), /twice/);
  bad('n', nightly([step('A')]), /id/);
  bad('n', nightly([step('a', { kind: 'Bad Kind' })]), /kind/);
  bad('n', nightly([step('a', { queue: 'scrape' })]), /queue/);
  bad('n', nightly([step('a', { after: ['zz'] })]), /unknown step/);
  bad('n', nightly([step('a', { after: ['a'] })]), /itself/);
  bad('n', nightly([step('a', { after: ['b'] }), step('b', { after: ['a'] })]), /cycle/);
  bad('n', nightly([step('a')], { schedule: '61 * * * *' }), /schedule/);
  bad('n', nightly([step('a')], { timezone: 'Mars/Olympus' }), /time zone/);
  bad('n', nightly([step('a', { onFail: 'explode' })]), /onFail/);
  bad('n', nightly([step('a', { maxAttempts: 99 })]), /maxAttempts/);
  bad('n', nightly([step('a', { payload: 'x' })]), /payload/);
  bad('n', nightly([step('a', { payload: { blob: 'x'.repeat(70000) } })]), /64 kB/);
  bad('n', nightly([step('a', { capabilities: ['Not Valid'] })]), /capabilities/);
  bad('n', nightly([step('a'), step('b', { when: { step: 'a', path: 'ok' } })]), /comes after/);
  bad('n', nightly([step('a'), step('b', { after: ['a'], when: { step: 'a' } })]), /when needs/);
  bad('n', nightly(Array.from({ length: 61 }, (_, i) => step(`s${i}`))), /at most 60/);
});

test('pipelines: one bad definition does not stop the others', () => {
  const { pipelines, errors } = pl.parsePipelines({ version: 1, pipelines: { good: nightly([step('a')]), broken: nightly([]) } });
  assert.deepEqual(Object.keys(pipelines), ['good']);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^pipeline broken:/);
  assert.deepEqual(pl.parsePipelines(null), { pipelines: {}, errors: [] });
  assert.equal(pl.parsePipelines({ nope: 1 }).errors.length, 1);
});

// ---- the planner --------------------------------------------------------------------------------------------------------------
const NIGHT = pl.parsePipeline('nightly', nightly([
  step('freeze'),
  step('derive', { after: ['freeze'] }),
  step('gate', { after: ['derive'] }),
  step('dealers', { after: ['gate'], when: { step: 'gate', path: 'ok', equals: true } }),
  step('warm', { after: ['derive'], onFail: 'continue' }),
  step('report', { after: ['dealers', 'warm'] }),
]));
const S = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? { status: v } : v]));
const all = (status = 'pending') => Object.fromEntries(NIGHT.steps.map((s) => [s.id, { status }]));

test('plan: only the first step is ready at the start; held holds it back', () => {
  let p = pl.planRun(NIGHT, all(), false);
  assert.deepEqual(p.enqueue, ['freeze']);
  assert.equal(p.run, null);
  p = pl.planRun(NIGHT, all(), true);
  assert.deepEqual(p.enqueue, []);
  assert.deepEqual(p.held, ['freeze']);
});

test('plan: a step waits for ALL its predecessors, and two independent steps run side by side', () => {
  const p = pl.planRun(NIGHT, { ...all(), freeze: { status: 'succeeded' }, derive: { status: 'succeeded' }, gate: { status: 'queued' } }, false);
  assert.deepEqual(p.enqueue, ['warm'], 'warm needs only derive; dealers waits for the gate');
  const p2 = pl.planRun(NIGHT, { ...all(), freeze: { status: 'succeeded' }, derive: { status: 'succeeded' }, gate: { status: 'succeeded', result: { ok: true } }, warm: { status: 'running' } }, false);
  assert.deepEqual(p2.enqueue, ['dealers']);
});

test('plan: the freshness gate decides whether dealers runs (when), and the run still succeeds', () => {
  const base = { ...all(), freeze: { status: 'succeeded' }, derive: { status: 'succeeded' }, gate: { status: 'succeeded', result: { ok: false } }, warm: { status: 'succeeded' } };
  const p = pl.planRun(NIGHT, base, false);
  // skipping propagates inside one pass: dealers is skipped by its condition, report (after dealers) by that
  assert.deepEqual(p.skip, [{ step: 'dealers', reason: 'when_false' }, { step: 'report', reason: 'upstream_skipped:dealers' }]);
  assert.deepEqual(p.enqueue, []);
  assert.equal(p.run, 'succeeded', 'a skipped step is not a failure');
  // when the gate says ok, dealers is queued
  const ok = pl.planRun(NIGHT, { ...base, gate: { status: 'succeeded', result: { ok: true } } }, false);
  assert.deepEqual(ok.enqueue, ['dealers']);
  assert.deepEqual(ok.skip, []);
});

test('plan: a failed step stops what depends on it; onFail continue lets the others go on', () => {
  const failed = { ...all(), freeze: { status: 'succeeded' }, derive: { status: 'failed' } };
  const p = pl.planRun(NIGHT, failed, false);
  assert.deepEqual(p.skip.map((s) => s.step).sort(), ['dealers', 'gate', 'report', 'warm']);
  assert.equal(p.skip.find((s) => s.step === 'gate').reason, 'upstream_failed:derive');
  assert.equal(p.skip.find((s) => s.step === 'dealers').reason, 'upstream_skipped:gate');
  assert.deepEqual(p.enqueue, []);
  assert.equal(p.run, 'failed', 'everything is decided in the same pass, so the run ends failed at once');
  const settled = { ...failed, gate: { status: 'skipped' }, dealers: { status: 'skipped' }, warm: { status: 'skipped' }, report: { status: 'skipped' } };
  assert.equal(pl.planRun(NIGHT, settled, false).run, 'failed');
  // warm has onFail continue: when warm fails, report is NOT skipped because of it
  const warmFailed = { ...all(), freeze: { status: 'succeeded' }, derive: { status: 'succeeded' }, gate: { status: 'succeeded', result: { ok: true } }, dealers: { status: 'succeeded' }, warm: { status: 'failed' } };
  assert.deepEqual(pl.planRun(NIGHT, warmFailed, false).enqueue, ['report']);
});

test('plan: a cancelled step ends the run as cancelled; all succeeded ends it succeeded', () => {
  const ok = Object.fromEntries(NIGHT.steps.map((s) => [s.id, { status: 'succeeded', result: { ok: true } }]));
  assert.equal(pl.planRun(NIGHT, ok, false).run, 'succeeded');
  assert.equal(pl.planRun(NIGHT, { ...ok, report: { status: 'cancelled' } }, false).run, 'cancelled');
  assert.equal(pl.planRun(NIGHT, { ...ok, report: { status: 'failed' } }, true).run, 'failed', 'a hold does not hide how a run ended');
});

test('valueAt reads dot paths and never throws', () => {
  assert.equal(pl.valueAt({ a: { b: 3 } }, 'a.b'), 3);
  assert.equal(pl.valueAt({ a: 1 }, 'a.b.c'), undefined);
  assert.equal(pl.valueAt(null, 'a'), undefined);
});

// ---- the demo hold ------------------------------------------------------------------------------------------------------------
test('demo hold: on, off, expiry and garbage', () => {
  const now = new Date('2026-10-20T12:00:00Z');
  const I = (raw) => DemoHoldService.interpret(raw, now);
  assert.equal(I(null).active, false);
  assert.equal(I({ enabled: true }).active, true, 'no end time: stays on until switched off');
  assert.equal(I({ enabled: true, until: '2026-10-20T18:00:00Z' }).active, true);
  const expired = I({ enabled: true, until: '2026-10-20T11:00:00Z' });
  assert.equal(expired.enabled, true);
  assert.equal(expired.active, false, 'a hold that ran out does not hold');
  assert.equal(I({ enabled: false, until: '2099-01-01T00:00:00Z' }).active, false);
  assert.equal(I({ enabled: 'yes' }).active, false, 'only the boolean true switches it on');
  assert.equal(I({ enabled: true, until: 'not a date' }).until, null);
});

// ---- scrape queue rules -------------------------------------------------------------------------------------------------------
test('capabilities: what a source needs, and the token class cuts what a worker may say', () => {
  assert.deepEqual(q.requiredCapabilities('copart'), ['scrape.copart']);
  assert.deepEqual(q.requiredCapabilities('autohelperbot'), ['scrape.autohelperbot', 'office-vpn']);
  assert.deepEqual(q.sanitizeCapabilities(['scrape.copart', 'Bad Name', 5, 'scrape.copart', null, 'office-vpn']), ['scrape.copart', 'office-vpn']);
  assert.deepEqual(q.sanitizeCapabilities('nope'), []);
  const scrapeClass = { legacy: false, capabilities: ['scrape.copart', 'scrape.iaai', 'scrape.myauto'] };
  const e = q.effectiveCapabilities(['scrape.copart', 'office-vpn', 'scrape.autohelperbot'], scrapeClass);
  assert.deepEqual(e.effective, ['scrape.copart']);
  assert.deepEqual(e.dropped, ['office-vpn', 'scrape.autohelperbot'], 'a token not granted the VPN can never claim AutoHelperBot, whatever the worker says');
  assert.deepEqual(q.effectiveCapabilities(undefined, scrapeClass).effective, []);
  // the old shared token: a worker that says nothing is a plain scraper, never the VPN; one that says something is believed
  const legacy = { legacy: true, capabilities: [] };
  assert.deepEqual(q.effectiveCapabilities(undefined, legacy).effective, ['scrape.copart', 'scrape.iaai', 'scrape.myauto']);
  assert.deepEqual(q.effectiveCapabilities(['scrape.myauto'], legacy).effective, ['scrape.myauto']);
  assert.deepEqual(q.effectiveCapabilities(['x'], undefined), { effective: [], dropped: ['x'] });
});

test('lease numbers: the old 45 minutes when asked for nothing, clamped otherwise; tokens must be UUIDs', () => {
  assert.equal(q.clampLeaseSeconds(undefined), 2700);
  assert.equal(q.clampLeaseSeconds('abc'), 2700);
  assert.equal(q.clampLeaseSeconds(900), 900);
  assert.equal(q.clampLeaseSeconds(1), 30);
  assert.equal(q.clampLeaseSeconds(10 ** 9), 86400);
  assert.equal(q.parseLeaseToken('3F2504E0-4F89-41D3-9A0C-0305E82C3301'), '3f2504e0-4f89-41d3-9a0c-0305e82c3301');
  assert.equal(q.parseLeaseToken("x'; drop table"), null);
  assert.equal(q.parseLeaseToken(12), null);
});

test('mapScrapeRow keeps the shape the worker API always answered with, plus the lease only on a claim', () => {
  const row = { id: 7, source: 'autohelperbot', args: { vin: 'V' }, status: 'claimed', trigger_type: 'manual', requested_by: 'a@b', worker_id: 'w1',
    message: null, result: null, created_at: new Date('2026-10-20T10:00:00Z'), claimed_at: new Date('2026-10-20T10:01:00Z'), finished_at: null,
    capabilities: ['scrape.autohelperbot'], attempts: 1, max_attempts: 3, cancel_requested: false,
    lease_token: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', lease_expires_at: new Date('2026-10-20T10:16:00Z') };
  const plain = q.mapScrapeRow(row);
  assert.equal(plain.leaseToken, undefined);
  assert.deepEqual(plain.capabilities, ['office-vpn', 'scrape.autohelperbot'], 'the source capabilities are always included, even if the row lists fewer');
  const claim = q.mapScrapeRow(row, true, 900);
  assert.equal(claim.leaseToken, row.lease_token);
  assert.equal(claim.leaseSeconds, 900);
  assert.equal(claim.leaseExpiresAt, '2026-10-20T10:16:00.000Z');
  assert.equal(claim.workerId, 'w1');
  assert.equal(claim.triggerType, 'manual');
});

// ---- job status derivation ----------------------------------------------------------------------------------------------------
test('job error codes come from the text a worker or the database wrote', () => {
  const e = (status, text) => jobs.parseJobError(status, text);
  assert.deepEqual(e('failed', 'fit_failed: no fit for toyota camry'), { code: 'fit_failed', message: 'no fit for toyota camry', retryable: false });
  assert.equal(e('failed', 'store_unavailable: the store is loading').retryable, true);
  assert.equal(e('failed', 'lease expired after the last attempt').code, 'lease_expired');
  assert.equal(e('failed', 'lease expired, requeued | lease expired after the last attempt').retryable, true);
  assert.equal(e('failed', 'lease expired, requeued | fit_failed: no fit').code, 'fit_failed', 'the LAST part ended the job');
  assert.equal(e('failed', 'promote_gate_failed: golden: Camry s3 is 6,100, expected 6,437').code, 'promote_gate_failed');
  assert.equal(e('failed', 'pointer_moved: serving is now 3').code, 'pointer_moved');
  const odd = e('failed', 'Traceback (most recent call last):\n  File "x.py", line 3\nValueError: boom');
  assert.equal(odd.code, 'internal_error');
  assert.equal(odd.message.includes('\n'), false, 'one line, never a stack trace');
  assert.ok(odd.message.length <= 300);
  assert.equal(e('failed', 'not_a_known_code: whatever').code, 'internal_error');
  assert.equal(e('failed', null).message, 'The job failed.');
  assert.equal(e('cancelled', 'cancelled_by_admin: cancelled by a@b.test').code, 'cancelled_by_admin');
  assert.equal(e('cancelled', 'cancelled_by_admin: cancelled by a@b.test').message, 'cancelled by a@b.test');
  assert.equal(e('cancelled', null).message, 'Cancelled by an administrator.');
  assert.equal(e('failed', 'x'.repeat(1000)).message.length, 300);
});

test('job progress is only {fraction, step}', () => {
  assert.deepEqual(jobs.shapeProgress({ fraction: 0.4, step: 'fitting', secret: 'x', pid: 1 }), { fraction: 0.4, step: 'fitting' });
  assert.deepEqual(jobs.shapeProgress({ done: 5, total: 20 }), { fraction: 0.25 });
  assert.deepEqual(jobs.shapeProgress({ fraction: 7 }), { fraction: 1 });
  assert.deepEqual(jobs.shapeProgress({ step: 'Not A Code' }), null);
  assert.equal(jobs.shapeProgress(null), null);
  assert.equal(jobs.shapeProgress([1]), null);
});

test('who may read a job: price.* anyone, otherwise admin or the requester', () => {
  const expert = { id: 3, email: 'Expert@Demo.Test', role: 'expert', name: null };
  const admin = { id: 2, email: 'admin@demo.test', role: 'admin', name: null };
  assert.equal(jobs.canReadJob(expert, { kind: 'price.estimate', requested_by: null }), true);
  assert.equal(jobs.canReadJob(expert, { kind: 'scrape.myauto', requested_by: 'someone@else.test' }), false);
  assert.equal(jobs.canReadJob(expert, { kind: 'scrape.autohelperbot', requested_by: 'expert@demo.test' }), true, 'the requester, whatever the case of the address');
  assert.equal(jobs.canReadJob(expert, { kind: 'registry.promote', requested_by: null }), false);
  assert.equal(jobs.canReadJob(admin, { kind: 'registry.promote', requested_by: null }), true);
  assert.equal(jobs.canReadJob({ ...expert, email: '' }, { kind: 'scrape.myauto', requested_by: '' }), false);
});

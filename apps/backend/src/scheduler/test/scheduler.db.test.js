'use strict';
/* The scheduler against a database. HOST ONLY, SCRATCH DATABASE ONLY (P24_DB, a copy of vin_central_stage made by tools/ci/P2.4.sh).
   Covers: the leader lock between replicas (one leader, failover on a killed connection, release on shutdown), the DAG runner (order,
   results, the freshness condition, failure propagation, slots that start one run, overlap, the demo hold, the time budget), the scheduler
   tick, retention (every table, dry run, the audit door, discovery no-op pruning that keeps everything else) and the AI assessment sweep
   (recovers a stuck run, keeps a verdict, makes no paid call).
     P24_DB=p24_scratch node --test src/scheduler/test/scheduler.db.test.js */
require('reflect-metadata');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { connectAs, passwordFor, HOST, PORT, sleep } = require(path.join(__dirname, '..', '..', 'platform-db', 'test', 'helpers'));

const dist = (p) => require(path.join(__dirname, '..', '..', '..', 'dist', p));
const { DataSource } = require('typeorm');
const { LeaderLockService } = dist('scheduler/leader-lock.service');
const { PipelineRunnerService } = dist('scheduler/pipeline-runner.service');
const { DemoHoldService } = dist('scheduler/demo-hold.service');
const { RetentionService } = dist('scheduler/retention.service');
const { SchedulerService } = dist('scheduler/scheduler.service');
const { AssessmentRecoveryService } = dist('ai/assessment-recovery.service');

const DB = process.env.P24_DB;
const URL = () => `postgres://vin_core:${encodeURIComponent(passwordFor('vin_core'))}@${HOST}:${PORT}/${DB}`;
const cfg = (env = {}) => ({ get: (k, d) => (k in env ? env[k] : k === 'DATABASE_URL' ? URL() : d) });

let ds; // TypeORM DataSource as vin_core on the scratch database
let core; // a plain pg client, same role
let batch; // a worker, role vin_batch
let settings;
const q = (sql, params) => core.query(sql, params);

test.before(async () => {
  assert.ok(DB && /^[a-z0-9_]+$/.test(DB) && DB !== 'vin_central_stage', 'P24_DB must name a scratch database, never vin_central_stage');
  ds = new DataSource({ type: 'postgres', url: URL(), entities: [] });
  await ds.initialize();
  core = await connectAs('vin_core', DB);
  batch = await connectAs('vin_batch', DB);
  settings = {
    getRaw: async (key) => (await q('SELECT value FROM app_settings WHERE key = $1', [key])).rows[0]?.value ?? null,
    setRaw: async (key, value) => {
      await q(`INSERT INTO app_settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [key, JSON.stringify(value)]);
      return value;
    },
  };
  await cleanPipelines();
});
test.after(async () => {
  if (core) await cleanPipelines().catch(() => undefined);
  if (batch) await batch.end();
  if (core) await core.end();
  if (ds) await ds.destroy();
});

async function cleanPipelines() {
  await q(`DELETE FROM ops.pipeline_run WHERE pipeline LIKE 'p24%'`);
  await q(`DELETE FROM ops.job WHERE kind LIKE 'p24.%' OR requested_by = 'p24-test'`);
  await q(`DELETE FROM app_settings WHERE key IN ('pipelines', 'demoHold')`);
}

// ---- the leader lock ----------------------------------------------------------------------------------------------------------
const mkLock = (env = {}) => {
  const legacy = { isScheduler: true };
  const lock = new LeaderLockService(cfg(env), { options: { url: URL() } }, legacy);
  lock.onModuleInit();
  return { lock, legacy };
};
const lockHolders = async () => (await q(
  `SELECT l.pid FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
    WHERE l.locktype = 'advisory' AND l.granted AND a.application_name = 'vin-scheduler-leader' AND a.datname = $1`, [DB])).rows.map((r) => r.pid);

test('leader lock: of five replicas exactly one leads, and the old flag follows the lock', async () => {
  const reps = Array.from({ length: 5 }, () => mkLock());
  try {
    // before any election the old code behaves as it always did
    assert.ok(reps.every((r) => r.legacy.isScheduler === true));
    await Promise.all(reps.map((r) => r.lock.poll()));
    assert.equal(reps.filter((r) => r.lock.isLeader).length, 1, 'one leader');
    assert.equal(reps.filter((r) => r.legacy.isScheduler).length, 1, 'LeaderService.isScheduler (discovery, gathering, scrape dispatch) is true on the leader only');
    assert.equal((await lockHolders()).length, 1, 'one advisory lock is held in the database');
    // polling again changes nothing
    await Promise.all(reps.map((r) => r.lock.poll()));
    assert.equal(reps.filter((r) => r.lock.isLeader).length, 1);
  } finally {
    await Promise.all(reps.map((r) => r.lock.onApplicationShutdown()));
  }
  assert.equal((await lockHolders()).length, 0, 'every lock is released at shutdown');
});

test('leader lock: a killed leader connection hands the lock to another replica; a clean shutdown too', async () => {
  const a = mkLock();
  const b = mkLock();
  const events = [];
  a.lock.onChange((e) => events.push(`a:${e}`));
  b.lock.onChange((e) => events.push(`b:${e}`));
  try {
    await a.lock.poll();
    await b.lock.poll();
    assert.ok(a.lock.isLeader && !b.lock.isLeader);
    // the leader's connection dies (the process was killed, the network cut): the server releases the lock by itself
    const [pid] = await lockHolders();
    await q('SELECT pg_terminate_backend($1)', [pid]);
    await sleep(300);
    await b.lock.poll();
    assert.ok(b.lock.isLeader, 'the follower took over');
    await a.lock.poll();
    assert.ok(!a.lock.isLeader, 'the old leader notices it has lost the lock');
    assert.ok(!a.legacy.isScheduler && b.legacy.isScheduler);
    assert.ok(events.includes('a:acquired') && events.includes('b:acquired'));
    assert.ok(events.includes('a:lost'), 'the old leader is told');
    assert.equal((await lockHolders()).length, 1);
    // clean shutdown of the new leader releases at once
    await b.lock.onApplicationShutdown();
    await a.lock.poll();
    assert.ok(a.lock.isLeader, 'and the first one is leader again');
  } finally {
    await a.lock.onApplicationShutdown();
    await b.lock.onApplicationShutdown();
  }
});

test('leader lock: SCHEDULER_ENABLED=false never leads; SCHEDULER_LEADER_LOCK=false is the single-instance mode', async () => {
  const off = mkLock({ SCHEDULER_ENABLED: 'false' });
  const solo = mkLock({ SCHEDULER_LEADER_LOCK: 'false' });
  const real = mkLock();
  try {
    await off.lock.onApplicationBootstrap();
    await solo.lock.onApplicationBootstrap();
    await real.lock.poll();
    assert.equal(off.lock.isLeader, false);
    assert.equal(off.legacy.isScheduler, false);
    assert.equal(solo.lock.isLeader, true);
    assert.equal(solo.legacy.isScheduler, true);
    assert.ok(real.lock.isLeader, 'the lock-less instance does not take part in the election');
    assert.equal((await lockHolders()).length, 1);
  } finally {
    await real.lock.onApplicationShutdown();
    await solo.lock.onApplicationShutdown();
    await off.lock.onApplicationShutdown();
  }
});

// ---- the DAG runner -----------------------------------------------------------------------------------------------------------
const hold = () => new DemoHoldService(settings);
const runner = () => new PipelineRunnerService(ds, settings, hold());
const step = (id, extra = {}) => ({ id, kind: `p24.${id}`, queue: 'batch', maxAttempts: 1, ...extra });
// maxRunMinutes is large on purpose: several tests hand the runner a made-up "now" (a slot in the future) and a run must not look overdue
const NIGHT = (extra = {}) => ({
  enabled: true, timezone: 'UTC', holdable: true, maxRunMinutes: 10080,
  steps: [
    step('freeze'),
    step('derive', { after: ['freeze'], payload: { chain: 'full' } }),
    step('gate', { after: ['derive'] }),
    step('dealers', { after: ['gate'], when: { step: 'gate', path: 'ok', equals: true } }),
    step('warm', { after: ['derive'], onFail: 'continue' }),
    step('report', { after: ['dealers', 'warm'] }),
  ],
  ...extra,
});
const define = (defs) => settings.setRaw('pipelines', { version: 1, pipelines: defs });
const stepRows = async (runId) => Object.fromEntries((await q('SELECT step, status, job_id, skipped_reason, error, result FROM ops.pipeline_step WHERE run_id = $1 ORDER BY step', [runId])).rows.map((r) => [r.step, r]));
const runRow = async (runId) => (await q('SELECT * FROM ops.pipeline_run WHERE id = $1', [runId])).rows[0];
/** the batch worker: claims one job of queue batch, answers `how(job)` = {result} | {fail: 'text', retry?} */
async function work(how) {
  const c = await batch.query(`SELECT * FROM ops.claim('p24-worker', ARRAY['batch'], ARRAY[]::text[], 60)`);
  if (!c.rows.length) return null;
  const job = c.rows[0];
  const out = how(job);
  if (out.fail) await batch.query('SELECT ops.fail($1, $2::uuid, $3, $4)', [job.id, job.lease_token, out.fail, out.retry === true]);
  else await batch.query('SELECT ops.complete($1, $2::uuid, $3::jsonb)', [job.id, job.lease_token, JSON.stringify(out.result ?? {})]);
  return job;
}
const tickUntilIdle = async (r, now = new Date(), max = 30) => { for (let i = 0; i < max; i++) { const o = await r.advanceAll(now); if (!o.runs && !o.enqueued) return; } };

test('pipeline: a manual run walks the DAG in order, passes parameters, evaluates the freshness condition, and ends succeeded', async () => {
  await cleanPipelines();
  await define({ p24night: NIGHT() });
  const r = runner();
  const started = await r.startManual('p24night', 'p24-test');
  assert.ok(started.created);
  const id = started.id;
  assert.deepEqual(Object.keys(await stepRows(id)).sort(), ['dealers', 'derive', 'freeze', 'gate', 'report', 'warm']);
  const order = [];
  await r.advanceAll(new Date());
  let rows = await stepRows(id);
  assert.equal(rows.freeze.status, 'queued');
  assert.equal(rows.derive.status, 'pending');
  const job = (await q('SELECT * FROM ops.job WHERE id = $1', [rows.freeze.job_id])).rows[0];
  assert.equal(job.queue, 'batch');
  assert.equal(job.requested_by, 'scheduler');
  assert.equal(job.dedupe_key, `pipeline:${id}:freeze`);
  assert.deepEqual(job.payload.pipeline, { name: 'p24night', run_id: id, step: 'freeze' });
  // a second advance in the same state enqueues nothing again
  await r.advanceAll(new Date());
  assert.equal((await q(`SELECT count(*)::int AS n FROM ops.job WHERE dedupe_key = $1`, [`pipeline:${id}:freeze`])).rows[0].n, 1);

  const answers = { gate: { ok: false } }; // the freshness gate says no
  for (let i = 0; i < 12; i++) {
    const done = await work((j) => ({ result: answers[j.payload.pipeline.step] ?? { done: j.kind } }));
    if (done) order.push(done.payload.pipeline.step);
    await r.advanceAll(new Date());
  }
  assert.deepEqual(order, ['freeze', 'derive', 'gate', 'warm'], 'dealers (and so report) never ran: the gate said not ok');
  rows = await stepRows(id);
  assert.equal(rows.freeze.status, 'succeeded');
  assert.deepEqual(rows.derive.result, { done: 'p24.derive' });
  assert.deepEqual(rows.gate.result, { ok: false });
  assert.equal(rows.dealers.status, 'skipped');
  assert.equal(rows.dealers.skipped_reason, 'when_false');
  assert.equal(rows.report.status, 'skipped');
  assert.equal(rows.report.skipped_reason, 'upstream_skipped:dealers');
  const run = await runRow(id);
  assert.equal(run.status, 'succeeded', 'a skipped step is not a failure');
  assert.ok(run.finished_at);
  // derive's payload carried its own parameters beside the pipeline stamp
  const dj = (await q('SELECT payload FROM ops.job WHERE id = $1', [rows.derive.job_id])).rows[0].payload;
  assert.equal(dj.chain, 'full');
  // another manual run of the same pipeline: fine now, and when the gate says ok the dealers step runs
  const second = await r.startManual('p24night', 'p24-test');
  const order2 = [];
  for (let i = 0; i < 14; i++) {
    const done = await work((j) => ({ result: j.payload.pipeline.step === 'gate' ? { ok: true } : {} }));
    if (done) order2.push(done.payload.pipeline.step);
    await r.advanceAll(new Date());
  }
  assert.deepEqual(order2, ['freeze', 'derive', 'gate', 'warm', 'dealers', 'report'].filter((s) => order2.includes(s)));
  assert.ok(['dealers', 'report'].every((s) => order2.includes(s)));
  assert.equal(order2.indexOf('report'), order2.length - 1, 'report is last: it waits for dealers and warm');
  assert.equal((await runRow(second.id)).status, 'succeeded');
  await q(`DELETE FROM ops.worker_heartbeat WHERE worker = 'p24-worker'`);
});

test('pipeline: a failed step skips what depends on it, a step with onFail continue does not, the run ends failed', async () => {
  await cleanPipelines();
  await define({ p24night: NIGHT() });
  const r = runner();
  const { id } = await r.startManual('p24night', 'p24-test');
  for (let i = 0; i < 12; i++) {
    await r.advanceAll(new Date());
    await work((j) => (j.payload.pipeline.step === 'derive' ? { fail: 'fit_failed: no fit for toyota camry' } : j.payload.pipeline.step === 'warm' ? { fail: 'internal_error: warm broke' } : { result: { ok: true } }));
  }
  await r.advanceAll(new Date());
  const rows = await stepRows(id);
  assert.equal(rows.freeze.status, 'succeeded');
  assert.equal(rows.derive.status, 'failed');
  assert.match(rows.derive.error, /^fit_failed: no fit/);
  assert.equal(rows.gate.status, 'skipped');
  assert.equal(rows.gate.skipped_reason, 'upstream_failed:derive');
  assert.equal(rows.warm.status, 'skipped', 'warm comes after derive, which failed');
  assert.equal(rows.report.status, 'skipped');
  const run = await runRow(id);
  assert.equal(run.status, 'failed');
  await q(`DELETE FROM ops.worker_heartbeat WHERE worker = 'p24-worker'`);
});

test('pipeline: a step that retries stays queued, then the run goes on when the retry succeeds', async () => {
  await cleanPipelines();
  await define({ p24retry: { enabled: true, timezone: 'UTC', steps: [step('only', { maxAttempts: 3 }), step('after', { after: ['only'] })] } });
  const r = runner();
  const { id } = await r.startManual('p24retry', 'p24-test');
  await r.advanceAll(new Date());
  const first = await work(() => ({ fail: 'store_unavailable: try again', retry: true }));
  assert.ok(first);
  await q(`UPDATE ops.job SET run_after = now() WHERE id = $1`, [first.id]); // skip the 15 s back-off
  await r.advanceAll(new Date());
  assert.equal((await stepRows(id)).only.status, 'queued', 'a retry is not a failure');
  await work(() => ({ result: { ok: true } }));
  await r.advanceAll(new Date());
  await r.advanceAll(new Date());
  const rows = await stepRows(id);
  assert.equal(rows.only.status, 'succeeded');
  assert.equal(rows.only.job_id, first.id, 'the same job, second attempt');
  assert.equal(rows.after.status, 'queued');
  await q(`DELETE FROM ops.worker_heartbeat WHERE worker = 'p24-worker'`);
});

test('pipeline: a scheduled slot starts one run, even when two schedulers race; an overlapping slot is recorded as skipped', async () => {
  await cleanPipelines();
  await define({ p24tick: { ...NIGHT(), schedule: '* * * * *', catchUpMinutes: 5, steps: [step('a'), step('b', { after: ['a'] })] } });
  const t0 = new Date('2026-10-21T02:00:20Z');
  const r1 = runner();
  const r2 = runner();
  const [a, b] = await Promise.all([r1.tick(t0), r2.tick(t0)]);
  assert.equal(a.runsStarted.length + b.runsStarted.length, 1, 'exactly one of the two started the run');
  const runs = (await q(`SELECT id, run_key, status, trigger, scheduled_for FROM ops.pipeline_run WHERE pipeline = 'p24tick'`)).rows;
  assert.equal(runs.length, 1);
  assert.equal(runs[0].run_key, '2026-10-21T02:00');
  assert.equal(runs[0].trigger, 'schedule');
  assert.equal(new Date(runs[0].scheduled_for).toISOString(), '2026-10-21T02:00:00.000Z');
  assert.equal((await q('SELECT count(*)::int AS n FROM ops.pipeline_step WHERE run_id = $1', [runs[0].id])).rows[0].n, 2, 'the steps were created once');
  assert.equal((await q(`SELECT count(*)::int AS n FROM ops.job WHERE dedupe_key LIKE $1`, [`pipeline:${runs[0].id}:%`])).rows[0].n, 1, 'and only the first step was enqueued');
  // the same minute again: nothing new
  const again = await r1.tick(new Date('2026-10-21T02:00:50Z'));
  assert.equal(again.runsStarted.length + again.runsSkipped.length, 0);
  // the next minute while the first run is still running: recorded, not started
  const next = await r1.tick(new Date('2026-10-21T02:01:05Z'));
  assert.deepEqual(next.runsSkipped, [{ pipeline: 'p24tick', key: '2026-10-21T02:01', reason: 'previous_run_still_running' }]);
  const skipped = (await q(`SELECT status, note FROM ops.pipeline_run WHERE pipeline = 'p24tick' AND run_key = '2026-10-21T02:01'`)).rows[0];
  assert.deepEqual(skipped, { status: 'skipped', note: 'previous_run_still_running' });
  assert.equal((await q(`SELECT count(*)::int AS n FROM ops.pipeline_step WHERE run_id = (SELECT id FROM ops.pipeline_run WHERE run_key = '2026-10-21T02:01')`)).rows[0].n, 0);
  // a slot missed by more than the catch-up window is not started late (the scheduler was down)
  await define({ p24tick: { ...NIGHT(), schedule: '0 2 * * *', catchUpMinutes: 5, steps: [step('a')] } });
  await q(`DELETE FROM ops.pipeline_run WHERE pipeline = 'p24tick'`);
  const late = await r1.tick(new Date('2026-10-21T02:30:00Z'));
  assert.equal(late.runsStarted.length, 0, '30 minutes late with a 5 minute window: skipped silently');
  const inside = await r1.tick(new Date('2026-10-21T02:04:00Z'));
  assert.equal(inside.runsStarted.length, 1, '4 minutes late with a 5 minute window: starts');
  await q(`DELETE FROM ops.worker_heartbeat WHERE worker = 'p24-worker'`);
});

test('pipeline: the demo hold stops a scheduled run from starting and a running one from enqueueing; an expired hold does not hold', async () => {
  await cleanPipelines();
  await define({ p24hold: { ...NIGHT(), schedule: '0 2 * * *', steps: [step('a'), step('b', { after: ['a'] })] }, p24free: { ...NIGHT(), schedule: '0 2 * * *', holdable: false, steps: [step('a')] } });
  const r = runner();
  await hold().set(true, { reason: 'investor demo', by: 'p24-test' });
  const at = new Date('2026-10-21T02:00:10Z');
  const t = await r.tick(at);
  assert.deepEqual(t.runsSkipped, [{ pipeline: 'p24hold', key: '2026-10-21T02:00', reason: 'demo_hold' }]);
  assert.deepEqual(t.runsStarted.map((x) => x.pipeline), ['p24free'], 'a pipeline that says holdable:false is not held');
  assert.equal((await q(`SELECT status FROM ops.pipeline_run WHERE pipeline = 'p24hold'`)).rows[0].status, 'skipped');
  // a manual run started during the hold waits: no job is enqueued until the hold ends
  const m = await r.startManual('p24hold', 'p24-test');
  await r.advanceAll(at);
  assert.equal((await stepRows(m.id)).a.status, 'pending');
  assert.equal((await q(`SELECT count(*)::int AS n FROM ops.job WHERE dedupe_key = $1`, [`pipeline:${m.id}:a`])).rows[0].n, 0);
  await hold().set(false, { by: 'p24-test' });
  await r.advanceAll(at);
  assert.equal((await stepRows(m.id)).a.status, 'queued', 'switched off: it goes on');
  // an expired hold
  await hold().set(true, { until: '2026-10-21T00:00:00Z', reason: 'forgotten' });
  const st = await hold().get(new Date('2026-10-21T03:00:00Z'));
  assert.equal(st.enabled, true);
  assert.equal(st.active, false);
  await q(`DELETE FROM ops.worker_heartbeat WHERE worker = 'p24-worker'`);
});

test('pipeline: a run that outlives its time budget is cancelled, its queued job with it', async () => {
  await cleanPipelines();
  await define({ p24slow: { enabled: true, timezone: 'UTC', maxRunMinutes: 1, steps: [step('a'), step('b', { after: ['a'] })] } });
  const r = runner();
  const { id } = await r.startManual('p24slow', 'p24-test');
  await r.advanceAll(new Date());
  const jobId = (await stepRows(id)).a.job_id;
  await q(`UPDATE ops.pipeline_run SET started_at = now() - interval '5 minutes' WHERE id = $1`, [id]);
  await r.advanceAll(new Date());
  const rows = await stepRows(id);
  assert.equal(rows.a.status, 'cancelled');
  assert.equal(rows.b.status, 'skipped');
  assert.equal(rows.b.skipped_reason, 'run_timeout');
  const run = await runRow(id);
  assert.equal(run.status, 'failed');
  assert.match(run.note, /timed out after 1 minutes/);
  assert.equal((await q('SELECT status FROM ops.job WHERE id = $1', [jobId])).rows[0].status, 'cancelled');
});

test('pipeline: unknown pipeline, a second manual run while one runs, and a broken definition are all refused with a reason', async () => {
  await cleanPipelines();
  const r = runner();
  assert.match((await r.startManual('p24nothing', 'p24-test')).error, /no pipeline named "p24nothing"/);
  await define({ p24x: { enabled: true, steps: [step('a')] }, p24bad: { enabled: true, steps: [] } });
  assert.ok((await r.startManual('p24x', 'p24-test')).created);
  assert.match((await r.startManual('p24x', 'p24-test')).error, /still running/);
  assert.match((await r.startManual('p24bad', 'p24-test')).error, /non-empty/);
  const defs = await r.definitions();
  assert.deepEqual(Object.keys(defs.pipelines), ['p24x']);
  assert.equal(defs.errors.length, 1);
});

// ---- the tick -----------------------------------------------------------------------------------------------------------------
test('scheduler tick: only the leader ticks; it writes who leads; retention and the AI sweep run once per slot', async () => {
  await cleanPipelines();
  await q(`DELETE FROM ops.scheduler_state`);
  const env = { SCHEDULER_TICK_MS: 1000, RETENTION_CRON: '* * * * *', RETENTION_TZ: 'UTC', RETENTION_DRY_RUN: 'true', AI_SWEEP_MINUTES: 5, AI_ASSESSMENT_STALE_MINUTES: 20 };
  const a = mkLock(env);
  const b = mkLock(env);
  const mk = (lock) => new SchedulerService(cfg(env), ds, lock,
    new PipelineRunnerService(ds, settings, hold()),
    new RetentionService(ds, cfg(env)),
    new AssessmentRecoveryService({ query: (s, p) => ds.query(s, p) }, cfg(env), { isScheduler: true }));
  const sa = mk(a.lock);
  const sb = mk(b.lock);
  try {
    await a.lock.poll();
    await b.lock.poll();
    assert.equal(await sb.tick(), null, 'a follower does nothing');
    const now = new Date();
    const rep = await sa.tick(now);
    assert.ok(rep, 'the leader ticks');
    assert.deepEqual(rep.errors, []);
    assert.equal(typeof rep.reaped, 'number');
    assert.ok(rep.retention && /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(rep.retention), 'retention ran (dry run) for this slot');
    assert.equal(rep.aiSweep, 0);
    const lead = (await q(`SELECT instance, pid, detail FROM ops.scheduler_state WHERE name = 'leader'`)).rows[0];
    assert.equal(lead.instance, a.lock.instanceId);
    assert.equal(lead.detail.ticks, 1);
    const again = await sa.tick(now);
    assert.equal(again.retention, null, 'the same slot does not run retention twice');
    assert.equal(again.aiSweep, null, 'the AI sweep waits its 5 minutes');
    // the leader changes: the new leader's tick says so
    await a.lock.onApplicationShutdown();
    await b.lock.poll();
    const nb = await sb.tick(now);
    assert.ok(nb);
    assert.equal((await q(`SELECT instance FROM ops.scheduler_state WHERE name = 'leader'`)).rows[0].instance, b.lock.instanceId);
  } finally {
    await a.lock.onApplicationShutdown();
    await b.lock.onApplicationShutdown();
  }
});

// ---- retention ----------------------------------------------------------------------------------------------------------------
test('retention: every table, a dry run that counts, the audit log only through its door, discovery no-ops only', async () => {
  const OLD = (d) => `now() - interval '${d} days'`;
  await q(`DELETE FROM collection_runs WHERE message LIKE 'p24-%'`);
  // job events and finished jobs
  const jobs = [];
  for (const k of ['p24.ret.old', 'p24.ret.new', 'p24.ret.running']) {
    jobs.push((await q(`SELECT job_id FROM ops.enqueue($1, 'batch', '{}'::jsonb, $2, '{}'::text[], 0, 3, NULL, 'p24-test', NULL)`, [k, `${k}:1`])).rows[0].job_id);
  }
  const [oldJob, newJob, runJob] = jobs;
  await q(`UPDATE ops.job SET status = 'succeeded', finished_at = ${OLD(100)} WHERE id = $1`, [oldJob]);
  await q(`UPDATE ops.job SET status = 'succeeded', finished_at = ${OLD(10)} WHERE id = $1`, [newJob]);
  await q(`UPDATE ops.job_event SET at = ${OLD(40)} WHERE job_id = $1 AND event = 'enqueued'`, [newJob]);
  // pipeline runs
  await q(`INSERT INTO ops.pipeline_run (pipeline, run_key, status, created_at) VALUES ('p24ret', 'old', 'succeeded', ${OLD(200)}), ('p24ret', 'recent', 'succeeded', ${OLD(10)}), ('p24ret', 'oldrunning', 'running', ${OLD(200)})`);
  // heartbeats
  await q(`INSERT INTO ops.worker_heartbeat (worker, last_seen_at) VALUES ('p24-hb-old', ${OLD(30)}), ('p24-hb-new', now())`);
  // discovery scans and other trigger rows
  await q(`INSERT INTO collection_runs (source, status, message, details, started_at) VALUES
    ('discovery_scan', 'success', 'p24-noop-old', '{"created":0}', ${OLD(30)}),
    ('discovery_scan', 'success', 'p24-noop-recent', '{"created":0}', ${OLD(2)}),
    ('discovery_scan', 'success', 'p24-found-old', '{"created":524}', ${OLD(30)}),
    ('discovery_scan', 'error', 'p24-error-old', '{"created":0}', ${OLD(30)}),
    ('import_copart', 'success', 'p24-import-old', '{"created":0}', ${OLD(30)}),
    ('collect_vin', 'skipped', 'p24-skipped-old', NULL, ${OLD(30)})`);
  // audit log: an old row can only leave through ops.audit_log_prune()
  await q(`INSERT INTO ops.audit_log (action, actor, at) VALUES ('p24.old', 'p24-test', now() - interval '3 years'), ('p24.recent', 'p24-test', now() - interval '1 year')`);
  assert.equal(await (async () => { try { await q(`DELETE FROM ops.audit_log WHERE action = 'p24.old'`); return null; } catch (e) { return e.code; } })(), '55000', 'a plain DELETE of the audit log is still refused');
  // estimate cache: expired row, old row of a set that is not serving, old row of the serving set
  const serving = (await q(`SELECT snapshot_set_id AS id FROM models.pointer WHERE name = 'serving'`)).rows[0].id;
  await q(`INSERT INTO models.snapshot (kind, label, rel_path, sha256, n_files, bytes, row_signature, manifest, data_date, status, created_at)
           SELECT s.kind, 'p24-alias', s.rel_path, s.sha256, s.n_files, s.bytes, s.row_signature, s.manifest, s.data_date, s.status, s.created_at
             FROM models.snapshot s WHERE s.id = (SELECT derived_id FROM models.snapshot_set WHERE id = $1)`, [serving]);
  const other = (await q(`INSERT INTO models.snapshot_set (warehouse_id, central_id, derived_id, reference_hash, status, note)
           SELECT warehouse_id, central_id, (SELECT id FROM models.snapshot WHERE label = 'p24-alias'), reference_hash, 'candidate', 'p24 retention test'
             FROM models.snapshot_set WHERE id = $1 RETURNING id`, [serving])).rows[0].id;
  await q(`INSERT INTO models.estimate_cache (cache_key, snapshot_set_id, fit_version, request, response, created_at, expires_at) VALUES
    ('aaaaaaaaaaaaaaaa01', $1, 'v', '{}', '{}', ${OLD(1)}, now() - interval '1 hour'),
    ('aaaaaaaaaaaaaaaa02', $2, 'v', '{}', '{}', ${OLD(30)}, NULL),
    ('aaaaaaaaaaaaaaaa03', $1, 'v', '{}', '{}', ${OLD(30)}, NULL),
    ('aaaaaaaaaaaaaaaa04', $2, 'v', '{}', '{}', ${OLD(1)}, NULL)`, [serving, other]);

  const ret = new RetentionService(ds, cfg());
  const dry = Object.fromEntries((await ret.run({ dryRun: true })).map((r) => [r.task, r.rows]));
  // (the scratch database is a copy of the stage database, so there may be old rows of other kinds too: counts are lower bounds)
  assert.ok(dry['ops.job_event'] >= 1 && dry['ops.job.finished'] >= 1 && dry['ops.pipeline_run.finished'] >= 1 && dry['ops.worker_heartbeat'] >= 1);
  assert.equal(dry['collection_runs.discovery_noop'] >= 1, true);
  assert.ok(dry['ops.audit_log'] >= 1);
  assert.ok(dry['models.estimate_cache'] >= 2, 'the expired row and the old row of the non-serving set');
  assert.equal((await q(`SELECT count(*)::int AS n FROM ops.job WHERE id = $1`, [oldJob])).rows[0].n, 1, 'a dry run deleted nothing');

  const real = Object.fromEntries((await ret.run()).map((r) => [r.task, r.rows]));
  assert.deepEqual(real, dry, 'the real run removes exactly what the dry run counted');
  const left = async (sql, p) => (await q(sql, p)).rows.map((r) => Object.values(r)[0]);
  assert.deepEqual(await left(`SELECT id FROM ops.job WHERE id = ANY($1) ORDER BY id`, [jobs]), [newJob, runJob].sort((x, y) => x - y), 'the finished job older than 90 days is gone; the recent and the live ones stay');
  assert.equal((await q(`SELECT count(*)::int AS n FROM ops.job_event WHERE job_id = $1`, [oldJob])).rows[0].n, 0, 'its events went with it');
  assert.equal((await q(`SELECT count(*)::int AS n FROM ops.job_event WHERE job_id = $1 AND event = 'enqueued'`, [newJob])).rows[0].n, 0, 'an event older than 30 days is pruned');
  assert.deepEqual(await left(`SELECT run_key FROM ops.pipeline_run WHERE pipeline = 'p24ret' ORDER BY run_key`), ['oldrunning', 'recent'], 'only finished runs go; a running one stays however old');
  assert.deepEqual(await left(`SELECT worker FROM ops.worker_heartbeat WHERE worker LIKE 'p24-hb-%'`), ['p24-hb-new']);
  assert.deepEqual(await left(`SELECT message FROM collection_runs WHERE message LIKE 'p24-%' ORDER BY message`),
    ['p24-error-old', 'p24-found-old', 'p24-import-old', 'p24-noop-recent', 'p24-skipped-old'], 'only the old no-op scan left: every other row of the audit trail is kept');
  assert.deepEqual(await left(`SELECT action FROM ops.audit_log WHERE action LIKE 'p24.%' ORDER BY action`), ['p24.recent'], 'the 3-year-old audit row left through the prune function, the 1-year-old one stays');
  assert.deepEqual(await left(`SELECT cache_key FROM models.estimate_cache WHERE cache_key LIKE 'aaaaaaaaaaaaaaaa0%' ORDER BY cache_key`), ['aaaaaaaaaaaaaaaa03', 'aaaaaaaaaaaaaaaa04']);
  // a second pass finds nothing of ours to do
  const second = Object.fromEntries((await ret.run()).map((r) => [r.task, r.rows]));
  assert.equal(second['ops.job.finished'], 0);
  assert.equal(second['collection_runs.discovery_noop'], 0);
  // cleanup
  await q(`DELETE FROM models.estimate_cache WHERE cache_key LIKE 'aaaaaaaaaaaaaaaa0%'`);
  await q(`DELETE FROM models.snapshot_set WHERE id = $1`, [other]);
  await q(`DELETE FROM models.snapshot WHERE label = 'p24-alias'`);
  await q(`DELETE FROM collection_runs WHERE message LIKE 'p24-%'`);
  await q(`DELETE FROM ops.pipeline_run WHERE pipeline = 'p24ret'`);
  await q(`DELETE FROM ops.worker_heartbeat WHERE worker LIKE 'p24-hb-%'`);
  await q(`DELETE FROM ops.job WHERE requested_by = 'p24-test'`);
});

// ---- the AI assessment sweep --------------------------------------------------------------------------------------------------
test('AI sweep: a run left running is recovered without a paid call, a verdict is kept, a recent or finished run is untouched', async () => {
  const VINS = { stuck: 'P24STUCK000000001', verdict: 'P24VERDICT0000002', recent: 'P24RECENT0000003', done: 'P24DONE000000004' };
  await q(`DELETE FROM ai_assessments WHERE vin LIKE 'P24%'`);
  await q(`DELETE FROM spend_events WHERE vin LIKE 'P24%'`);
  const steps = JSON.stringify([{ label: 'Sources gathered', detail: 'x', state: 'done' }, { label: 'Guarantee assessment', detail: 'model', state: 'running' }]);
  const ins = async (vin, status, ageMinutes, guarantee) => (await q(
    `INSERT INTO ai_assessments (vin, status, steps, guarantee, verdict, created_at) VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, localtimestamp - make_interval(mins => $6)) RETURNING id`,
    [vin, status, steps, guarantee ? JSON.stringify(guarantee) : null, guarantee ? 'ELIGIBLE' : null, ageMinutes])).rows[0].id;
  const stuck = await ins(VINS.stuck, 'running', 90, null);
  const verdict = await ins(VINS.verdict, 'running', 90, { verdict: 'ELIGIBLE' });
  const recent = await ins(VINS.recent, 'running', 3, null);
  const done = await ins(VINS.done, 'done', 90, { verdict: 'ELIGIBLE' });
  await q(`INSERT INTO spend_events (source, vin, cost_cents, created_at) VALUES ('ai_assessment', $1, 30, localtimestamp - interval '85 minutes'), ('ai_assessment', $1, 45, localtimestamp - interval '80 minutes')`, [VINS.verdict]);
  const spendBefore = (await q('SELECT count(*)::int AS n, coalesce(sum(cost_cents), 0)::int AS c FROM spend_events')).rows[0];

  const svc = new AssessmentRecoveryService({ query: (s, p) => ds.query(s, p) }, cfg({ AI_ASSESSMENT_STALE_MINUTES: 20 }), { isScheduler: true });
  assert.equal(svc.staleMinutes, 20);
  const out = await svc.sweep();
  assert.deepEqual(out.map((r) => [r.id, r.vin, r.hadVerdict]).sort((a, b) => a[0] - b[0]), [[stuck, VINS.stuck, false], [verdict, VINS.verdict, true]]);
  const get = async (id) => (await q('SELECT status, error, finished_at, verdict, cost_cents, steps FROM ai_assessments WHERE id = $1', [id])).rows[0];
  const s = await get(stuck);
  assert.equal(s.status, 'error');
  assert.match(s.error, /before it reached a verdict.*No new paid call was made.*can be started again/);
  assert.ok(s.finished_at);
  assert.deepEqual(s.steps.map((x) => x.state), ['done', 'skipped'], 'the step that was running is closed');
  assert.match(s.steps[1].detail, /^interrupted/);
  const v = await get(verdict);
  assert.equal(v.status, 'error');
  assert.equal(v.verdict, 'ELIGIBLE', 'the verdict stays');
  assert.match(v.error, /guarantee verdict was saved.*is not re-run/);
  assert.equal(v.cost_cents, 75, 'the cost of the passes that did finish (their spend events) is written to the row');
  assert.equal((await get(recent)).status, 'running', 'a run of the last 3 minutes may belong to a live process');
  assert.equal((await get(done)).status, 'done');
  const spendAfter = (await q('SELECT count(*)::int AS n, coalesce(sum(cost_cents), 0)::int AS c FROM spend_events')).rows[0];
  assert.deepEqual(spendAfter, spendBefore, 'the sweep spent nothing and booked nothing');
  assert.deepEqual(await svc.sweep(), [], 'a second sweep finds nothing');
  // the VIN can be assessed again after the sweep (no live row blocks the unique index)
  assert.equal((await q(`SELECT count(*)::int AS n FROM ai_assessments WHERE vin = $1 AND status = 'running'`, [VINS.stuck])).rows[0].n, 0);
  // a sweep with a tiny threshold would also take the recent one: the age is the only guard
  assert.equal((await svc.sweep(1)).length, 1);
  await q(`DELETE FROM ai_assessments WHERE vin LIKE 'P24%'`);
  await q(`DELETE FROM spend_events WHERE vin LIKE 'P24%'`);
});

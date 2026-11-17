'use strict';
// Ops: unit tests of the overview snapshot (fake database), the attention rules, the backup scan (temp directory) and the
// models probe (local HTTP servers). No Postgres.   node --test src/ops/test/unit.test.js      (needs `nest build` first)
require('reflect-metadata');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const dist = (p) => require(path.join(__dirname, '..', '..', '..', 'dist', p));
const { OpsService, DEFAULT_NIGHTLY_KINDS } = dist('ops/ops.service');
const { ModelsProbeService } = dist('ops/models-probe.service');
const { OpsController } = dist('ops/ops.controller');

const cfg = (o = {}) => ({ get: (k, d) => (o[k] !== undefined ? o[k] : d) });
const ago = (s) => new Date(Date.now() - s * 1000);
const day = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

/** A database that answers the overview's queries from canned rows, by what the statement reads. */
function fakeDb(canned = {}) {
  const log = [];
  return {
    log,
    async query(sql, params) {
      log.push(sql);
      const fail = canned.fail && canned.fail(sql);
      if (fail) throw fail;
      if (/^SELECT 1$/.test(sql.trim())) return [{ '?column?': 1 }];
      if (sql.includes('FROM ops.v_jobs')) return canned.queues ?? [];
      if (sql.includes("kind = 'estimate.worker'")) return canned.estimate ?? [{ fits_ready: 'true', reason: 'ready' }];   // one ready estimate worker unless a test says otherwise
      if (sql.includes('FROM ops.worker_heartbeat')) return canned.workers ?? [];
      if (sql.includes('FROM models.pointer')) return canned.pointers ?? [];
      if (sql.includes('DISTINCT ON (kind)')) return canned.latest ?? [];
      if (sql.includes('FROM models.run')) return canned.recent ?? [];
      if (sql.includes('FROM ops.audit_log')) return canned.audit ?? [{ rows_24h: 0, last_at: null }];
      throw new Error(`unexpected statement: ${sql.slice(0, 60)}`);
    },
  };
}
const idleProbe = (o = {}) => ({ status: async () => ({ configured: true, reachable: true, ready: true, state: 'ready', checked_at: new Date().toISOString(), ...o }) });
const mk = (db, env = {}, probe = idleProbe(), audit) => new OpsService(db, cfg({ OPS_CACHE_MS: '0', ...env }), probe, audit);

const queueRow = (o = {}) => ({ queue: 'batch', queued: 0, scheduled: 0, running: 0, failed_24h: 0, succeeded_24h: 0, oldest_pending_s: null, longest_running_s: null, ...o });
const workerRow = (o = {}) => ({ worker: 'w1', role: 'batch', host: 'h', queues: ['batch'], capabilities: [], version: null, current_job_id: null, started_at: ago(5000), last_seen_at: ago(10), age_s: 10, ...o });
const pointerRow = (o = {}) => ({ name: 'serving', snapshot_set_id: 1, status: 'serving', promoted_at: ago(3600), promoted_age_s: 3600, warehouse_date: day(1), central_date: day(1), derived_date: day(2), data_date: day(2), data_age_days: 2, ...o });

test('snapshot: queues, workers, pointers, nightly steps, audit; no worker `info` is selected', async () => {
  const db = fakeDb({
    queues: [queueRow({ queue: 'batch', queued: 3, running: 1, oldest_pending_s: 61.4, succeeded_24h: 7 }), queueRow({ queue: 'scrape', scheduled: 2 })],
    workers: [workerRow(), workerRow({ worker: 'w2', queues: ['scrape'], age_s: 1000, last_seen_at: ago(1000) }), workerRow({ worker: 'w3', age_s: 200000, last_seen_at: ago(200000), current_job_id: '12' })],
    pointers: [pointerRow(), pointerRow({ name: 'previous', snapshot_set_id: 0, promoted_at: null, promoted_age_s: null, data_age_days: null, data_date: null })],
    latest: [{ id: 5, kind: 'derive.chain', status: 'succeeded', started_at: ago(7200), finished_at: ago(3600), snapshot_set_id: 1, age_s: 7200, duration_s: 3600 }, { id: 4, kind: 'freeze.warehouse', status: 'failed', started_at: ago(200000), finished_at: ago(199000), snapshot_set_id: null, age_s: 200000, duration_s: 1000 }],
    recent: [{ id: 5, kind: 'derive.chain', label: 'n', status: 'succeeded', started_at: ago(7200), finished_at: ago(3600), snapshot_set_id: 1 }],
    audit: [{ rows_24h: 12, last_at: ago(30) }],
  });
  const ops = mk(db, {}, idleProbe(), { stats: { written: 4, failed: 0 } });
  const s = await ops.snapshot();
  assert.equal(s.database.ok, true);
  assert.deepEqual(s.queues.value.map((q) => [q.queue, q.queued, q.running, q.scheduled, q.oldest_pending_s, q.workers_alive]), [['batch', 3, 1, 0, 61, 1], ['scrape', 0, 0, 2, null, 0]]);
  assert.deepEqual(s.workers.value.map((w) => [w.worker, w.state]), [['w1', 'alive'], ['w2', 'stale'], ['w3', 'gone']]);
  assert.equal(s.workers.value[2].current_job_id, '12');
  assert.equal(s.serving.value.serving.snapshot_set_id, 1);
  assert.equal(s.serving.value.serving.data_age_days, 2);
  assert.equal(s.serving.value.previous.promoted_at, null);
  const steps = s.nightly.value.steps;
  assert.equal(steps.length, DEFAULT_NIGHTLY_KINDS.length);
  assert.equal(steps.find((x) => x.kind === 'derive.chain').state, 'succeeded');
  assert.equal(steps.find((x) => x.kind === 'derive.chain').stale, false);
  assert.equal(steps.find((x) => x.kind === 'freeze.warehouse').state, 'failed');
  assert.equal(steps.find((x) => x.kind === 'freeze.warehouse').stale, true, 'older than 36 h');
  assert.equal(steps.find((x) => x.kind === 'dealers.nightly').state, 'never_run');
  assert.equal(s.nightly.value.recent_runs[0].kind, 'derive.chain');
  assert.deepEqual(s.audit.value, { rows_24h: 12, last_at: s.audit.value.last_at, written_by_this_process: 4, failed_by_this_process: 0 });
  assert.equal(s.backup.configured, false);
  assert.ok(!db.log.some((q) => /\binfo\b/.test(q)), 'the free-form worker info column is never read');
  assert.ok(!db.log.some((q) => /lease_token/.test(q)), 'no lease token is ever read');
});

test('snapshot is cached for OPS_CACHE_MS and shared by concurrent callers', async () => {
  const db = fakeDb({});
  const ops = mk(db, { OPS_CACHE_MS: '60000' });
  const [a, b] = await Promise.all([ops.snapshot(), ops.snapshot()]);
  assert.equal(a, b);
  const n = db.log.length;
  assert.equal(await ops.snapshot(), a);
  assert.equal(db.log.length, n, 'a second read inside the window touches no table');
  const c = await ops.snapshot(true);
  assert.notEqual(c, a);
});

test('a section that fails for another reason is marked, the rest still answers; a database outage is not swallowed', async () => {
  const bad = fakeDb({ fail: (sql) => (sql.includes('FROM models.pointer') ? Object.assign(new Error('permission denied for table pointer'), { code: '42501' }) : null) });
  const s = await mk(bad).snapshot();
  assert.deepEqual([s.serving.ok, s.serving.value, s.serving.error], [false, null, 'query_failed']);
  assert.equal(s.queues.ok, true);
  assert.ok(s.attention.some((a) => a.code === 'section_unavailable'));
  assert.ok(!JSON.stringify(s).includes('permission denied'), 'the database message stays in the log');

  const down = fakeDb({ fail: (sql) => (sql.includes('FROM ops.worker_heartbeat') ? Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5434'), { code: 'ECONNREFUSED' }) : null) });
  await assert.rejects(mk(down).snapshot(), /ECONNREFUSED/);
  const dead = fakeDb({ fail: (sql) => (/^SELECT 1$/.test(sql.trim()) ? Object.assign(new Error('x'), { code: 'ECONNREFUSED' }) : null) });
  await assert.rejects(mk(dead).snapshot());
});

test('attention: a waiting job with no live worker is critical, with one it is a backlog warning', async () => {
  const q = [queueRow({ queue: 'estimate', queued: 4, oldest_pending_s: 1200 })];
  const none = await mk(fakeDb({ queues: q, workers: [] })).snapshot();
  const a = none.attention.find((x) => x.code === 'queue_without_worker');
  assert.equal(a.severity, 'critical');
  assert.match(a.message, /queue estimate/);
  const covered = await mk(fakeDb({ queues: q, workers: [workerRow({ queues: ['estimate'] })] })).snapshot();
  assert.equal(covered.attention.find((x) => x.code === 'queue_backlog').severity, 'warn');
  assert.ok(!covered.attention.some((x) => x.code === 'queue_without_worker'));
  const stale = await mk(fakeDb({ queues: q, workers: [workerRow({ queues: ['estimate'], age_s: 900 })] })).snapshot();
  assert.ok(stale.attention.some((x) => x.code === 'queue_without_worker'), 'a worker that stopped beating does not cover the queue');
  const fine = await mk(fakeDb({ queues: [queueRow({ queue: 'estimate', queued: 1, oldest_pending_s: 20 })] })).snapshot();
  assert.deepEqual(fine.attention.filter((x) => /queue/.test(x.code)), []);
  const tuned = await mk(fakeDb({ queues: q }), { OPS_PENDING_WARN_S: '5000' }).snapshot();
  assert.deepEqual(tuned.attention.filter((x) => /queue/.test(x.code)), [], 'OPS_PENDING_WARN_S is read');
});

test('attention: the estimate workers (Phase 2 review): none alive, none ready, a set they cannot serve', async () => {
  const none = await mk(fakeDb({ estimate: [] })).snapshot();
  assert.deepEqual(none.estimate.value, { alive: 0, ready: 0, not_ready: {} });
  assert.equal(none.attention.find((a) => a.code === 'estimate_worker_missing').severity, 'critical');
  const loading = await mk(fakeDb({ estimate: [{ fits_ready: 'false', reason: 'fits_missing' }] })).snapshot();
  assert.deepEqual(loading.estimate.value.not_ready, { fits_missing: 1 });
  assert.equal(loading.attention.find((a) => a.code === 'estimate_fits_not_ready').severity, 'warn', 'loading or refitting ends by itself');
  const stuck = await mk(fakeDb({ estimate: [{ fits_ready: 'false', reason: 'pointer_mismatch' }, { fits_ready: 'false', reason: 'pointer_mismatch' }] })).snapshot();
  const a = stuck.attention.find((x) => x.code === 'estimate_fits_not_ready');
  assert.equal(a.severity, 'critical', 'a set the library cannot serve does not end by waiting');
  assert.match(a.message, /pointer_mismatch x2/);
  assert.match(a.message, /will not end by waiting/);
  const partly = await mk(fakeDb({ estimate: [{ fits_ready: 'true', reason: 'ready' }, { fits_ready: 'false', reason: 'pointer_moved' }] })).snapshot();
  assert.ok(!partly.attention.some((x) => /^estimate_/.test(x.code)), 'one ready worker is enough: no alarm');
  const weird = await mk(fakeDb({ estimate: [{ fits_ready: 'false', reason: 'x; DROP TABLE' }] })).snapshot();
  assert.deepEqual(weird.estimate.value.not_ready, { unknown: 1 }, 'a reason word is never echoed unless it is a plain word');
  const optional = await mk(fakeDb({ estimate: [] }), { OPS_ESTIMATE_WORKERS_REQUIRED: 'false' }).snapshot();
  assert.ok(!optional.attention.some((x) => /^estimate_/.test(x.code)), 'a deployment without estimate workers on purpose can say so');
});

test('attention: models, snapshot age, nightly failures, audit write failures', async () => {
  const s = await mk(
    fakeDb({
      pointers: [pointerRow({ data_age_days: 9, data_date: day(9) })],
      latest: [{ id: 9, kind: 'derive.chain', status: 'failed', started_at: ago(600), finished_at: ago(300), snapshot_set_id: null, age_s: 600, duration_s: 300 }],
    }),
    {},
    idleProbe({ ready: false, reachable: false, reason: 'connection refused or failed' }),
    { stats: { written: 1, failed: 2 } },
  ).snapshot();
  const codes = s.attention.map((a) => a.code);
  assert.ok(codes.includes('models_not_ready'));
  assert.ok(codes.includes('snapshot_old'));
  assert.ok(codes.includes('nightly_step_failed'));
  assert.ok(codes.includes('audit_write_failures'));
  assert.equal(s.attention.find((a) => a.code === 'audit_write_failures').severity, 'critical');
  const unconfigured = await mk(fakeDb({}), {}, idleProbe({ configured: false, reachable: false, ready: false })).snapshot();
  assert.ok(!unconfigured.attention.some((a) => a.code === 'models_not_ready'), 'a deployment without MODELS_URL is not "down"');
  const noPointer = await mk(fakeDb({ pointers: [] })).snapshot();
  assert.ok(noPointer.attention.some((a) => a.code === 'no_serving_snapshot'));
  const tuned = await mk(fakeDb({ pointers: [pointerRow({ data_age_days: 9 })] }), { OPS_SNAPSHOT_MAX_AGE_DAYS: '30' }).snapshot();
  assert.ok(!tuned.attention.some((a) => a.code === 'snapshot_old'));
});

test('OPS_NIGHTLY_KINDS replaces the list of steps', async () => {
  const s = await mk(fakeDb({}), { OPS_NIGHTLY_KINDS: 'a.one, b.two' }).snapshot();
  assert.deepEqual(s.nightly.value.steps.map((x) => x.kind), ['a.one', 'b.two']);
  assert.ok(s.nightly.value.steps.every((x) => x.state === 'never_run'));
});

// ---- backup ------------------------------------------------------------------------------------------------------------------------
test('backup: the newest .dump under BACKUP_DIR or BACKUP_DIR/daily, by mtime, name only', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p23-bk-'));
  try {
    fs.mkdirSync(path.join(dir, 'daily'));
    const f = (rel, ageS, size = 5) => {
      const p = path.join(dir, rel);
      fs.writeFileSync(p, 'x'.repeat(size));
      const t = new Date(Date.now() - ageS * 1000);
      fs.utimesSync(p, t, t);
    };
    f('daily/vin_central-old.dump', 90000);
    f('daily/vin_central-new.dump', 7200, 11);
    f('daily/vin_central-new.sha256', 10);
    f('top.dump', 50000);
    const ops = mk(fakeDb({}), { BACKUP_DIR: dir });
    const s = await ops.snapshot();
    assert.equal(s.backup.configured, true);
    assert.equal(s.backup.file, 'vin_central-new.dump');
    assert.equal(s.backup.bytes, 11);
    assert.ok(Math.abs(s.backup.age_s - 7200) < 10, `age ${s.backup.age_s}`);
    assert.ok(!JSON.stringify(s.backup).includes(dir), 'no path is returned');
    assert.ok(!s.attention.some((a) => /backup/.test(a.code)));
    const old = await mk(fakeDb({}), { BACKUP_DIR: dir, OPS_BACKUP_MAX_AGE_H: '1' }).snapshot();
    assert.equal(old.attention.find((a) => a.code === 'backup_old').severity, 'critical');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('backup: unset, empty and unreadable directories say so', async () => {
  const unset = await mk(fakeDb({})).snapshot();
  assert.equal(unset.backup.configured, false);
  assert.ok(!unset.attention.some((a) => /backup/.test(a.code)), 'not configured is information, not an alarm');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p23-bk-'));
  try {
    const empty = await mk(fakeDb({}), { BACKUP_DIR: dir }).snapshot();
    assert.equal(empty.backup.configured, true);
    assert.match(empty.backup.reason, /no \.dump/);
    assert.equal(empty.attention.find((a) => a.code === 'backup_missing').severity, 'critical');
    const gone = await mk(fakeDb({}), { BACKUP_DIR: path.join(dir, 'nope') }).snapshot();
    assert.match(gone.backup.reason, /cannot be read/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- the models probe ----------------------------------------------------------------------------------------------------------------
function server(handler) {
  return new Promise((resolve) => {
    const hits = { n: 0 };
    const s = http.createServer((req, res) => {
      hits.n++;
      handler(req, res);
    });
    s.listen(0, '127.0.0.1', () => resolve({ s, hits, url: `http://127.0.0.1:${s.address().port}` }));
  });
}
const probeFor = (url, o = {}) => new ModelsProbeService(cfg({ MODELS_URL: url, MODELS_PROBE_TTL_MS: '0', ...o }));

test('models probe: ready, not ready, odd bodies, no answer, refused, unset', async () => {
  const seen = {};
  const ready = await server((req, res) => {
    Object.assign(seen, { url: req.url, authorization: req.headers.authorization, cookie: req.headers.cookie });
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ status: 'ready', state: 'swapping', reason: null, store_generation: 3, last_assertion_skew_s: 0.012, extra: 'ignored' }));
  });
  const a = await probeFor(ready.url + '/').status();
  assert.deepEqual([a.configured, a.reachable, a.ready, a.state, a.store_generation, a.assertion_skew_s], [true, true, true, 'swapping', 3, 0.012]);
  assert.ok(!('extra' in a));
  assert.equal(seen.url, '/readyz');
  assert.equal(seen.authorization, undefined, 'no credential is sent');
  assert.equal(seen.cookie, undefined);
  ready.s.close();

  const loading = await server((req, res) => {
    res.statusCode = 503;
    res.end(JSON.stringify({ status: 'not_ready', state: 'loading', reason: 'store_loading', store_generation: 0, last_assertion_skew_s: null }));
  });
  const b = await probeFor(loading.url).status();
  assert.deepEqual([b.reachable, b.ready, b.state, b.reason], [true, false, 'loading', 'store_loading']);
  loading.s.close();

  const html = await server((req, res) => {
    res.statusCode = 502;
    res.end('<html>bad gateway</html>');
  });
  const c = await probeFor(html.url).status();
  assert.deepEqual([c.reachable, c.ready, c.reason], [true, false, 'readyz answered 502']);
  html.s.close();

  const slow = await server(() => { /* never answers */ });
  const t0 = Date.now();
  const d = await probeFor(slow.url, { MODELS_PROBE_TIMEOUT_MS: '300' }).status();
  assert.deepEqual([d.reachable, d.ready, d.reason], [false, false, 'no answer in time']);
  assert.ok(Date.now() - t0 < 2000);
  slow.s.closeAllConnections?.();
  slow.s.close();

  const closed = await server(() => {});
  const port = closed.s.address().port;
  closed.s.closeAllConnections?.();
  await new Promise((r) => closed.s.close(r));
  const e = await probeFor(`http://127.0.0.1:${port}`).status();
  assert.deepEqual([e.configured, e.reachable, e.ready, e.reason], [true, false, false, 'connection refused or failed']);

  const unset = await probeFor('').status();
  assert.deepEqual([unset.configured, unset.ready, unset.reason], [false, false, 'MODELS_URL is not set']);
  assert.equal((await probeFor('not a url').status()).configured, false);
});

test('models probe: concurrent callers share one request and the answer is cached for the TTL', async () => {
  const s = await server((req, res) => res.end(JSON.stringify({ status: 'ready', state: 'ready' })));
  const p = probeFor(s.url, { MODELS_PROBE_TTL_MS: '400' });
  const all = await Promise.all(Array.from({ length: 8 }, () => p.status()));
  assert.equal(s.hits.n, 1);
  assert.ok(all.every((x) => x.ready));
  await p.status();
  assert.equal(s.hits.n, 1, 'inside the TTL');
  await new Promise((r) => setTimeout(r, 450));
  await p.status();
  assert.equal(s.hits.n, 2, 'after the TTL');
  s.s.close();
});

test('the overview route is admin and above', () => {
  const roles = Reflect.getMetadata('roles', OpsController.prototype.overview);
  assert.deepEqual(roles, ['admin', 'superadmin']);
  assert.equal(Reflect.getMetadata('isPublic', OpsController.prototype.overview), undefined);
  assert.equal(Reflect.getMetadata('path', OpsController), 'ops');
  assert.equal(Reflect.getMetadata('path', OpsController.prototype.overview), 'overview');
});

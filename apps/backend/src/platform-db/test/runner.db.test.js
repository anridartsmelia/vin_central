'use strict';
/* The migration runner against a SCRATCH database on the stage cluster (P11_SCRATCH_DB, default p11_scratch), connected as
   vin_core. The CI script (tools/ci/P1.1.sh) creates it as a clone of vin_central_stage with the ops and models schemas dropped and
   re-bootstrapped (schemas.sql), so the very first apply here is a from-zero run, with the legacy TypeORM baseline present.
   Never run it against vin_central_stage: it creates and drops probe objects. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { connectAs, sleep } = require('./helpers');

const DB = process.env.P11_SCRATCH_DB || 'p11_scratch';
const DIST = path.join(__dirname, '..', '..', '..', 'dist', 'platform-db');
const M = require(path.join(DIST, 'migrator.js'));
const SQL_DIR = path.join(DIST, 'sql');
const log = () => undefined;

let c; // vin_core on the scratch database
const tmpDirs = [];

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (e.isDirectory()) copyDir(path.join(src, e.name), path.join(dst, e.name));
    else fs.copyFileSync(path.join(src, e.name), path.join(dst, e.name));
  }
}
function variant(mutate) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'p11-run-'));
  tmpDirs.push(d);
  copyDir(SQL_DIR, d);
  mutate(d);
  return d;
}
async function scalar(text, values) {
  return (await c.query(text, values)).rows[0];
}

test.before(async () => {
  assert.notEqual(DB, 'vin_central_stage', 'refusing to run the runner tests on the real stage database');
  c = await connectAs('vin_core', DB);
  const r = await scalar(`SELECT current_database() AS db, to_regclass('ops.schema_migrations') IS NOT NULL AS ledger, to_regclass('ops.job') IS NOT NULL AS job`);
  assert.equal(r.db, DB);
  assert.equal(r.ledger, false, 'the scratch database must start without a ledger (the CI script drops ops and models first)');
  assert.equal(r.job, false);
});
test.after(async () => {
  if (c) await c.end();
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

test('1. from zero: applies every file, adopts the TypeORM baseline and its gap', async () => {
  const files = M.discoverMigrations(SQL_DIR);
  const rep = await M.applyMigrations(c, { dir: SQL_DIR, log });
  assert.equal(rep.applied.length, files.length);
  assert.equal(rep.baseline.total, 8, 'the eight TypeORM migrations');
  assert.equal(rep.baseline.adopted, 8);
  assert.deepEqual(rep.baseline.gapIds, [5, 6, 7, 8], 'the 5-8 gap is recognised');
  const sql = await scalar(`SELECT count(*)::int AS n FROM ops.schema_migrations WHERE kind = 'sql'`);
  assert.equal(sql.n, files.length);
  const base = await scalar(`SELECT count(*)::int AS n FROM ops.schema_migrations WHERE "schema" = 'typeorm' AND kind = 'baseline' AND id <> '_baseline'`);
  assert.equal(base.n, 8);
  const marker = await scalar(`SELECT note FROM ops.schema_migrations WHERE "schema" = 'typeorm' AND id = '_baseline'`);
  assert.match(marker.note, /5-8/);
  const contract = await c.query(`SELECT name, version FROM ops.contract ORDER BY name`);
  // The contract 'public' comes with the files of sql/public: only the ops and models domains are asserted exactly here
  assert.deepEqual(contract.rows.filter((r) => ['ops', 'models'].includes(r.name)).map((r) => `${r.name}=${r.version}`), ['models=2', 'ops=2']);
  const owner = await scalar(`SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname IN ('ops','models') AND c.relkind IN ('r','v') AND pg_get_userbyid(c.relowner) <> 'vin_core'`);
  assert.equal(owner.n, 0, 'every table and view of ops and models is owned by vin_core');
  console.log(`runner: from zero applied ${rep.applied.length} files; baseline ${rep.baseline.total} rows, gap ${rep.baseline.gapIds.join(',')}`);
});

test('2. second run changes nothing (idempotent)', async () => {
  const files = M.discoverMigrations(SQL_DIR);
  const before = await scalar(`SELECT count(*)::int AS n, max(applied_at) AS last FROM ops.schema_migrations`);
  const rep = await M.applyMigrations(c, { dir: SQL_DIR, log });
  assert.equal(rep.applied.length, 0);
  assert.equal(rep.alreadyApplied, files.length);
  assert.equal(rep.baseline.adopted, 0);
  const after = await scalar(`SELECT count(*)::int AS n, max(applied_at) AS last FROM ops.schema_migrations`);
  assert.equal(after.n, before.n);
  assert.equal(String(after.last), String(before.last));
  const st = await M.migrationStatus(c, SQL_DIR);
  assert.ok(st.every((s) => s.state === 'applied'), JSON.stringify(st.filter((s) => s.state !== 'applied')));
  console.log(`runner: second run applied 0 (already applied ${rep.alreadyApplied}), ledger rows unchanged (${after.n})`);
});

test('3. re-applying the SQL itself is harmless (every file is idempotent on its own)', async () => {
  // Run each file's SQL a second time straight against the database, bypassing the ledger. They use IF NOT EXISTS / OR REPLACE.
  const files = M.discoverMigrations(SQL_DIR);
  const tables = async () => (await scalar(`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema IN ('ops','models')`)).n;
  const t0 = await tables();
  const { splitSql } = require(path.join(DIST, 'sql-split.js'));
  for (const f of files) {
    if (f.noTransaction) {
      // a "-- no-transaction" file (CREATE INDEX CONCURRENTLY) cannot run in a transaction block: one statement at a time, as the runner does
      try {
        for (const stmt of splitSql(f.sql)) await c.query(stmt);
      } catch (e) {
        assert.fail(`${f.schema}/${f.id} is not idempotent: ${e.message}`);
      }
      continue;
    }
    await c.query('BEGIN');
    try {
      await c.query(f.sql);
      await c.query('COMMIT');
    } catch (e) {
      await c.query('ROLLBACK');
      assert.fail(`${f.schema}/${f.id} is not idempotent: ${e.message}`);
    }
  }
  assert.equal(await tables(), t0);
  console.log(`runner: all ${files.length} files re-executed directly without error, table count unchanged (${t0})`);
});

test('4. a changed applied file is refused (drift) before anything else runs', async () => {
  const dir = variant((d) => {
    fs.appendFileSync(path.join(d, 'ops', '0001_contract.sql'), '\n-- tampered after it was applied\n');
    fs.writeFileSync(path.join(d, 'ops', '0094_p11_probe.sql'), 'CREATE TABLE ops.p11_probe_drift (id int);');
  });
  await assert.rejects(M.applyMigrations(c, { dir, log }), (e) => e instanceof M.DriftError && /ops\/0001_contract/.test(e.message));
  assert.equal((await scalar(`SELECT to_regclass('ops.p11_probe_drift') IS NOT NULL AS x`)).x, false, 'nothing may run after a drift');
  assert.equal((await scalar(`SELECT count(*)::int AS n FROM ops.schema_migrations WHERE id = '0094_p11_probe'`)).n, 0);
  const st = await M.migrationStatus(c, dir);
  assert.equal(st.find((s) => s.id === '0001_contract').state, 'drift');
});

test('5. a failing file rolls back completely and leaves no ledger row', async () => {
  const dir = variant((d) => {
    fs.writeFileSync(path.join(d, 'ops', '0098_p11_bad.sql'), 'CREATE TABLE ops.p11_bad (id int);\nSELECT 1/0;');
  });
  await assert.rejects(M.applyMigrations(c, { dir, log }), /0098_p11_bad failed and was rolled back.*division by zero/s);
  assert.equal((await scalar(`SELECT to_regclass('ops.p11_bad') IS NOT NULL AS x`)).x, false, 'the table of the failed file must not exist');
  assert.equal((await scalar(`SELECT count(*)::int AS n FROM ops.schema_migrations WHERE id = '0098_p11_bad'`)).n, 0);
  const again = await M.applyMigrations(c, { dir: SQL_DIR, log });
  assert.equal(again.applied.length, 0, 'the database is still current after the failure');
});

test('6. the additive lint refuses a destructive pending file, and applies nothing', async () => {
  const dir = variant((d) => {
    fs.mkdirSync(path.join(d, 'public'), { recursive: true });
    fs.writeFileSync(path.join(d, 'ops', '0093_p11_fine.sql'), 'CREATE TABLE IF NOT EXISTS ops.p11_fine (id int);');
    fs.writeFileSync(path.join(d, 'public', '0098_p11_destructive.sql'), 'ALTER TABLE vehicles DROP COLUMN vin;');
  });
  await assert.rejects(M.applyMigrations(c, { dir, log }), (e) => e instanceof M.LintError && /public\/0098_p11_destructive/.test(e.message));
  assert.equal((await scalar(`SELECT to_regclass('ops.p11_fine') IS NOT NULL AS x`)).x, false, 'the lint runs before any pending file is applied');
  const col = await scalar(`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'vehicles' AND column_name = 'vin'`);
  assert.equal(col.n, 1, 'vehicles.vin still exists');
});

test('7. "-- no-transaction": CREATE INDEX CONCURRENTLY works in that mode and fails without it', async () => {
  const withoutMarker = variant((d) => {
    fs.writeFileSync(path.join(d, 'ops', '0096_p11_idx_tx.sql'), 'CREATE INDEX CONCURRENTLY IF NOT EXISTS p11_idx_tx ON ops.job (kind, queue);');
  });
  await assert.rejects(M.applyMigrations(c, { dir: withoutMarker, log }), /rolled back.*CONCURRENTLY cannot run inside a transaction block/s);
  assert.equal((await scalar(`SELECT count(*)::int AS n FROM ops.schema_migrations WHERE id = '0096_p11_idx_tx'`)).n, 0);

  const withMarker = variant((d) => {
    fs.writeFileSync(
      path.join(d, 'ops', '0097_p11_idx.sql'),
      '-- no-transaction\n-- two indexes, one statement each\nCREATE INDEX CONCURRENTLY IF NOT EXISTS p11_idx_a ON ops.job (kind, queue);\nCREATE INDEX CONCURRENTLY IF NOT EXISTS p11_idx_b ON ops.job (priority);\n',
    );
  });
  const rep = await M.applyMigrations(c, { dir: withMarker, log });
  assert.deepEqual(rep.applied, ['ops/0097_p11_idx']);
  const row = await scalar(`SELECT no_transaction FROM ops.schema_migrations WHERE id = '0097_p11_idx'`);
  assert.equal(row.no_transaction, true);
  const idx = await c.query(`SELECT c.relname, i.indisvalid FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE c.relname IN ('p11_idx_a','p11_idx_b') ORDER BY 1`);
  assert.deepEqual(idx.rows.map((r) => `${r.relname}:${r.indisvalid}`), ['p11_idx_a:true', 'p11_idx_b:true']);
  assert.deepEqual(rep.invalidIndexes, []);
});

test('8. the advisory lock excludes a second runner, and is released afterwards', async () => {
  const other = await connectAs('vin_core', DB);
  try {
    await other.query(`SELECT pg_advisory_lock(${M.LOCK_KEY_SQL})`);
    const t0 = Date.now();
    await assert.rejects(M.applyMigrations(c, { dir: SQL_DIR, log, lockTimeoutMs: 1200 }), M.LockTimeoutError);
    assert.ok(Date.now() - t0 >= 1100, 'it waited for the lock before giving up');
    await other.query(`SELECT pg_advisory_unlock(${M.LOCK_KEY_SQL})`);
    // (the ledger also holds the probe file of test 7, which this directory lacks: that only produces a warning)
    const rep = await M.applyMigrations(c, { dir: SQL_DIR, log, lockTimeoutMs: 5000 });
    assert.equal(rep.applied.length, 0);
    const held = await scalar(`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid()`);
    assert.equal(held.n, 0, 'the runner released its lock');
  } finally {
    await other.end();
  }
});

test('9. two runners started together: exactly one applies a new file', async () => {
  const dir = variant((d) => {
    fs.writeFileSync(path.join(d, 'ops', '0095_p11_slow.sql'), 'SELECT pg_sleep(1.5);\nCREATE TABLE IF NOT EXISTS ops.p11_slow (id int);');
  });
  const a = await connectAs('vin_core', DB);
  const b = await connectAs('vin_core', DB);
  try {
    const [ra, rb] = await Promise.all([M.applyMigrations(a, { dir, log, lockTimeoutMs: 30000 }), M.applyMigrations(b, { dir, log, lockTimeoutMs: 30000 })]);
    const total = ra.applied.filter((x) => x.endsWith('0095_p11_slow')).length + rb.applied.filter((x) => x.endsWith('0095_p11_slow')).length;
    assert.equal(total, 1, `applied by A: ${ra.applied}, by B: ${rb.applied}`);
    assert.equal((await scalar(`SELECT count(*)::int AS n FROM ops.schema_migrations WHERE id = '0095_p11_slow'`)).n, 1);
    console.log(`runner: two concurrent runners, the file was applied once (A applied ${ra.applied.length}, B applied ${rb.applied.length}); the loser waited ${Math.max(ra.lockWaitedMs, rb.lockWaitedMs)} ms`);
  } finally {
    await a.end();
    await b.end();
  }
});

test('10. a TypeORM migration added later is adopted by the baseline, never run', async () => {
  const ts = '1799999999999';
  await c.query(`INSERT INTO public.migrations ("timestamp", name) VALUES ($1, 'P11Probe1799999999999')`, [ts]);
  try {
    const rep = await M.applyMigrations(c, { dir: SQL_DIR, log });
    assert.equal(rep.baseline.adopted, 1);
    assert.equal(rep.baseline.total, 9);
    const row = await scalar(`SELECT kind FROM ops.schema_migrations WHERE "schema" = 'typeorm' AND id = 'P11Probe1799999999999'`);
    assert.equal(row.kind, 'baseline');
  } finally {
    await c.query(`DELETE FROM public.migrations WHERE name = 'P11Probe1799999999999'`);
    await c.query(`DELETE FROM ops.schema_migrations WHERE "schema" = 'typeorm' AND id = 'P11Probe1799999999999'`);
  }
});

test('11. the preflight explains a missing bootstrap', async () => {
  // vin_models is a real role but not the runner role: the runner must refuse to run as it
  const m = await connectAs('vin_models', DB);
  try {
    await assert.rejects(M.applyMigrations(m, { dir: SQL_DIR, log }), (e) => e instanceof M.PreflightError && /must connect as vin_core/.test(e.message));
  } finally {
    await m.end();
  }
});

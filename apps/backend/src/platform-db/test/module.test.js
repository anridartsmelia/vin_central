'use strict';
/* The Nest wiring (PlatformDbModule) booted as an application CONTEXT (no HTTP server, no port) against the stage database.
   Proves: the async provider runs the migrations before dependants are created; a current database applies nothing; the contract
   is asserted at bootstrap; a role that cannot migrate and an old contract make the process abort at boot (child processes, because
   Nest aborts the process on a failed bootstrap); CONTRACT_ENFORCE=false only logs.
   The cases that LOWER a contract version run on the scratch database (P11_SCRATCH_DB), never on the shared stage database. */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawnSync } = require('child_process');
const { connectAs } = require('./helpers');
const { boot } = require('./nest-boot');

const DB = process.env.P11_DB || 'vin_central_stage';
const SCRATCH = process.env.P11_SCRATCH_DB || '';
const DIST = path.join(__dirname, '..', '..', '..', 'dist');
const { MigrationsService, ContractService, ContractError, PLATFORM_DB_READY } = require(path.join(DIST, 'platform-db', 'index.js'));

/** Boots the module in a child process the way main.ts does. Returns { code, out } (code 0 = booted). */
function childBoot(role, database, env) {
  const r = spawnSync('sh', ['-c', 'ulimit -c 0; exec "$0" "$@"', process.execPath, path.join(__dirname, 'module-child.js')], {
    env: { ...process.env, P11_CHILD_ROLE: role, P11_CHILD_DB: database, P11_CHILD_ENV: JSON.stringify(env || {}) },
    encoding: 'utf8',
    timeout: 60000,
  });
  return { code: r.status, signal: r.signal, out: `${r.stdout || ''}${r.stderr || ''}` };
}

test('boot as vin_core with DB_MIGRATE=true: nothing to apply, contract asserted, readiness token resolves', async () => {
  const app = await boot('vin_core', DB, { DB_MIGRATE: 'true' });
  try {
    const mig = app.get(MigrationsService);
    assert.ok(mig.report, 'the runner ran');
    assert.equal(mig.report.applied.length, 0);
    assert.ok(mig.report.alreadyApplied >= 11);
    assert.equal(app.get(PLATFORM_DB_READY), true);
    const contract = app.get(ContractService);
    assert.deepEqual({ ops: contract.versions.ops, models: contract.versions.models }, { ops: 2, models: 2 });
    await contract.assert({ ops: 1 });
    await assert.rejects(contract.assert({ ops: 99 }), ContractError);
    await assert.rejects(contract.assert({ nosuchdomain: 1 }), /need 1, database has none/);
    console.log(`module: booted as an application context; applied ${mig.report.applied.length}, already applied ${mig.report.alreadyApplied}, contract ${JSON.stringify(contract.versions)}`);
  } finally {
    await app.close();
  }
});

test('boot without DB_MIGRATE: the runner stays idle, the contract is still asserted', async () => {
  const app = await boot('vin_core', DB, { DB_MIGRATE: undefined });
  try {
    assert.equal(app.get(MigrationsService).report, null);
    assert.equal(app.get(ContractService).versions.ops, 2);
  } finally {
    await app.close();
  }
});

test('a worker role without DB_MIGRATE boots and reads the contract; with DB_MIGRATE=true the process aborts', async () => {
  const app = await boot('vin_models', DB, { DB_MIGRATE: undefined });
  try {
    assert.equal(app.get(ContractService).versions.models, 2);
  } finally {
    await app.close();
  }
  const r = childBoot('vin_models', DB, { DB_MIGRATE: 'true' });
  assert.notEqual(r.code, 0, `the boot must fail (got ${r.code} ${r.signal})`);
  assert.match(r.out, /must connect as vin_core/);
  assert.doesNotMatch(r.out, /BOOT_OK/);
  console.log(`module: vin_models with DB_MIGRATE=true did not boot (exit ${r.code}${r.signal ? `, ${r.signal}` : ''}): the message names the vin_core requirement`);
});

test('an old contract refuses the boot; CONTRACT_ENFORCE=false only logs (scratch database)', async (t) => {
  if (!SCRATCH) return t.skip('P11_SCRATCH_DB not set: these cases lower a contract version and never run on the shared stage database');
  const c = await connectAs('vin_core', SCRATCH);
  try {
    await c.query(`UPDATE ops.contract SET version = 0 WHERE name = 'models'`);
    const refused = childBoot('vin_core', SCRATCH, { DB_MIGRATE: undefined });
    assert.notEqual(refused.code, 0);
    assert.match(refused.out, /database contract too old: models: need 2, database has 0/);
    const lenient = childBoot('vin_core', SCRATCH, { CONTRACT_ENFORCE: 'false' });
    assert.equal(lenient.code, 0, lenient.out);
    assert.match(lenient.out, /BOOT_OK/);
    // a database that was never migrated for the platform gives the actionable message
    await c.query(`ALTER TABLE ops.contract RENAME TO contract_hidden`);
    const missing = childBoot('vin_core', SCRATCH, {});
    assert.notEqual(missing.code, 0);
    assert.match(missing.out, /cannot read ops\.contract[\s\S]*run deploy\/db\/bootstrap/);
    await c.query(`ALTER TABLE ops.contract_hidden RENAME TO contract`);
    await c.query(`UPDATE ops.contract SET version = 2 WHERE name = 'models'`);
    const fine = childBoot('vin_core', SCRATCH, {});
    assert.equal(fine.code, 0, fine.out);
    console.log('module: old contract refused (exit non-zero), CONTRACT_ENFORCE=false boots, a missing ops.contract explains the bootstrap');
  } finally {
    await c.query(`ALTER TABLE IF EXISTS ops.contract_hidden RENAME TO contract`).catch(() => undefined);
    await c.query(`UPDATE ops.contract SET version = 2 WHERE name = 'models'`).catch(() => undefined);
    await c.end();
  }
});

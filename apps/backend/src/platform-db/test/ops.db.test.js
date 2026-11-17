'use strict';
/* Schema acceptance tests against the STAGE database (vin_central_stage on 127.0.0.1:5434), as the real platform roles over scram:
     A  role isolation (vin_models cannot read users, spend_events, ai_assessments, nor any other legacy table; no DDL; no direct ops
        access; vin_batch and vin_backup are limited as designed)
     B  the job functions (dedupe, priority, capabilities, leases, attempts, retries, cancel, NOTIFY, authorisation)
     C  ops.claim under contention: 20 parallel claimers, no double claim; contended expiry
     D  registry, pointer NOTIFY, caches, audit log
   Every probe row is removed at the end (kind 'p11.*', queue 'p11-test', worker 'p11-*'). Needs the stage cluster and ~/platform/env/stage-pg.env. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { connectAs, sqlstate, sleep } = require('./helpers');

const DB = process.env.P11_DB || 'vin_central_stage';
const Q = 'p11-test';
const ZERO = '0'.repeat(64);
const PERM = '42501';

let core, models, batch, backup;

async function rows(client, text, values) {
  return (await client.query(text, values)).rows;
}
async function one(client, text, values) {
  return (await client.query(text, values)).rows[0];
}
async function enqueue(client, { kind = 'p11.test', queue = Q, payload = {}, dedupe = null, caps = [], priority = 0, maxAttempts = 3, runAfter = null } = {}) {
  const r = await one(client, 'SELECT * FROM ops.enqueue($1, $2, $3::jsonb, $4, $5::text[], $6, $7, $8::timestamptz, $9, $10)', [
    kind, queue, JSON.stringify(payload), dedupe, caps, priority, maxAttempts, runAfter, 'p11-test', 'rid-p11',
  ]);
  return { id: Number(r.job_id), created: r.created, status: r.status };
}
async function claim(client, worker, { queues = [Q], caps = [], lease = 60 } = {}) {
  const r = await rows(client, 'SELECT * FROM ops.claim($1, $2::text[], $3::text[], $4)', [worker, queues, caps, lease]);
  return r[0] ? { ...r[0], id: Number(r[0].id) } : null;
}
async function cleanup() {
  await core.query(`DELETE FROM ops.job WHERE kind LIKE 'p11.%' OR queue = '${Q}'`);
  await core.query(`DELETE FROM ops.worker_heartbeat WHERE worker LIKE 'p11-%'`);
  await core.query(`DELETE FROM ops.queue_grant WHERE queue = '${Q}'`);
  // ops.audit_log is append-only (ops/0009): the probe rows 'p11.%' stay until the CI script removes them as the superuser
  await core.query(`DELETE FROM models.estimate_cache WHERE cache_key LIKE 'abcdef0123456789%'`);
  await core.query(`DELETE FROM models.pointer WHERE note = 'p11 probe'`);
  await core.query(`DELETE FROM models.run WHERE kind LIKE 'p11.%'`);
  await core.query(`DELETE FROM models.snapshot_set WHERE note = 'p11 probe'`);
  await core.query(`DELETE FROM models.snapshot WHERE kind = 'p11test'`);
}

test.before(async () => {
  core = await connectAs('vin_core', DB);
  models = await connectAs('vin_models', DB);
  batch = await connectAs('vin_batch', DB);
  backup = await connectAs('vin_backup', DB);
  assert.equal((await one(core, 'SELECT current_database() AS d')).d, DB);
  await cleanup();
  // the test queue: vin_batch may enqueue and claim and advertise the test capabilities, vin_models may only enqueue (and advertise none)
  await core.query(`INSERT INTO ops.queue_grant (role_name, queue, can_enqueue, can_claim, capabilities) VALUES
                      ('vin_batch', $1, true, true, ARRAY['x', 'gpu', 'office-vpn', 'scrape.copart', 'scrape.iaai']), ('vin_models', $1, true, false, '{}')`, [Q]);
});
test.after(async () => {
  try {
    if (core) await cleanup();
  } finally {
    for (const c of [core, models, batch, backup]) if (c) await c.end();
  }
});

// ---------------------------------------------------------------- A: isolation
test('A1 the four roles carry no dangerous attribute; membership is as designed', async () => {
  const r = await rows(core, `SELECT rolname, rolsuper, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname IN ('vin_core','vin_models','vin_batch','vin_backup') ORDER BY 1`);
  assert.equal(r.length, 4);
  for (const x of r) {
    assert.equal(x.rolsuper || x.rolcreaterole || x.rolcreatedb || x.rolreplication || x.rolbypassrls, false, x.rolname);
    assert.equal(x.rolcanlogin, true);
  }
  const m = await one(core, `SELECT pg_has_role('vin_backup','pg_read_all_data','MEMBER') AS backup_reads, pg_has_role('vin_core','vin','MEMBER') AS core_is_vin,
                                    pg_has_role('vin_models','vin','MEMBER') AS models_is_vin, pg_has_role('vin_batch','vin','MEMBER') AS batch_is_vin,
                                    pg_has_role('vin_models','vin_core','MEMBER') AS models_is_core, pg_has_role('vin_batch','vin_core','MEMBER') AS batch_is_core`);
  assert.deepEqual({ ...m }, { backup_reads: true, core_is_vin: true, models_is_vin: false, batch_is_vin: false, models_is_core: false, batch_is_core: false });
});

test('A2 vin_models cannot read ANY legacy table (users, spend_events, ai_assessments and the rest) and no ops table', async () => {
  const tables = (await rows(core, `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`)).map((r) => r.table_name);
  assert.ok(tables.length >= 29, `found ${tables.length} legacy tables`);
  for (const must of ['users', 'spend_events', 'ai_assessments']) assert.ok(tables.includes(must), must);
  const readable = [];
  for (const t of tables) {
    const code = await sqlstate(models.query(`SELECT 1 FROM public."${t}" LIMIT 1`));
    if (code !== PERM) readable.push(`${t}:${code}`);
  }
  assert.deepEqual(readable, [], 'vin_models must get permission denied (42501) on every legacy table');
  for (const must of ['users', 'spend_events', 'ai_assessments']) {
    assert.equal(await sqlstate(models.query(`SELECT * FROM public.${must}`)), PERM);
  }
  for (const t of ['job', 'job_event', 'worker_heartbeat', 'queue_grant', 'audit_log', 'service_client', 'schema_migrations', 'v_jobs', 'v_jobs_api']) {
    assert.equal(await sqlstate(models.query(`SELECT 1 FROM ops.${t} LIMIT 1`)), PERM, `ops.${t}`);
  }
  assert.equal(await sqlstate(models.query(`UPDATE ops.job SET priority = 99`)), PERM);
  assert.equal(await sqlstate(models.query(`DELETE FROM ops.job`)), PERM);
  assert.equal(await sqlstate(models.query(`INSERT INTO ops.job (kind, queue) VALUES ('p11.x', 'estimate')`)), PERM);
  console.log(`isolation: vin_models denied on ${tables.length} legacy tables (users, spend_events, ai_assessments included) and on 8 ops objects`);
});

test('A3 vin_models can read the registry and the contract, cannot write the registry, cannot do DDL, cannot become vin_core', async () => {
  assert.equal(await sqlstate(models.query('SELECT count(*) FROM models.snapshot')), null);
  assert.equal(await sqlstate(models.query('SELECT count(*) FROM models.pointer')), null);
  assert.equal(await sqlstate(models.query('SELECT name, version FROM ops.contract')), null);
  assert.equal(await sqlstate(models.query(`INSERT INTO models.snapshot (kind, label, rel_path, sha256) VALUES ('p11test', 'x', 'x', '${ZERO}')`)), PERM);
  assert.equal(await sqlstate(models.query('DELETE FROM models.pointer')), PERM);
  assert.equal(await sqlstate(models.query('UPDATE models.snapshot_set SET status = \'serving\'')), PERM);
  for (const ddl of ['CREATE TABLE public.p11_x (a int)', 'CREATE TABLE ops.p11_x (a int)', 'CREATE TABLE models.p11_x (a int)', 'CREATE SCHEMA p11_x', 'CREATE VIEW public.p11_v AS SELECT 1']) {
    assert.equal(await sqlstate(models.query(ddl)), PERM, ddl);
  }
  assert.equal(await sqlstate(models.query('SET ROLE vin_core')), PERM);
  assert.equal(await sqlstate(models.query('SET ROLE vin')), PERM);
});

test('A4 vin_batch: lots and dealers tables yes; users, spend_events, ai_assessments, ops tables no; no DDL', async () => {
  for (const t of ['copart_lots', 'iaai_lots', 'myauto_listings', 'dealer_profiles', 'dealer_recommendations']) {
    assert.equal(await sqlstate(batch.query(`SELECT 1 FROM public.${t} LIMIT 1`)), null, t);
  }
  const w = await one(core, `SELECT bool_and(has_table_privilege('vin_batch', 'public.' || t, 'INSERT') AND has_table_privilege('vin_batch', 'public.' || t, 'UPDATE') AND has_table_privilege('vin_batch', 'public.' || t, 'DELETE')) AS ok
                               FROM unnest(ARRAY['dealer_briefs','dealer_lot_recommendations','dealer_profiles','dealer_recommendations','dealer_segments','recsys_eval','unit_ratings']) t`);
  assert.equal(w.ok, true, 'vin_batch writes the seven dealers tables');
  assert.equal(has(await one(core, `SELECT has_table_privilege('vin_batch', 'public.copart_lots', 'INSERT') AS x`)), false, 'lots are read-only for vin_batch');
  for (const t of ['users', 'spend_events', 'ai_assessments', 'carfax_reports', 'app_settings', 'scrape_jobs', 'vehicles']) {
    assert.equal(await sqlstate(batch.query(`SELECT 1 FROM public.${t} LIMIT 1`)), PERM, t);
  }
  for (const t of ['job', 'audit_log', 'service_client', 'v_jobs']) assert.equal(await sqlstate(batch.query(`SELECT 1 FROM ops.${t} LIMIT 1`)), PERM, `ops.${t}`);
  assert.equal(await sqlstate(batch.query('CREATE TABLE models.p11_x (a int)')), PERM);
  assert.equal(await sqlstate(batch.query('SET ROLE vin_core')), PERM);
});
function has(r) {
  return r.x;
}

test('A5 vin_backup reads everything and writes nothing', async () => {
  for (const t of ['public.users', 'public.spend_events', 'public.ai_assessments', 'ops.job', 'ops.audit_log', 'models.snapshot']) {
    assert.equal(await sqlstate(backup.query(`SELECT 1 FROM ${t} LIMIT 1`)), null, t);
  }
  assert.equal(await sqlstate(backup.query(`INSERT INTO models.snapshot (kind, label, rel_path, sha256) VALUES ('p11test', 'x', 'x', '${ZERO}')`)), PERM);
  assert.equal(await sqlstate(backup.query(`UPDATE public.users SET is_active = is_active`)), PERM);
  assert.equal(await sqlstate(backup.query(`DELETE FROM ops.job`)), PERM);
  assert.equal(await sqlstate(backup.query('CREATE TABLE public.p11_x (a int)')), PERM);
  assert.equal(await sqlstate(backup.query('SELECT ops.reap_expired()')), PERM);
});

test('A6 PUBLIC holds nothing on ops, models or the legacy tables; every SECURITY DEFINER function pins its search_path', async () => {
  const pub = await rows(core, `SELECT n.nspname || '.' || c.relname AS obj, a.privilege_type AS p FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace, LATERAL aclexplode(c.relacl) a
                                 WHERE n.nspname IN ('ops','models','public') AND c.relkind IN ('r','v','m','p') AND a.grantee = 0`);
  assert.deepEqual(pub, []);
  const fpub = await rows(core, `SELECT n.nspname || '.' || p.proname AS fn FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                                  WHERE n.nspname IN ('ops','models') AND (p.proacl IS NULL OR EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'))
                                    AND p.prokind = 'f' AND p.prorettype <> 'trigger'::regtype`);
  assert.deepEqual(fpub, [], 'no non-trigger function in ops or models may be executable by PUBLIC');
  const sd = await rows(core, `SELECT p.proname, p.proconfig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'ops' AND p.prosecdef`);
  assert.ok(sd.length >= 9, `${sd.length} security definer functions`);
  for (const f of sd) assert.ok((f.proconfig || []).some((x) => /^search_path=pg_catalog, pg_temp$/.test(x)), `${f.proname} pins search_path: ${f.proconfig}`);
  console.log(`isolation: ${sd.length} SECURITY DEFINER functions, all with search_path = pg_catalog, pg_temp; PUBLIC holds no privilege`);
});

test('A7 role hardening (review finding): connection limit and timeouts per role; vin_models cannot create temporary tables', async () => {
  const r = Object.fromEntries((await rows(core, `SELECT rolname, rolconnlimit, rolconfig FROM pg_roles WHERE rolname IN ('vin_core','vin_models','vin_batch','vin_backup')`)).map((x) => [x.rolname, x]));
  for (const n of ['vin_core', 'vin_models', 'vin_batch', 'vin_backup']) assert.ok(r[n].rolconnlimit > 0, `${n} has a connection limit (${r[n].rolconnlimit})`);
  for (const n of ['vin_core', 'vin_models', 'vin_batch']) {
    const cfg = r[n].rolconfig || [];
    assert.ok(cfg.some((c) => /^statement_timeout=/.test(c)), `${n} statement_timeout: ${cfg}`);
    assert.ok(cfg.some((c) => /^idle_in_transaction_session_timeout=/.test(c)), `${n} idle_in_transaction_session_timeout: ${cfg}`);
  }
  assert.equal((await one(models, 'SHOW statement_timeout')).statement_timeout, '30s', 'the setting reaches a new session of the role');
  assert.equal(await sqlstate(models.query('SELECT pg_sleep(0.1)')), null);
  assert.equal(await sqlstate(models.query('CREATE TEMP TABLE p11_tmp (a int)')), PERM, 'PUBLIC no longer holds TEMPORARY on the database');
  assert.equal(await sqlstate(batch.query('CREATE TEMP TABLE p11_tmp (a int)')), null, 'vin_batch holds it by name');
  assert.equal(await sqlstate(backup.query('CREATE TEMP TABLE p11_tmp (a int)')), PERM);
  const acl = (await one(core, `SELECT datacl::text AS a FROM pg_database WHERE datname = current_database()`)).a;
  assert.ok(!/(^|[{,])=[a-zA-Z]*T/.test(acl), `no PUBLIC entry with TEMPORARY in the database ACL: ${acl}`);
});

// ---------------------------------------------------------------- B: job functions
test('B1 the queue seeds exist; ops.contract says ops=2 models=2', async () => {
  const g = await rows(core, `SELECT role_name || ':' || queue || ':' || can_enqueue || ':' || can_claim || ':' || array_to_string(capabilities, ',') AS g FROM ops.queue_grant WHERE queue <> $1 ORDER BY 1`, [Q]);
  assert.deepEqual(g.map((r) => r.g), [
    'vin_batch:batch:true:true:gpu', 'vin_batch:estimate:true:false:', 'vin_batch:gpu:true:true:gpu', 'vin_models:batch:true:false:', 'vin_models:estimate:true:true:',
  ]);
  const c = await rows(core, 'SELECT name, version FROM ops.contract ORDER BY name');
  // The contract 'public' lives on the same database: only the ops and models domains are asserted exactly here
  assert.deepEqual(c.filter((r) => ['ops', 'models'].includes(r.name)).map((r) => `${r.name}=${r.version}`), ['models=2', 'ops=2']);
});

test('B2 enqueue, dedupe among live jobs, complete, key free again', async () => {
  const a = await enqueue(models, { kind: 'p11.dedupe', dedupe: 'p11.dedupe:K1', payload: { a: 1 } });
  assert.equal(a.created, true);
  assert.equal(a.status, 'queued');
  const b = await enqueue(models, { kind: 'p11.dedupe', dedupe: 'p11.dedupe:K1' });
  assert.equal(b.created, false);
  assert.equal(b.id, a.id, 'the same live key returns the same job');
  const c = await claim(batch, 'p11-w-dedupe');
  assert.equal(c.id, a.id);
  assert.equal(c.status, 'running');
  assert.equal(c.attempts, 1);
  const again = await enqueue(models, { kind: 'p11.dedupe', dedupe: 'p11.dedupe:K1' });
  assert.equal(again.id, a.id, 'a RUNNING job still owns its key');
  assert.equal((await one(batch, 'SELECT ops.complete($1, $2, $3::jsonb) AS ok', [a.id, c.lease_token, '{"answer":42}'])).ok, true);
  const fresh = await enqueue(models, { kind: 'p11.dedupe', dedupe: 'p11.dedupe:K1' });
  assert.equal(fresh.created, true, 'the key is free once the job finished');
  assert.notEqual(fresh.id, a.id);
  const st = await one(models, 'SELECT * FROM ops.job_status($1)', [a.id]);
  assert.equal(st.status, 'succeeded');
  assert.deepEqual(st.result, { answer: 42 });
  assert.ok(!('lease_token' in st) && !('payload' in st), 'job_status exposes no token and no payload');
  await batch.query('SELECT ops.cancel($1)', [fresh.id]).catch(() => undefined);
  await core.query('SELECT ops.cancel($1)', [fresh.id]);
});

test('B3 priority order, run_after, and the capability filter', async () => {
  const lowP = await enqueue(core, { kind: 'p11.prio', priority: 0 });
  const highP = await enqueue(core, { kind: 'p11.prio', priority: 10 });
  const midP = await enqueue(core, { kind: 'p11.prio', priority: 5 });
  const order = [];
  for (let i = 0; i < 3; i++) {
    const j = await claim(batch, 'p11-w-prio');
    order.push(j.id);
    await batch.query('SELECT ops.complete($1, $2)', [j.id, j.lease_token]);
  }
  assert.deepEqual(order, [highP.id, midP.id, lowP.id]);
  assert.equal(await claim(batch, 'p11-w-prio'), null, 'queue is empty');

  const future = await enqueue(core, { kind: 'p11.future', runAfter: new Date(Date.now() + 3600e3).toISOString() });
  assert.equal(await claim(batch, 'p11-w-prio'), null, 'run_after in the future is not claimable');

  const gpu = await enqueue(core, { kind: 'p11.cap', caps: ['scrape.copart', 'office-vpn'], priority: 100 });
  assert.equal(await claim(batch, 'p11-w-nocap'), null, 'a worker without the capabilities does not get it');
  assert.equal(await claim(batch, 'p11-w-half', { caps: ['scrape.copart'] }), null, 'ALL capabilities are required');
  const got = await claim(batch, 'p11-w-full', { caps: ['office-vpn', 'scrape.copart', 'scrape.iaai'] });
  assert.equal(got.id, gpu.id);
  await batch.query('SELECT ops.complete($1, $2)', [got.id, got.lease_token]);
  await core.query('SELECT ops.cancel($1)', [future.id]);
});

test('B4 authorisation by queue_grant (session_user), not by what the caller says', async () => {
  assert.equal(await sqlstate(models.query(`SELECT * FROM ops.enqueue('p11.deny', 'gpu')`)), PERM, 'vin_models may not enqueue gpu');
  assert.equal(await sqlstate(models.query(`SELECT * FROM ops.claim('p11-w', ARRAY['gpu'])`)), PERM, 'vin_models may not claim gpu');
  assert.equal(await sqlstate(models.query(`SELECT * FROM ops.claim('p11-w', ARRAY['batch'])`)), PERM, 'vin_models may enqueue but not claim batch');
  assert.equal(await sqlstate(models.query(`SELECT * FROM ops.claim('p11-w', ARRAY['estimate','gpu'])`)), PERM, 'one forbidden queue in the list refuses the call');
  assert.equal(await sqlstate(batch.query(`SELECT * FROM ops.claim('p11-w', ARRAY['estimate'])`)), PERM, 'vin_batch may enqueue estimate but not claim it');
  assert.equal(await sqlstate(models.query(`SELECT * FROM ops.claim('p11-w', ARRAY['${Q}'])`)), PERM, 'on the test queue vin_models may only enqueue');
  assert.equal(await sqlstate(models.query(`SELECT ops.reap_expired()`)), PERM);
  assert.equal(await sqlstate(models.query(`SELECT ops._authorize('estimate', 'claim')`)), PERM, 'internal helper is not callable');
  assert.equal(await sqlstate(batch.query(`SELECT ops._event(1, 'x', 'x', 1, null)`)), PERM);
  // allowed: vin_models enqueues on estimate and batch (parked a day ahead so no real worker could take it), then cancels
  const e = await enqueue(models, { kind: 'p11.allowed', queue: 'estimate', runAfter: new Date(Date.now() + 86400e3).toISOString() });
  const b = await enqueue(models, { kind: 'p11.allowed', queue: 'batch', runAfter: new Date(Date.now() + 86400e3).toISOString() });
  assert.equal((await one(models, 'SELECT ops.cancel($1) AS s', [e.id])).s, 'cancelled');
  assert.equal((await one(models, 'SELECT ops.cancel($1) AS s', [b.id])).s, 'cancelled');
  const g = await enqueue(batch, { kind: 'p11.allowed', queue: 'gpu', runAfter: new Date(Date.now() + 86400e3).toISOString() });
  assert.equal((await one(batch, 'SELECT ops.cancel($1) AS s', [g.id])).s, 'cancelled');
  assert.equal(await sqlstate(models.query('SELECT ops.cancel($1)', [g.id])), PERM, 'vin_models may not touch a gpu job');
  assert.equal(await sqlstate(models.query('SELECT * FROM ops.job_status($1)', [g.id])), PERM);
});

test('B5 an expired lease is taken over: attempts increments, the old token is dead', async () => {
  const j = await enqueue(core, { kind: 'p11.lease', maxAttempts: 3 });
  const a = await claim(batch, 'p11-w-A', { lease: 1 });
  assert.equal(a.id, j.id);
  assert.equal(a.attempts, 1);
  assert.equal(await claim(batch, 'p11-w-B'), null, 'a held lease is not claimable');
  assert.equal((await one(batch, 'SELECT ops.heartbeat($1, $2, 1) AS ok', [j.id, a.lease_token])).ok, true, 'heartbeat extends the lease');
  await sleep(1300);
  const b = await claim(batch, 'p11-w-B', { lease: 60 });
  assert.equal(b.id, j.id, 'the expired job is claimed by another worker');
  assert.equal(b.attempts, 2, 'attempts incremented');
  assert.equal(b.lease_owner, 'p11-w-B');
  assert.notEqual(b.lease_token, a.lease_token);
  assert.equal((await one(batch, 'SELECT ops.heartbeat($1, $2) AS ok', [j.id, a.lease_token])).ok, false, 'the old lease cannot heartbeat');
  assert.equal((await one(batch, 'SELECT ops.complete($1, $2) AS ok', [j.id, a.lease_token])).ok, false, 'the old lease cannot complete');
  assert.equal((await one(batch, 'SELECT ops.fail($1, $2, $3) AS s', [j.id, a.lease_token, 'stale'])).s, null, 'the old lease cannot fail it either');
  assert.equal((await one(batch, 'SELECT ops.complete($1, $2) AS ok', [j.id, b.lease_token])).ok, true);
  const ev = (await rows(core, 'SELECT event, worker, attempt FROM ops.job_event WHERE job_id = $1 ORDER BY id', [j.id])).map((r) => `${r.event}:${r.worker}:${r.attempt}`);
  assert.deepEqual(ev, ['enqueued:null:null', 'claimed:p11-w-A:1', 'lease_expired:p11-w-A:1', 'claimed:p11-w-B:2', 'succeeded:p11-w-B:2']);
});

test('B6 all attempts used: the job is failed, not handed out; reap_expired requeues the rest', async () => {
  const j = await enqueue(core, { kind: 'p11.exhaust', maxAttempts: 2 });
  const a = await claim(batch, 'p11-w-X', { lease: 1 });
  assert.equal(a.attempts, 1);
  await sleep(1300);
  const b = await claim(batch, 'p11-w-Y', { lease: 1 });
  assert.equal(b.id, j.id);
  assert.equal(b.attempts, 2);
  await sleep(1300);
  assert.equal(await claim(batch, 'p11-w-Z'), null, 'attempts are used up');
  const st = await one(core, 'SELECT status, attempts, error FROM ops.job WHERE id = $1', [j.id]);
  assert.equal(st.status, 'failed');
  assert.equal(st.attempts, 2);
  assert.match(st.error, /lease expired after the last attempt/);

  const r = await enqueue(core, { kind: 'p11.reap', maxAttempts: 2 });
  const c = await claim(batch, 'p11-w-R', { lease: 1 });
  assert.equal(c.id, r.id);
  await sleep(1300);
  assert.equal((await one(core, 'SELECT ops.reap_expired(ARRAY[$1]::text[]) AS n', [Q])).n, 1);
  const after = await one(core, 'SELECT status, attempts, lease_owner FROM ops.job WHERE id = $1', [r.id]);
  assert.equal(after.status, 'queued');
  assert.equal(after.attempts, 1);
  assert.equal(after.lease_owner, null);
  const d = await claim(batch, 'p11-w-R2');
  assert.equal(d.attempts, 2);
  await batch.query('SELECT ops.complete($1, $2)', [d.id, d.lease_token]);
});

test('B7 fail: retry with back-off, then final failure; retry=false fails at once', async () => {
  const j = await enqueue(core, { kind: 'p11.retry', maxAttempts: 2 });
  const a = await claim(batch, 'p11-w-F');
  assert.equal((await one(batch, 'SELECT ops.fail($1, $2, $3, true, 3600) AS s', [j.id, a.lease_token, 'boom 1'])).s, 'queued');
  assert.equal(await claim(batch, 'p11-w-F'), null, 'back-off: run_after is an hour away');
  await core.query('UPDATE ops.job SET run_after = now() WHERE id = $1', [j.id]);
  const b = await claim(batch, 'p11-w-F');
  assert.equal(b.attempts, 2);
  assert.equal((await one(batch, 'SELECT ops.fail($1, $2, $3, true, 0) AS s', [j.id, b.lease_token, 'boom 2'])).s, 'failed', 'no attempt left');
  const st = await one(core, 'SELECT status, error, finished_at IS NOT NULL AS fin FROM ops.job WHERE id = $1', [j.id]);
  assert.deepEqual({ ...st }, { status: 'failed', error: 'boom 2', fin: true });

  const k = await enqueue(core, { kind: 'p11.noretry', maxAttempts: 5 });
  const c = await claim(batch, 'p11-w-F');
  assert.equal((await one(batch, 'SELECT ops.fail($1, $2, $3, false) AS s', [k.id, c.lease_token, 'fatal'])).s, 'failed');
});

test('B8 cancel: queued at once, running through the heartbeat; the key is free again', async () => {
  const q = await enqueue(models, { kind: 'p11.cancel', dedupe: 'p11.cancel:Q' });
  assert.equal((await one(models, 'SELECT ops.cancel($1, $2) AS s', [q.id, 'user left'])).s, 'cancelled');
  assert.equal((await enqueue(models, { kind: 'p11.cancel', dedupe: 'p11.cancel:Q' })).created, true, 'cancelled job no longer owns the key');
  await core.query(`SELECT ops.cancel(id) FROM ops.job WHERE kind = 'p11.cancel' AND status = 'queued'`);

  const r = await enqueue(core, { kind: 'p11.cancel2' });
  const a = await claim(batch, 'p11-w-C');
  assert.equal((await one(core, 'SELECT ops.cancel($1) AS s', [r.id])).s, 'cancel_requested');
  assert.equal((await one(batch, 'SELECT ops.heartbeat($1, $2) AS ok', [r.id, a.lease_token])).ok, false, 'the worker learns about the cancel at its heartbeat');
  assert.equal((await one(batch, 'SELECT ops.fail($1, $2, $3) AS s', [r.id, a.lease_token, 'stopped'])).s, 'cancelled');
  assert.equal((await one(core, 'SELECT ops.cancel($1) AS s', [r.id])).s, 'cancelled', 'cancelling a finished job reports its status');
  assert.equal((await one(core, 'SELECT ops.cancel(-1) AS s')).s, null, 'unknown job');
});

test('B9 job_status: queue position, progress, no secrets', async () => {
  const first = await enqueue(core, { kind: 'p11.pos', priority: 1 });
  const second = await enqueue(core, { kind: 'p11.pos', priority: 1 });
  const urgent = await enqueue(core, { kind: 'p11.pos', priority: 9 });
  const pos = async (id) => Number((await one(batch, 'SELECT queue_position FROM ops.job_status($1)', [id])).queue_position);
  assert.deepEqual([await pos(urgent.id), await pos(first.id), await pos(second.id)], [1, 2, 3]);
  const w = await claim(batch, 'p11-w-S');
  assert.equal(w.id, urgent.id);
  assert.equal((await one(batch, 'SELECT ops.heartbeat($1, $2, 60, $3::jsonb) AS ok', [w.id, w.lease_token, '{"pct":40}'])).ok, true);
  const st = await one(batch, 'SELECT * FROM ops.job_status($1)', [w.id]);
  assert.equal(st.status, 'running');
  assert.deepEqual(st.progress, { pct: 40 });
  assert.equal(st.queue_position, null);
  assert.equal((await rows(batch, 'SELECT * FROM ops.job_status(-5)')).length, 0);
  await core.query(`SELECT ops.cancel(id) FROM ops.job WHERE kind = 'p11.pos' AND status = 'queued'`);
  await batch.query('SELECT ops.complete($1, $2)', [w.id, w.lease_token]);
});

test('B10 NOTIFY: ops_job_queued on enqueue, ops_job_done on completion', async () => {
  const l = await connectAs('vin_models', DB);
  const got = [];
  l.on('notification', (n) => got.push(`${n.channel}:${n.payload}`));
  try {
    await l.query('LISTEN ops_job_queued');
    await l.query('LISTEN ops_job_done');
    const j = await enqueue(core, { kind: 'p11.notify' });
    const w = await claim(batch, 'p11-w-N');
    await batch.query('SELECT ops.complete($1, $2)', [w.id, w.lease_token]);
    for (let i = 0; i < 40 && got.length < 2; i++) await sleep(50);
    assert.ok(got.includes(`ops_job_queued:${Q}`), got.join(' | '));
    const done = got.filter((x) => x.startsWith('ops_job_done:')).map((x) => JSON.parse(x.slice('ops_job_done:'.length)));
    assert.ok(done.some((d) => Number(d.id) === j.id && d.status === 'succeeded'), got.join(' | '));
  } finally {
    await l.end();
  }
});

test('B11 worker_beat and the claim bookkeeping feed ops.worker_heartbeat', async () => {
  await batch.query(`SELECT ops.worker_beat('p11-w-beat', 'batch', ARRAY['${Q}'], ARRAY['x'], '{"rss_mb":512}'::jsonb, 4242, 'caain', '0.0')`);
  const r = await one(core, `SELECT role, host, pid, queues, capabilities, info, last_seen_at > now() - interval '1 minute' AS fresh FROM ops.worker_heartbeat WHERE worker = 'p11-w-beat'`);
  assert.deepEqual({ role: r.role, host: r.host, pid: r.pid, queues: r.queues, capabilities: r.capabilities, info: r.info, fresh: r.fresh }, { role: 'batch', host: 'caain', pid: 4242, queues: [Q], capabilities: ['x'], info: { rss_mb: 512 }, fresh: true });
  assert.equal(await sqlstate(batch.query(`SELECT ops.worker_beat('')`)), '22023');
  await claim(batch, 'p11-w-idle');
  assert.ok(Number((await one(core, `SELECT count(*) AS n FROM ops.worker_heartbeat WHERE worker = 'p11-w-idle'`)).n) === 1, 'an idle claim still records liveness');
});

test('B12 capabilities are granted, not self-declared (review finding): a claimer cannot advertise what its role was not granted', async () => {
  const j = await enqueue(core, { kind: 'p11.capgrant', caps: ['gpu'], priority: 50 });
  // vin_batch holds gpu on the test queue; vin_models holds nothing there (and may not claim it anyway: ask about worker_beat, which it may call)
  assert.equal(await sqlstate(batch.query(`SELECT * FROM ops.claim('p11-w-cap1', ARRAY['${Q}'], ARRAY['not-granted'])`)), PERM, 'an advertised capability that the grant does not list');
  assert.equal(await sqlstate(batch.query(`SELECT * FROM ops.claim('p11-w-cap1', ARRAY['${Q}'], ARRAY['gpu', 'not-granted'])`)), PERM, 'one forbidden capability refuses the call');
  assert.equal(await sqlstate(models.query(`SELECT ops.worker_beat('p11-w-cap2', 'x', ARRAY['${Q}'], ARRAY['gpu'])`)), PERM, 'vin_models is granted no capability on this queue');
  assert.equal(await sqlstate(batch.query(`SELECT ops.worker_beat('p11-w-cap3', 'x', ARRAY['gpu'], ARRAY['not-granted'])`)), PERM, 'worker_beat checks the capabilities too');
  assert.equal(await sqlstate(batch.query(`SELECT ops.worker_beat('p11-w-cap4', 'x', ARRAY['estimate'], ARRAY[]::text[])`)), null, 'batch may enqueue to estimate, so it may name it');
  assert.equal(await sqlstate(models.query(`SELECT ops.worker_beat('p11-w-cap5', 'x', ARRAY['gpu'], ARRAY[]::text[])`)), PERM, 'worker_beat checks the queues against the grants (vin_models has none on gpu)');
  const got = await claim(batch, 'p11-w-cap1', { caps: ['gpu'] });
  assert.equal(got.id, j.id, 'with the granted capability the job is claimed');
  await batch.query('SELECT ops.complete($1, $2)', [got.id, got.lease_token]);
  // an administrator (vin_core) is unrestricted
  const j2 = await enqueue(core, { kind: 'p11.capgrant', caps: ['anything'] });
  const g2 = await claim(core, 'p11-w-cap-admin', { caps: ['anything'] });
  assert.equal(g2.id, j2.id);
  await core.query('SELECT ops.complete($1, $2)', [g2.id, g2.lease_token]);
});

test('B13 size limits: payload 256 kB, result 1 MB, progress and worker info 64 kB', async () => {
  const big = (n) => ({ blob: 'x'.repeat(n) });
  assert.equal(await sqlstate(enqueue(batch, { kind: 'p11.big', payload: big(300000) })), '54000');
  const ok = await enqueue(batch, { kind: 'p11.big', payload: big(200000) });
  assert.equal(ok.created, true);
  const w = await claim(batch, 'p11-w-big');
  assert.equal(w.id, ok.id);
  assert.equal(await sqlstate(batch.query('SELECT ops.heartbeat($1, $2, 60, $3::jsonb)', [w.id, w.lease_token, JSON.stringify(big(70000))])), '54000');
  assert.equal(await sqlstate(batch.query('SELECT ops.complete($1, $2, $3::jsonb)', [w.id, w.lease_token, JSON.stringify(big(1100000))])), '54000');
  assert.equal(await sqlstate(batch.query(`SELECT ops.worker_beat('p11-w-big', 'x', ARRAY['${Q}'], ARRAY[]::text[], $1::jsonb)`, [JSON.stringify(big(70000))])), '54000');
  assert.equal((await one(batch, 'SELECT ops.complete($1, $2, $3::jsonb) AS ok', [w.id, w.lease_token, JSON.stringify(big(900000))])).ok, true, 'a 900 kB result is within the limit');
});

test('B14 a worker name belongs to the role that first used it', async () => {
  await batch.query(`SELECT ops.worker_beat('p11-w-owned', 'batch', ARRAY['${Q}'], ARRAY[]::text[], '{"v":1}'::jsonb)`);
  assert.equal((await one(core, `SELECT owner_role FROM ops.worker_heartbeat WHERE worker = 'p11-w-owned'`)).owner_role, 'vin_batch');
  assert.equal(await sqlstate(models.query(`SELECT ops.worker_beat('p11-w-owned', 'evil', ARRAY['${Q}'], ARRAY[]::text[], '{"v":2}'::jsonb)`)), PERM, 'another role cannot overwrite the heartbeat row');
  assert.equal((await one(core, `SELECT role FROM ops.worker_heartbeat WHERE worker = 'p11-w-owned'`)).role, 'batch', 'the row is unchanged');
  assert.equal(await sqlstate(models.query(`SELECT * FROM ops.claim('p11-w-owned', ARRAY['estimate'])`)), PERM, 'nor can it claim under that name');
  assert.equal(await sqlstate(batch.query(`SELECT ops.worker_beat('p11-w-owned', 'batch', ARRAY['${Q}'], ARRAY[]::text[], '{"v":3}'::jsonb)`)), null, 'the owner can');
  assert.equal(await sqlstate(core.query(`SELECT ops.worker_beat('p11-w-owned', 'batch', ARRAY['${Q}'], ARRAY[]::text[], '{"v":4}'::jsonb)`)), null, 'and so can vin_core');
});

test('B15 cancel and job_status are for the enqueuing role (and for roles that may claim from the queue): ids cannot be walked to read results', async () => {
  // vin_batch enqueues on the test queue (where vin_models can only enqueue); the job finishes with a secret-looking result
  const j = await enqueue(batch, { kind: 'p11.scoped', payload: { k: 1 } });
  const w = await claim(batch, 'p11-w-scoped');
  assert.equal((await one(batch, 'SELECT ops.complete($1, $2, $3::jsonb) AS ok', [w.id, w.lease_token, '{"secret":"batch-result"}'])).ok, true);
  assert.equal((await one(core, 'SELECT created_by_role FROM ops.job WHERE id = $1', [j.id])).created_by_role, 'vin_batch');
  assert.equal((await rows(batch, 'SELECT * FROM ops.job_status($1)', [j.id])).length, 1, 'the enqueuer sees its job');
  assert.equal((await rows(core, 'SELECT * FROM ops.job_status($1)', [j.id])).length, 1, 'vin_core sees every job');
  assert.equal((await rows(models, 'SELECT * FROM ops.job_status($1)', [j.id])).length, 0, 'vin_models neither enqueued it nor may claim from this queue: an empty answer, as for an unknown id');
  assert.equal((await one(models, 'SELECT ops.cancel($1) AS s', [j.id])).s, null, 'and cannot cancel it');
  // the other way round: a models job on the same queue is visible to the claimers of the queue, cancellable by its creator only
  const m = await enqueue(models, { kind: 'p11.scoped', priority: -1, runAfter: new Date(Date.now() + 86400e3).toISOString() });
  assert.equal((await rows(batch, 'SELECT * FROM ops.job_status($1)', [m.id])).length, 1, 'a role that may claim from the queue sees its jobs');
  assert.equal((await one(batch, 'SELECT ops.cancel($1) AS s', [m.id])).s, null, 'but cancel is for the creator');
  assert.equal((await one(models, 'SELECT ops.cancel($1) AS s', [m.id])).s, 'cancelled');
});

// ---------------------------------------------------------------- C: contention
async function claimerLoop(client, name, remainingFn, workMs) {
  const mine = [];
  for (;;) {
    const j = await claim(client, name, { lease: 60 });
    if (!j) {
      if ((await remainingFn()) === 0) break;
      await sleep(15);
      continue;
    }
    mine.push(j.id);
    if (workMs) await sleep(Math.floor(Math.random() * workMs));
    const ok = (await one(client, 'SELECT ops.complete($1, $2, $3::jsonb) AS ok', [j.id, j.lease_token, JSON.stringify({ by: name })])).ok;
    assert.equal(ok, true, `${name} completes job ${j.id}`);
  }
  return mine;
}

test('C1 twenty parallel claimers, one hundred jobs: every job claimed exactly once', async () => {
  const N = 100;
  const K = 20;
  await core.query(`SELECT ops.enqueue('p11.conc', $1, jsonb_build_object('n', g), 'p11.conc:' || g) FROM generate_series(1, $2) g`, [Q, N]);
  const clients = [];
  for (let i = 0; i < K; i++) clients.push(await connectAs('vin_batch', DB));
  try {
    const remaining = async () => Number((await one(core, `SELECT count(*) AS n FROM ops.job WHERE kind = 'p11.conc' AND status IN ('queued','running')`)).n);
    assert.equal(await remaining(), N);
    const t0 = Date.now();
    const all = await Promise.all(clients.map((c, i) => claimerLoop(c, `p11-conc-${i}`, remaining, 6)));
    const ms = Date.now() - t0;
    const flat = all.flat();
    assert.equal(flat.length, N, `claims: ${flat.length}`);
    assert.equal(new Set(flat).size, N, 'no job was claimed twice');
    const st = await one(core, `SELECT count(*) FILTER (WHERE status = 'succeeded')::int AS ok, count(*) FILTER (WHERE attempts = 1)::int AS once, max(attempts)::int AS maxa FROM ops.job WHERE kind = 'p11.conc'`);
    assert.deepEqual({ ...st }, { ok: N, once: N, maxa: 1 });
    const ev = await one(core, `SELECT count(*)::int AS n, count(DISTINCT job_id)::int AS d FROM ops.job_event e JOIN ops.job j ON j.id = e.job_id WHERE j.kind = 'p11.conc' AND e.event = 'claimed'`);
    assert.deepEqual({ ...ev }, { n: N, d: N }, 'exactly one claimed event per job');
    const per = all.map((a) => a.length);
    console.log(`claim: ${K} claimers, ${N} jobs, ${flat.length} claims, ${new Set(flat).size} distinct, all attempts=1, ${ms} ms; per claimer min ${Math.min(...per)} max ${Math.max(...per)}`);
  } finally {
    for (const c of clients) await c.end();
  }
});

test('C2 contended takeover: 30 abandoned leases expire, 20 claimers take each over exactly once', async () => {
  const N = 30;
  const K = 20;
  await core.query(`SELECT ops.enqueue('p11.dead', $1, '{}'::jsonb, 'p11.dead:' || g, '{}'::text[], 0, 3) FROM generate_series(1, $2) g`, [Q, N]);
  const dead = await connectAs('vin_batch', DB);
  const abandoned = [];
  try {
    for (let i = 0; i < N; i++) abandoned.push((await claim(dead, `p11-dead-${i % 5}`, { lease: 2 })).id);
  } finally {
    await dead.end();
  }
  assert.equal(new Set(abandoned).size, N);
  await sleep(2400);
  const clients = [];
  for (let i = 0; i < K; i++) clients.push(await connectAs('vin_batch', DB));
  try {
    const remaining = async () => Number((await one(core, `SELECT count(*) AS n FROM ops.job WHERE kind = 'p11.dead' AND status IN ('queued','running')`)).n);
    const all = await Promise.all(clients.map((c, i) => claimerLoop(c, `p11-take-${i}`, remaining, 4)));
    const flat = all.flat();
    assert.equal(flat.length, N);
    assert.equal(new Set(flat).size, N, 'no takeover happened twice');
    assert.deepEqual([...flat].sort((a, b) => a - b), [...abandoned].sort((a, b) => a - b));
    const st = await one(core, `SELECT count(*) FILTER (WHERE status = 'succeeded')::int AS ok, min(attempts)::int AS mina, max(attempts)::int AS maxa FROM ops.job WHERE kind = 'p11.dead'`);
    assert.deepEqual({ ...st }, { ok: N, mina: 2, maxa: 2 }, 'attempts incremented once by the takeover');
    const ev = await one(core, `SELECT count(*) FILTER (WHERE event = 'lease_expired')::int AS exp, count(*) FILTER (WHERE event = 'claimed')::int AS cl FROM ops.job_event e JOIN ops.job j ON j.id = e.job_id WHERE j.kind = 'p11.dead'`);
    assert.deepEqual({ ...ev }, { exp: N, cl: 2 * N });
    console.log(`claim: ${N} expired leases taken over by ${K} claimers: ${flat.length} takeovers, ${new Set(flat).size} distinct, all attempts=2`);
  } finally {
    for (const c of clients) await c.end();
  }
});

// ---------------------------------------------------------------- D: registry, pointer, caches, audit
test('D1 registry: constraints, NULLS NOT DISTINCT set uniqueness, estimate cache written by vin_models, run events idempotent', async () => {
  const s1 = await one(batch, `INSERT INTO models.snapshot (kind, label, rel_path, sha256, n_files, bytes) VALUES ('p11test', 'derived-a', 'derived/a', $1, 3, 100) RETURNING id`, [ZERO]);
  assert.equal(await sqlstate(batch.query(`INSERT INTO models.snapshot (kind, label, rel_path, sha256) VALUES ('p11test', 'derived-a', 'derived/a2', $1)`, [ZERO])), '23505', 'unique (kind, label)');
  assert.equal(await sqlstate(batch.query(`INSERT INTO models.snapshot (kind, label, rel_path, sha256) VALUES ('p11test', 'bad-path', '../escape', $1)`, [ZERO])), '23514', 'rel_path may not escape the data root');
  assert.equal(await sqlstate(batch.query(`INSERT INTO models.snapshot (kind, label, rel_path, sha256) VALUES ('p11test', 'bad-sha', 'x', 'nothex')`)), '23514');
  const set1 = await one(batch, `INSERT INTO models.snapshot_set (derived_id, reference_hash, note) VALUES ($1, 'abcdef0123456789', 'p11 probe') RETURNING id`, [s1.id]);
  assert.equal(await sqlstate(batch.query(`INSERT INTO models.snapshot_set (derived_id, reference_hash, note) VALUES ($1, 'abcdef0123456789', 'p11 probe')`, [s1.id])), '23505', 'the same set cannot be registered twice');
  assert.equal(await sqlstate(core.query(`INSERT INTO models.snapshot_set (status, note) VALUES ('serving?', 'p11 probe')`)), '23514', 'the CHECK constraint (the guard trigger of 0005 refuses the batch role first: 42501)');
  assert.equal(await sqlstate(batch.query(`INSERT INTO models.snapshot_set (status, note) VALUES ('serving?', 'p11 probe')`)), PERM);

  const key = 'abcdef0123456789' + 'f'.repeat(48);
  await models.query(`INSERT INTO models.estimate_cache (cache_key, snapshot_set_id, fit_version, request, response) VALUES ($1, $2, 'v1', '{"vin":"X"}', '{"price":6437}')`, [key, set1.id]);
  const hit = await one(models, 'SELECT response FROM models.estimate_cache WHERE cache_key = $1', [key]);
  assert.deepEqual(hit.response, { price: 6437 });
  await models.query('UPDATE models.estimate_cache SET hit_count = hit_count + 1, last_hit_at = now() WHERE cache_key = $1', [key]);
  assert.equal(await sqlstate(models.query(`INSERT INTO models.estimate_cache (cache_key, snapshot_set_id, fit_version, request, response) VALUES ('NOT-HEX', $1, 'v1', '{}', '{}')`, [set1.id])), '23514');

  const run = await one(models, `INSERT INTO models.run (kind, label) VALUES ('p11.run', 'probe') RETURNING id`);
  await models.query(`INSERT INTO models.run_event (run_id, event, data, src, src_offset) VALUES ($1, 'step', '{"i":1}', 'progress.jsonl', 0)`, [run.id]);
  assert.equal(await sqlstate(models.query(`INSERT INTO models.run_event (run_id, event, src, src_offset) VALUES ($1, 'step', 'progress.jsonl', 0)`, [run.id])), '23505', 'a restarted tailer cannot duplicate a line');
  await models.query(`INSERT INTO models.run_event (run_id, event, src, src_offset) VALUES ($1, 'step', 'progress.jsonl', 0) ON CONFLICT DO NOTHING`, [run.id]);
  assert.equal(Number((await one(models, 'SELECT count(*) AS n FROM models.run_event WHERE run_id = $1', [run.id])).n), 1);
  assert.equal(await sqlstate(models.query('UPDATE models.run SET status = $1 WHERE id = $2', ['succeeded', run.id])), null, 'estimate workers may update run');
  assert.equal(await sqlstate(models.query('DELETE FROM models.run WHERE id = $1', [run.id])), PERM);

  // precompute tables: written by vin_batch, read by vin_models, removed with their set
  await batch.query(`INSERT INTO models.unit_catalog (snapshot_set_id, unit_key, make, model) VALUES ($1, 'toyota|camry|xv50', 'Toyota', 'Camry')`, [set1.id]);
  await batch.query(`INSERT INTO models.unit_forecast (snapshot_set_id, unit_key, target, as_of, horizon_months, point) VALUES ($1, 'toyota|camry|xv50', 'price', '2026-10-01', 6, 6437)`, [set1.id]);
  assert.equal(Number((await one(models, 'SELECT count(*) AS n FROM models.unit_forecast WHERE snapshot_set_id = $1', [set1.id])).n), 1);
  assert.equal(await sqlstate(models.query(`INSERT INTO models.unit_forecast (snapshot_set_id, unit_key, target, as_of) VALUES ($1, 'x', 'price', '2026-10-01')`, [set1.id])), PERM);
  // deleting a set (retention) takes its precomputed rows and cached answers with it
  await batch.query('DELETE FROM models.snapshot_set WHERE id = $1', [set1.id]);
  const left = await one(core, `SELECT (SELECT count(*) FROM models.estimate_cache WHERE cache_key = $1)::int AS cache,
                                       (SELECT count(*) FROM models.unit_forecast WHERE snapshot_set_id = $2)::int AS forecast,
                                       (SELECT count(*) FROM models.unit_catalog WHERE snapshot_set_id = $2)::int AS catalog`, [key, set1.id]);
  assert.deepEqual({ ...left }, { cache: 0, forecast: 0, catalog: 0 }, 'ON DELETE CASCADE from snapshot_set');
});

const GATES = ['integrity', 'freshness', 'rowcount', 'golden', 'fits_registered', 'unchanged_by_measurement'];
const goodReport = (setId, extra = {}) => ({ set_id: Number(setId), gates: Object.fromEntries(GATES.map((g) => [g, { ok: true }])), ...extra });

test('D2 pointer: only models.promote_set moves it (gate evidence; no direct write), NOTIFY serving_changed at commit', async (t) => {
  const s = await one(batch, `INSERT INTO models.snapshot (kind, label, rel_path, sha256) VALUES ('p11test', 'ptr', 'derived/ptr', $1) RETURNING id`, [ZERO]);
  const set = await one(batch, `INSERT INTO models.snapshot_set (derived_id, note) VALUES ($1, 'p11 probe') RETURNING id`, [s.id]);
  const serving = (await one(core, `SELECT (SELECT snapshot_set_id FROM models.pointer WHERE name = 'serving') AS s`)).s;
  const expected = serving === null ? null : Number(serving);
  const promote = (client, report, note = null, exp = expected) => client.query('SELECT models.promote_set($1, $2, $3::jsonb, $4, $5) AS a', [set.id, exp, JSON.stringify(report), note, 'p11-test']);
  try {
    // 1. no direct write: not the pointer, not the status of a set (review finding: the gates were advisory)
    assert.equal(await sqlstate(batch.query(`INSERT INTO models.pointer (name, snapshot_set_id) VALUES ('serving', $1)`, [set.id])), PERM);
    assert.equal(await sqlstate(batch.query(`UPDATE models.pointer SET snapshot_set_id = $1`, [set.id])), PERM);
    assert.equal(await sqlstate(batch.query(`DELETE FROM models.pointer`)), PERM);
    assert.equal(await sqlstate(batch.query(`UPDATE models.snapshot_set SET status = 'serving' WHERE id = $1`, [set.id])), PERM);
    assert.equal(await sqlstate(batch.query(`UPDATE models.snapshot_set SET assertions = '{"forged":true}'::jsonb WHERE id = $1`, [set.id])), PERM);
    assert.equal(await sqlstate(batch.query(`INSERT INTO models.snapshot_set (derived_id, reference_hash, status, note) VALUES ($1, 'abcdef0123456780', 'serving', 'p11 probe')`, [s.id])), PERM);
    assert.equal(await sqlstate(batch.query(`UPDATE models.snapshot_set SET note = 'p11 probe' WHERE id = $1`, [set.id])), null, 'a note is not gated');
    // vin_models and vin_backup may not call the functions at all
    assert.equal(await sqlstate(promote(models, goodReport(set.id))), PERM);
    assert.equal(await sqlstate(models.query('SELECT models.rollback_pointer(1, 2, null, null)')), PERM);
    assert.equal(await sqlstate(backup.query('SELECT models.rollback_pointer(1, 2, null, null)')), PERM);

    // 2. the function refuses incomplete, failed, forged and stale evidence, a missing set, a rejected set, an override without a reason
    assert.equal(await sqlstate(promote(batch, { set_id: Number(set.id), gates: {} })), 'P0001');
    assert.equal(await sqlstate(promote(batch, goodReport(set.id, { gates: { ...goodReport(set.id).gates, golden: { ok: false } } }))), 'P0001');
    assert.equal(await sqlstate(promote(batch, goodReport(Number(set.id) + 1000))), '22023', 'a report about another set');
    assert.equal(await sqlstate(promote(batch, goodReport(set.id), null, 987654321)), '40001', 'the caller believed another set was serving');
    assert.equal(await sqlstate(batch.query('SELECT models.promote_set($1, $2, $3::jsonb)', [Number(set.id) + 1000, expected, JSON.stringify(goodReport(Number(set.id) + 1000))])), 'P0002', 'no such set');
    assert.equal(await sqlstate(promote(batch, goodReport(set.id, { overrides: ['allow_older'] }), 'short')), 'P0001', 'an override needs a reason of 20 characters');
    assert.equal((await one(core, 'SELECT status FROM models.snapshot_set WHERE id = $1', [set.id])).status, 'candidate');
    await core.query(`UPDATE models.snapshot_set SET status = 'rejected' WHERE id = $1`, [set.id]);
    assert.equal(await sqlstate(promote(batch, goodReport(set.id))), 'P0001', 'a rejected set cannot be promoted');
    await core.query(`UPDATE models.snapshot_set SET status = 'candidate' WHERE id = $1`, [set.id]);

    // 3. the move itself and its NOTIFY at commit, when the pointer is not in use by a later package (it is on a registered stage)
    if (serving !== null) return t.skip('models.pointer is in use by a later package: the move itself is exercised by test_db.py of P1.3 on a scratch database');
    const l = await connectAs('vin_models', DB);
    const got = [];
    l.on('notification', (n) => got.push(n));
    try {
      await l.query('LISTEN serving_changed');
      await batch.query('BEGIN');
      const r = await promote(batch, goodReport(set.id), 'p11 probe');
      assert.equal(r.rows[0].a, 'promoted');
      await sleep(200);
      assert.equal(got.length, 0, 'nothing is delivered before the commit');
      await batch.query('COMMIT');
      for (let i = 0; i < 40 && got.length < 1; i++) await sleep(50);
      assert.equal(got.length, 1);
      assert.deepEqual(JSON.parse(got[0].payload), { name: 'serving', snapshot_set_id: Number(set.id) });
      const st = await one(core, `SELECT status, promoted_at IS NOT NULL AS p, assertions #>> '{promote,set_id}' AS sid FROM models.snapshot_set WHERE id = $1`, [set.id]);
      assert.deepEqual({ ...st }, { status: 'serving', p: true, sid: String(set.id) });
    } finally {
      await l.end();
      await core.query(`DELETE FROM models.pointer WHERE note = 'p11 probe'`);
    }
  } finally {
    await core.query(`UPDATE models.snapshot_set SET status = 'candidate', promoted_at = NULL WHERE id = $1`, [set.id]);
  }
});

test('D3 audit_log: append-only (no UPDATE, DELETE or TRUNCATE; pruning only past two years through ops.audit_log_prune); closed to the worker roles', async () => {
  const a = await one(core, `INSERT INTO ops.audit_log (request_id, actor, actor_role, action, resource_type, resource_id) VALUES ('rid-p11', 'p11@test', 'admin', 'p11.read', 'vin', 'XXX') RETURNING id`);
  assert.equal(await sqlstate(core.query('UPDATE ops.audit_log SET outcome = $1 WHERE id = $2', ['error', a.id])), PERM, 'the UPDATE privilege is revoked from vin_core');
  assert.equal(await sqlstate(core.query('DELETE FROM ops.audit_log WHERE id = $1', [a.id])), '55000', 'DELETE refused by trigger (review finding: only UPDATE was refused)');
  assert.equal(await sqlstate(core.query('TRUNCATE ops.audit_log')), PERM, 'TRUNCATE privilege revoked');
  assert.equal(await sqlstate(core.query(`SELECT set_config('ops.audit_prune', 'on', false)`)), null);
  assert.equal(await sqlstate(core.query('DELETE FROM ops.audit_log WHERE id = $1', [a.id])), '55000', 'the flag alone does not help: the row is younger than two years');
  await core.query(`SELECT set_config('ops.audit_prune', 'off', false)`);
  assert.equal(await sqlstate(core.query(`INSERT INTO ops.audit_log (action, outcome) VALUES ('p11.bad', 'maybe')`)), '23514');
  assert.equal(await sqlstate(models.query('SELECT 1 FROM ops.audit_log')), PERM);
  assert.equal(await sqlstate(batch.query(`INSERT INTO ops.audit_log (action) VALUES ('p11.x')`)), PERM);
  assert.equal(await sqlstate(core.query(`INSERT INTO ops.service_client (name, token_sha256) VALUES ('p11-client', 'not a hash')`)), '23514', 'only a sha256 can be stored, never a token');
  // retention: a row from three years ago goes with ops.audit_log_prune(); the row from now stays; the retention cannot be shortened
  await core.query(`INSERT INTO ops.audit_log (at, action, actor) VALUES (now() - interval '3 years', 'p11.old', 'p11@test')`);
  assert.equal(await sqlstate(core.query(`SELECT ops.audit_log_prune(interval '1 year')`)), '22023', 'the audit log is kept for at least 2 years');
  assert.equal(await sqlstate(models.query(`SELECT ops.audit_log_prune()`)), PERM);
  assert.equal(await sqlstate(batch.query(`SELECT ops.audit_log_prune()`)), PERM);
  const n = Number((await one(core, `SELECT ops.audit_log_prune() AS n`)).n);
  assert.ok(n >= 1, `pruned ${n}`);
  assert.equal(Number((await one(core, `SELECT count(*) AS n FROM ops.audit_log WHERE action = 'p11.old'`)).n), 0);
  assert.equal(Number((await one(core, `SELECT count(*) AS n FROM ops.audit_log WHERE id = $1`, [a.id])).n), 1, 'the recent row survived the prune');
});

test('D4 ops.v_jobs_api: public_id is unique across origins although id is not', async () => {
  const sj = await one(core, 'SELECT min(id)::bigint AS id FROM public.scrape_jobs');
  const id = sj.id === null ? 1 : Number(sj.id);
  // an ops.job row with the SAME numeric id as a legacy scrape job (what a fresh database does by itself: both sequences start at 1)
  await core.query(`INSERT INTO ops.job (id, kind, queue, status, finished_at) OVERRIDING SYSTEM VALUE VALUES ($1, 'p11.collide', $2, 'cancelled', now())`, [id, Q]);
  const v = await rows(core, `SELECT origin, id, public_id FROM ops.v_jobs_api WHERE id = $1 ORDER BY origin`, [id]);
  assert.ok(v.some((r) => r.origin === 'platform'), 'the platform row is there');
  if (sj.id !== null) {
    assert.equal(v.length, 2, 'id alone is ambiguous: two rows share it');
    assert.deepEqual(v.map((r) => r.public_id), [`j${id}`, `s${id}`]);
  }
  const d = await one(core, `SELECT count(*)::int AS n, count(DISTINCT public_id)::int AS d, count(*) FILTER (WHERE public_id !~ '^[js][0-9]+$')::int AS bad FROM ops.v_jobs_api`);
  assert.equal(d.n, d.d, 'public_id identifies exactly one row');
  assert.equal(d.bad, 0, 'public_id is j<n> or s<n>');
  assert.equal(await sqlstate(models.query('SELECT public_id FROM ops.v_jobs_api')), PERM);
  assert.equal(await sqlstate(batch.query('SELECT public_id FROM ops.v_jobs_api')), PERM);
});

test('E the three @local.test development users are not active on stage', async () => {
  const r = await one(core, `SELECT count(*)::int AS active FROM users WHERE lower(email) LIKE '%@local.test' AND is_active`);
  assert.equal(r.active, 0);
  const all = await one(core, `SELECT count(*)::int AS n FROM users WHERE lower(email) LIKE '%@local.test'`);
  assert.equal(all.n, 3, 'deactivated, never deleted');
});

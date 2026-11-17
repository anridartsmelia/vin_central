'use strict';
/* The scrape queue in the database (sql/ops/0100_jobs_scheduler.sql): dedupe, the capability filter, leases, the reaper, release,
   cancel, parallel claimers, the privileges. HOST ONLY. It runs against a SCRATCH database of the stage cluster (P24_DB, created by
   tools/ci/P2.4.sh as a copy of vin_central_stage) as the real platform roles over scram, and cleans up after itself.
     P24_DB=p24_scratch node --test src/workers/test/queue.db.test.js */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { connectAs, sqlstate } = require(path.join(__dirname, '..', '..', 'platform-db', 'test', 'helpers'));

const DB = process.env.P24_DB;
const TAG = 'p24-q-test';
const CAPS_PLAIN = ['scrape.copart', 'scrape.iaai', 'scrape.myauto'];
const CAPS_VPN = [...CAPS_PLAIN, 'scrape.autohelperbot', 'office-vpn'];

let core;
const q = (sql, params) => core.query(sql, params);
const enqueue = async (source, args = {}, by = TAG) => {
  const r = await q('SELECT job_id, created, status FROM ops.scrape_enqueue($1, $2::jsonb, $3, $4)', [source, JSON.stringify(args), 'manual', by]);
  return { id: r.rows[0].job_id, created: r.rows[0].created, status: r.rows[0].status };
};
const claim = async (worker, caps, lease = 900) => {
  const r = await q('SELECT * FROM ops.scrape_claim($1, $2::text[], $3)', [worker, caps, lease]);
  return r.rows[0] || null;
};
const row = async (id) => (await q('SELECT * FROM public.scrape_jobs WHERE id = $1', [id])).rows[0];
const wipe = () => q(`DELETE FROM public.scrape_jobs WHERE requested_by = $1 OR requested_by LIKE $2`, [TAG, `${TAG}%`]);

test.before(async () => {
  assert.ok(DB && /^[a-z0-9_]+$/.test(DB) && DB !== 'vin_central_stage', 'P24_DB must name a scratch database, never vin_central_stage');
  core = await connectAs('vin_core', DB);
  await wipe();
  const live = await q(`SELECT count(*)::int AS n FROM public.scrape_jobs WHERE status IN ('pending','claimed','running')`);
  assert.equal(live.rows[0].n, 0, 'the scratch database starts with no live scrape job (the stage clone has them cancelled)');
});
test.after(async () => {
  if (core) {
    await wipe();
    await core.end();
  }
});

test('enqueue: one live job per source, one per VIN for AutoHelperBot, key free again when it finished', async () => {
  const a = await enqueue('copart');
  assert.equal(a.created, true);
  assert.equal(a.status, 'pending');
  const again = await enqueue('copart');
  assert.deepEqual([again.id, again.created], [a.id, false], 'a second copart job coalesces onto the live one');
  assert.notEqual((await enqueue('iaai')).id, a.id);

  const v1 = await enqueue('autohelperbot', { vin: '1hgcm82633a004352' });
  const v2 = await enqueue('autohelperbot', { vin: 'JTDKN3DU0A0000001' });
  assert.equal(v1.created && v2.created, true, 'two VINs are collected side by side');
  assert.notEqual(v1.id, v2.id);
  const v1again = await enqueue('autohelperbot', { vin: ' 1HGCM82633A004352 ' });
  assert.deepEqual([v1again.id, v1again.created], [v1.id, false], 'the same VIN, in any case and with spaces, is the same job');
  const r = await row(v1.id);
  assert.equal(r.dedupe_key, 'scrape:autohelperbot:1HGCM82633A004352');
  assert.equal(r.queue, 'scrape');
  assert.deepEqual(r.capabilities.sort(), ['office-vpn', 'scrape.autohelperbot']);
  assert.equal((await row(a.id)).dedupe_key, 'scrape:copart');

  // finish copart: the key is free, a new job is created
  const c = await claim('w-enq', CAPS_PLAIN);
  assert.equal(c.id, a.id);
  const done = await q('SELECT * FROM ops.scrape_complete($1, $2, $3::uuid, true, $4, $5::jsonb)', [a.id, 'w-enq', c.lease_token, 'done', '{}']);
  assert.equal(done.rows.length, 1);
  const next = await enqueue('copart');
  assert.equal(next.created, true);
  assert.notEqual(next.id, a.id);
  assert.equal(await sqlstate(enqueue('nosuchsource')), '22023');
  await wipe();
});

test('enqueue: 20 callers at once for one source create exactly one job (partial unique index)', async () => {
  const clients = await Promise.all(Array.from({ length: 20 }, () => connectAs('vin_core', DB)));
  try {
    const out = await Promise.all(clients.map((c) => c.query('SELECT job_id, created FROM ops.scrape_enqueue($1, $2::jsonb, $3, $4)', ['myauto', '{}', 'manual', TAG])));
    const ids = new Set(out.map((r) => r.rows[0].job_id));
    assert.equal(ids.size, 1, 'everybody got the same job');
    assert.equal(out.filter((r) => r.rows[0].created).length, 1, 'exactly one caller created it');
    const n = await q(`SELECT count(*)::int AS n FROM public.scrape_jobs WHERE source = 'myauto' AND status = 'pending'`);
    assert.equal(n.rows[0].n, 1);
  } finally {
    await Promise.all(clients.map((c) => c.end()));
    await wipe();
  }
});

test('the partial unique index: a live duplicate key is refused by the database itself, a finished one is not', async () => {
  const ins = (key, status) => q(`INSERT INTO public.scrape_jobs (source, requested_by, dedupe_key, status) VALUES ('copart', $1, $2, $3) RETURNING id`, [TAG, key, status]);
  await ins('p24:k1', 'pending');
  assert.equal(await sqlstate(ins('p24:k1', 'pending')), '23505');
  assert.equal(await sqlstate(ins('p24:k1', 'running')), '23505');
  assert.equal(await sqlstate(ins('p24:k1', 'success')), null, 'a finished job does not hold the key');
  assert.equal(await sqlstate(ins(null, 'pending')), null, 'rows of the old code (no key) are never constrained');
  assert.equal(await sqlstate(ins(null, 'pending')), null);
  await wipe();
});

test('claim: an AutoHelperBot job is never handed to a worker without office-vpn, even if the row lists no capabilities', async () => {
  const ahb = await enqueue('autohelperbot', { vin: 'WVWZZZ1JZXW000001' });
  // a row written by something that did not set capabilities at all (the old code): the source's own capabilities still apply
  const legacy = await q(`INSERT INTO public.scrape_jobs (source, args, requested_by) VALUES ('autohelperbot', '{"vin":"LEGACY00000000001"}', $1) RETURNING id`, [TAG]);
  assert.deepEqual((await row(legacy.rows[0].id)).capabilities, []);
  const my = await enqueue('myauto');
  const cp = await enqueue('copart');

  const seen = [];
  for (let i = 0; i < 6; i++) {
    const j = await claim('w-plain', CAPS_PLAIN);
    if (j) seen.push(j.id);
  }
  assert.deepEqual(seen.sort(), [my.id, cp.id].sort(), 'the plain worker takes myauto and copart and nothing else');
  assert.equal((await row(ahb.id)).status, 'pending');
  assert.equal((await row(ahb.id)).attempts, 0, 'the AutoHelperBot job was never even attempted');
  assert.equal((await row(legacy.rows[0].id)).status, 'pending');

  assert.equal(await claim('w-ahb-novpn', ['scrape.autohelperbot']), null, 'scrape.autohelperbot without office-vpn is not enough');
  const vpn = await claim('w-office', CAPS_VPN);
  assert.ok(vpn && [ahb.id, legacy.rows[0].id].includes(vpn.id), 'the office worker takes an AutoHelperBot job');
  const vpn2 = await claim('w-office', CAPS_VPN);
  assert.ok(vpn2 && vpn2.id !== vpn.id);
  assert.equal(await claim('w-office', CAPS_VPN), null);
  // every call above is a heartbeat of that worker
  const hb = await q(`SELECT worker, queues, capabilities, role FROM ops.worker_heartbeat WHERE worker IN ('w-plain', 'w-office', 'w-ahb-novpn') ORDER BY worker`);
  assert.deepEqual(hb.rows.map((r) => r.worker), ['w-ahb-novpn', 'w-office', 'w-plain']);
  assert.deepEqual(hb.rows.find((r) => r.worker === 'w-office').capabilities.sort(), [...CAPS_VPN].sort());
  assert.equal(hb.rows[0].role, 'scrape');
  await q(`DELETE FROM ops.worker_heartbeat WHERE worker IN ('w-plain', 'w-office', 'w-ahb-novpn', 'w-enq')`);
  await wipe();
});

test('lease: heartbeat extends it for the holder only; a cancel request is not a lost lease', async () => {
  const { id } = await enqueue('iaai');
  const c = await claim('w-hb', CAPS_PLAIN, 60);
  assert.equal(c.id, id);
  assert.equal(c.status, 'claimed');
  assert.equal(c.attempts, 1);
  const hb = (token, worker = 'w-hb', extend = 900) => q('SELECT * FROM ops.scrape_heartbeat($1, $2, $3::uuid, $4)', [id, worker, token, extend]).then((r) => r.rows[0]);
  const first = await hb(c.lease_token);
  assert.equal(first.held, true);
  assert.equal(first.cancel_requested, false);
  assert.ok(new Date(first.lease_expires_at) > new Date(c.lease_expires_at), 'the lease moved forward');
  assert.equal((await hb('3f2504e0-4f89-41d3-9a0c-0305e82c3301')).held, false, 'another token');
  assert.equal((await hb(c.lease_token, 'w-someone-else')).held, false, 'another worker name');
  assert.equal((await hb(c.lease_token)).held, true, 'the real holder is unaffected by the failed attempts');

  const run = await q('SELECT * FROM ops.scrape_running($1, $2, $3::uuid)', [id, 'w-hb', c.lease_token]);
  assert.equal(run.rows[0].status, 'running');
  assert.equal((await q('SELECT * FROM ops.scrape_running($1, $2, $3::uuid)', [id, 'w-hb', '3f2504e0-4f89-41d3-9a0c-0305e82c3301'])).rows.length, 0);

  assert.equal((await q('SELECT ops.scrape_cancel($1, $2) AS o', [id, 'by test'])).rows[0].o, 'cancel_requested', 'a running job is asked to stop');
  const afterCancel = await hb(c.lease_token);
  assert.equal(afterCancel.held, true, 'the lease is still held');
  assert.equal(afterCancel.cancel_requested, true);
  assert.equal((await q('SELECT ops.scrape_holds($1, $2, $3::uuid) AS h', [id, 'w-hb', c.lease_token])).rows[0].h, true);
  // the worker stops and reports failure: the job ends cancelled, not error
  const done = await q('SELECT * FROM ops.scrape_complete($1, $2, $3::uuid, false, $4, NULL)', [id, 'w-hb', c.lease_token, 'cancelled while running']);
  assert.equal(done.rows[0].status, 'cancelled');
  assert.equal(done.rows[0].lease_token, null);
  assert.equal((await q('SELECT ops.scrape_holds($1, $2, $3::uuid) AS h', [id, 'w-hb', c.lease_token])).rows[0].h, false);
  assert.equal((await hb(c.lease_token)).held, false);
  await q(`DELETE FROM ops.worker_heartbeat WHERE worker = 'w-hb'`);
  await wipe();
});

test('cancel: pending at once, unknown is null, finished stays as it was', async () => {
  const { id } = await enqueue('copart');
  assert.equal((await q('SELECT ops.scrape_cancel($1, $2) AS o', [id, 'not needed'])).rows[0].o, 'cancelled');
  const r = await row(id);
  assert.equal(r.status, 'cancelled');
  assert.ok(r.finished_at);
  assert.equal((await q('SELECT ops.scrape_cancel($1, $2) AS o', [id, 'again'])).rows[0].o, 'cancelled');
  assert.equal((await q('SELECT ops.scrape_cancel($1, $2) AS o', [2147483000, 'x'])).rows[0].o, null);
  assert.equal(await claim('w-nobody', CAPS_PLAIN), null, 'a cancelled job is never claimed');
  await q(`DELETE FROM ops.worker_heartbeat WHERE worker = 'w-nobody'`);
  await wipe();
});

test('the reaper REQUEUES an expired lease while attempts remain, errors only after the last one, and the late worker is refused', async () => {
  const { id } = await enqueue('myauto');
  const expire = () => q(`UPDATE public.scrape_jobs SET lease_expires_at = now() - interval '1 minute' WHERE id = $1`, [id]);
  const reap = async () => (await q('SELECT * FROM ops.scrape_reap(45)')).rows.filter((r) => r.job_id === id);

  const c1 = await claim('w-dead', CAPS_PLAIN, 60);
  assert.equal(c1.id, id);
  assert.deepEqual(await reap(), [], 'a lease that has not expired is not reaped');
  await expire();
  const r1 = await reap();
  assert.equal(r1.length, 1);
  assert.equal(r1[0].outcome, 'requeued');
  assert.equal(r1[0].worker, 'w-dead');
  let r = await row(id);
  assert.equal(r.status, 'pending');
  assert.equal(r.attempts, 1, 'the attempt stays counted');
  assert.equal(r.worker_id, null);
  assert.equal(r.lease_token, null);
  assert.match(r.message, /lease expired, requeued \(attempt 1 of 3 used by w-dead\)/);

  // the dead worker comes back late: everything it holds is refused
  const late = await q('SELECT * FROM ops.scrape_complete($1, $2, $3::uuid, true, $4, $5::jsonb)', [id, 'w-dead', c1.lease_token, 'late', '{}']);
  assert.equal(late.rows.length, 0, 'a late complete changes nothing');
  assert.equal((await q('SELECT held FROM ops.scrape_heartbeat($1, $2, $3::uuid, 60)', [id, 'w-dead', c1.lease_token])).rows[0].held, false);

  // a second worker takes it over (attempt 2) and completes it ONCE
  const c2 = await claim('w-alive', CAPS_PLAIN, 60);
  assert.equal(c2.id, id);
  assert.equal(c2.attempts, 2);
  const ok = await q('SELECT * FROM ops.scrape_complete($1, $2, $3::uuid, true, $4, $5::jsonb)', [id, 'w-alive', c2.lease_token, 'ok', '{"n":1}']);
  assert.equal(ok.rows[0].status, 'success');
  const twice = await q('SELECT * FROM ops.scrape_complete($1, $2, $3::uuid, true, $4, $5::jsonb)', [id, 'w-alive', c2.lease_token, 'ok again', '{"n":2}']);
  assert.equal(twice.rows.length, 0, 'the second report of the same job is refused');
  assert.deepEqual((await row(id)).result, { n: 1 });
  assert.deepEqual(await reap(), [], 'a finished job is never reaped');

  // a job that always dies ends as an error after its last attempt
  const { id: id2 } = await enqueue('iaai');
  for (let attempt = 1; attempt <= 3; attempt++) {
    const c = await claim('w-doomed', CAPS_PLAIN, 60);
    assert.equal(c.id, id2);
    assert.equal(c.attempts, attempt);
    await q(`UPDATE public.scrape_jobs SET lease_expires_at = now() - interval '1 minute' WHERE id = $1`, [id2]);
    const out = (await q('SELECT * FROM ops.scrape_reap(45)')).rows.find((x) => x.job_id === id2);
    assert.equal(out.outcome, attempt < 3 ? 'requeued' : 'failed', `attempt ${attempt}`);
  }
  r = await row(id2);
  assert.equal(r.status, 'error');
  assert.match(r.message, /^lease expired after the last attempt \(3 of 3, last worker w-doomed\)/);
  assert.ok(r.finished_at);
  assert.equal(await claim('w-doomed', CAPS_PLAIN), null, 'nothing left to claim');
  const d = (await q('SELECT status, attempts, max_attempts FROM ops.v_jobs_detail WHERE public_id = $1', [`s${id2}`])).rows[0];
  assert.deepEqual(d, { status: 'failed', attempts: 3, max_attempts: 3 });
  await q(`DELETE FROM ops.worker_heartbeat WHERE worker IN ('w-dead', 'w-alive', 'w-doomed')`);
  await wipe();
});

test('the reaper leaves cancelled, finished and pending jobs alone, honours a cancel request, and judges old-style claims by age', async () => {
  const ins = (status) => q(`INSERT INTO public.scrape_jobs (source, requested_by, status, claimed_at) VALUES ('copart', $1, $2, now() - interval '3 hours') RETURNING id`, [TAG, status]);
  const cancelled = (await ins('cancelled')).rows[0].id;
  const success = (await ins('success')).rows[0].id;
  const error = (await ins('error')).rows[0].id;
  const pending = (await ins('pending')).rows[0].id;
  const oldClaim = (await ins('claimed')).rows[0].id; // claimed 3 hours ago by a worker that predates leases (no lease at all)
  const freshClaim = (await q(`INSERT INTO public.scrape_jobs (source, requested_by, status, claimed_at) VALUES ('iaai', $1, 'claimed', now() - interval '10 minutes') RETURNING id`, [TAG])).rows[0].id;
  const wantCancel = (await q(`INSERT INTO public.scrape_jobs (source, requested_by, status, claimed_at, lease_expires_at, cancel_requested, lease_token) VALUES ('myauto', $1, 'running', now(), now() - interval '1 minute', true, gen_random_uuid()) RETURNING id`, [TAG])).rows[0].id;
  const reaped = (await q('SELECT * FROM ops.scrape_reap(45)')).rows.filter((r) => [cancelled, success, error, pending, oldClaim, freshClaim, wantCancel].includes(r.job_id));
  assert.deepEqual(reaped.map((r) => [r.job_id, r.outcome]).sort((a, b) => a[0] - b[0]),
    [[oldClaim, 'requeued'], [wantCancel, 'cancelled']].sort((a, b) => a[0] - b[0]));
  assert.equal((await row(cancelled)).status, 'cancelled');
  assert.equal((await row(success)).status, 'success');
  assert.equal((await row(error)).status, 'error');
  assert.equal((await row(pending)).status, 'pending');
  assert.equal((await row(freshClaim)).status, 'claimed', 'a claim younger than 45 minutes without a lease is left alone');
  assert.equal((await row(oldClaim)).status, 'pending');
  assert.equal((await row(wantCancel)).status, 'cancelled');
  await wipe();
});

test('release: the job goes back without losing an attempt, only the holder can do it', async () => {
  const { id } = await enqueue('copart');
  const c = await claim('w-rel', CAPS_PLAIN, 60);
  assert.equal(c.attempts, 1);
  const rel = (token, worker = 'w-rel') => q('SELECT ops.scrape_release($1, $2, $3::uuid, $4) AS ok', [id, worker, token, 'cannot do this']).then((r) => r.rows[0].ok);
  assert.equal(await rel('3f2504e0-4f89-41d3-9a0c-0305e82c3301'), false, 'not the holder');
  assert.equal(await rel(c.lease_token), true);
  const r = await row(id);
  assert.equal(r.status, 'pending');
  assert.equal(r.attempts, 0, 'no attempt lost');
  assert.equal(r.worker_id, null);
  assert.match(r.message, /^released by w-rel: cannot do this/);
  assert.equal(await claim('w-rel', CAPS_PLAIN), null, 'it waits 5 seconds before anybody takes it again');
  assert.equal(await rel(c.lease_token), false, 'released twice is refused');
  await q(`UPDATE public.scrape_jobs SET run_after = now() WHERE id = $1`, [id]);
  assert.equal((await claim('w-rel2', CAPS_PLAIN)).id, id);
  await q(`DELETE FROM ops.worker_heartbeat WHERE worker IN ('w-rel', 'w-rel2')`);
  await wipe();
});

test('10 workers draining 40 pending jobs: every job is claimed exactly once', async () => {
  await q(`INSERT INTO public.scrape_jobs (source, requested_by, dedupe_key) SELECT 'myauto', $1, NULL FROM generate_series(1, 40)`, [TAG]);
  const workers = await Promise.all(Array.from({ length: 10 }, () => connectAs('vin_core', DB)));
  try {
    const got = await Promise.all(workers.map(async (c, i) => {
      const mine = [];
      for (;;) {
        const r = await c.query('SELECT id, attempts FROM ops.scrape_claim($1, $2::text[], 900)', [`w-par-${i}`, CAPS_PLAIN]);
        if (!r.rows.length) return mine;
        mine.push(r.rows[0]);
      }
    }));
    const all = got.flat();
    assert.equal(all.length, 40);
    assert.equal(new Set(all.map((x) => x.id)).size, 40, 'no job twice');
    assert.ok(all.every((x) => x.attempts === 1));
    assert.ok(got.filter((g) => g.length > 0).length >= 2, 'the work was shared');
  } finally {
    await Promise.all(workers.map((c) => c.end()));
    await q(`DELETE FROM ops.worker_heartbeat WHERE worker LIKE 'w-par-%'`);
    await wipe();
  }
});

test('ops.v_jobs_detail: one list, two origins, public ids, the old views untouched', async () => {
  const s = await enqueue('myauto');
  const p = await q(`SELECT job_id FROM ops.enqueue('p24.view', 'batch', '{}'::jsonb, 'p24:view:1', '{}'::text[], 0, 3, NULL, $1, NULL)`, [TAG]);
  try {
    const d = await q(`SELECT public_id, origin, kind, queue, status, requested_by, capabilities FROM ops.v_jobs_detail WHERE public_id IN ($1, $2) ORDER BY public_id`, [`s${s.id}`, `j${p.rows[0].job_id}`]);
    assert.deepEqual(d.rows.map((r) => [r.public_id[0], r.origin, r.kind, r.queue, r.status]),
      [['j', 'platform', 'p24.view', 'batch', 'queued'], ['s', 'scrape', 'scrape.myauto', 'scrape', 'queued']]);
    assert.deepEqual(d.rows.find((r) => r.origin === 'scrape').capabilities, ['scrape.myauto']);
    const cols = (await q(`SELECT column_name FROM information_schema.columns WHERE table_schema = 'ops' AND table_name = 'v_jobs' ORDER BY ordinal_position`)).rows.map((r) => r.column_name);
    assert.equal(cols.length, 20, 'ops.v_jobs keeps its 20 columns (0005 must stay re-executable)');
    const api = await q(`SELECT public_id FROM ops.v_jobs_api WHERE public_id = $1`, [`s${s.id}`]);
    assert.equal(api.rows.length, 1);
  } finally {
    await q(`DELETE FROM ops.job WHERE dedupe_key = 'p24:view:1'`);
    await wipe();
  }
});

test('privileges: the worker and API roles have no door to the scrape functions or the new tables', async () => {
  const models = await connectAs('vin_models', DB);
  const batch = await connectAs('vin_batch', DB);
  try {
    for (const c of [models, batch]) {
      assert.equal(await sqlstate(c.query(`SELECT * FROM ops.scrape_enqueue('copart', '{}'::jsonb, 'manual', 'x')`)), '42501');
      assert.equal(await sqlstate(c.query(`SELECT * FROM ops.scrape_claim('w', '{}'::text[], 60)`)), '42501');
      assert.equal(await sqlstate(c.query(`SELECT * FROM ops.scrape_reap(45)`)), '42501');
      assert.equal(await sqlstate(c.query(`SELECT 1 FROM ops.v_jobs_detail LIMIT 1`)), '42501');
      assert.equal(await sqlstate(c.query(`SELECT 1 FROM ops.pipeline_run LIMIT 1`)), '42501');
      assert.equal(await sqlstate(c.query(`SELECT 1 FROM ops.pipeline_step LIMIT 1`)), '42501');
      assert.equal(await sqlstate(c.query(`SELECT 1 FROM ops.scheduler_state LIMIT 1`)), '42501');
      assert.equal(await sqlstate(c.query(`SELECT lease_token FROM public.scrape_jobs LIMIT 1`)), '42501', 'the lease secret stays out of reach of the Python roles');
    }
  } finally {
    await models.end();
    await batch.end();
  }
});

test('contract jobs=1 is recorded and the ops contract was not raised', async () => {
  const r = await q(`SELECT name, version FROM ops.contract WHERE name IN ('ops', 'jobs', 'models') ORDER BY name`);
  assert.deepEqual(r.rows.map((x) => `${x.name}=${x.version}`), ['jobs=1', 'models=2', 'ops=2']);
});

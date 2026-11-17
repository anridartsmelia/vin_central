'use strict';
// The VIN report end to end through the whole door of a RUNNING stack (vin-report.md section 6). HOST ONLY.
//
//   STAGE_BASE=http://127.0.0.1:3101 COOKIE=vc_session_stage PG* (role vin_core, the STAGE database)   node src/reports/test/stage-e2e.js
//
// NO SPEND. Two throw-away users (@report-e2e.invalid; an expert and a second expert; random passwords in memory only; deleted at the
// end, with their reports). Runs, for the golden Camry 4T1BF1FK2EU336816:
//   1 every module, reuse only (no refresh)                                -> paid modules reuse or skip; free path runs
//   2 every module with every refresh ticked + confirm_spend               -> ONLY when EXPECT_NOT_CONFIGURED=1 (stage, keys blank):
//                                                                             the three paid modules must end not_configured
//   3 idempotent repeat of run 1 (200, reused, same id); 404 for the other expert; 400 confirm_required; list; estimate
// and asserts that spend_events did not grow. Nothing printed holds a password, token or cookie.
const crypto = require('crypto');
const { Client } = require('pg');
const bcrypt = require('bcryptjs');

const BASE = process.env.STAGE_BASE || 'http://127.0.0.1:3101';
const COOKIE = process.env.COOKIE || 'vc_session_stage';
const VIN = process.env.VIN || '4T1BF1FK2EU336816';
const NOT_CONFIGURED = process.env.EXPECT_NOT_CONFIGURED === '1';
const DOMAIN = '@report-e2e.invalid';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MODULES = ['facts.vehicle', 'facts.history', 'facts.nhtsa', 'collect.apiauctions', 'collect.carfax', 'collect.autohelperbot',
  'price.verdict', 'price.bid_limit', 'price.resale', 'price.new', 'price.auction', 'price.time_to_sell', 'price.profit', 'price.methods',
  'market.forward', 'market.trend', 'market.signals', 'market.listings', 'dealers.buyers', 'dealers.lots', 'ai.guarantee'];

let failures = 0;
const check = (cond, msg) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`); if (!cond) failures++; };

async function call(method, url, cookie, body) {
  const headers = { cookie: `${COOKIE}=${cookie}` };
  if (method !== 'GET') { headers['content-type'] = 'application/json'; headers['x-vc-csrf'] = '1'; }
  const r = await fetch(BASE + url, { method, headers, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json };
}

async function login(db, name, role) {
  const pw = crypto.randomBytes(18).toString('base64url');
  const email = `${name}${DOMAIN}`;
  await db.query('INSERT INTO users (email, password_hash, name, role, is_active) VALUES ($1, $2, $3, $4, true)', [email, bcrypt.hashSync(pw, 10), name, role]);
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: pw }) });
  const m = new RegExp(`${COOKIE}=([^;]+)`).exec(r.headers.get('set-cookie') || '');
  if (r.status !== 200 || !m) throw new Error(`login failed for ${name}: ${r.status}`);
  return { email, cookie: m[1] };
}

async function waitDone(id, cookie, maxMs = 600000) {
  const t0 = Date.now();
  let r;
  for (;;) {
    r = await call('GET', `/api/reports/${id}`, cookie);
    if (r.status !== 200 || !['queued', 'running'].includes(r.json.status) || Date.now() - t0 > maxMs) return { ...r, ms: Date.now() - t0 };
    await sleep(Date.now() - t0 < 30000 ? 2000 : 5000);
  }
}

function printModules(r) {
  for (const [id, s] of Object.entries(r.json.modules)) {
    console.log(`     ${id.padEnd(22)} ${String(s.status).padEnd(15)} ${String(s.reason ?? '').padEnd(22)} ${String(s.ms ?? '').padStart(6)} ms  data ${s.data_date ?? '-'}${s.stale ? ' (stale)' : ''}${s.reused ? ' reused' : ''} ${s.validation ?? ''}`);
  }
}

async function main() {
  // DATABASE_URL (the stage database, role vin_core) or the PG* variables
  const db = new Client({ connectionString: process.env.DATABASE_URL || undefined, application_name: 'report-e2e' });
  await db.connect();
  const cleanup = async () => {
    await db.query(`DELETE FROM ops.vin_report WHERE created_by LIKE '%${DOMAIN}'`).catch(() => undefined);
    await db.query(`DELETE FROM users WHERE email LIKE '%${DOMAIN}'`);
  };
  await cleanup();
  const [{ n: spendBefore }] = (await db.query('SELECT count(*)::int AS n FROM spend_events')).rows;
  try {
    const a = await login(db, 'report-e2e-a', 'expert');
    const b = await login(db, 'report-e2e-b', 'expert');

    // 1 reuse only, every module
    const body = { vin: VIN, modules: MODULES, repair_usd: 1500, refresh: { apiauctions: false, carfax: false, ai_guarantee: false }, confirm_spend: false, lang: 'en' };
    const c1 = await call('POST', '/api/reports', a.cookie, body);
    check(c1.status === 202 && c1.json.status === 'queued' && c1.json.reused === false, `POST /api/reports -> ${c1.status} queued`);
    // idempotency (section 2.6): the same request while the first is queued/running/done -> 200, same id (a PARTIAL report is not
    // reused, so "Run again (reuse only)" makes a new run)
    const c1b = await call('POST', '/api/reports', a.cookie, body);
    check(c1b.status === 200 && c1b.json.reused === true && c1b.json.id === c1.json.id, 'same request within 10 min while running -> 200 reused, same id');
    const r1 = await waitDone(c1.json.id, a.cookie);
    console.log(`  run 1 (reuse only) ended ${r1.json.status} in ${r1.ms} ms, spend ${r1.json.spend_cents}`);
    printModules(r1);
    check(['done', 'partial'].includes(r1.json.status), 'run 1 finished (done or partial)');
    check(r1.json.spend_cents === 0, 'run 1 spent nothing');
    check(r1.json.modules['facts.vehicle'].status === 'done', 'facts.vehicle done for the golden Camry');
    for (const m of ['collect.apiauctions', 'collect.carfax', 'ai.guarantee']) {
      check(['done', 'skipped'].includes(r1.json.modules[m].status) && r1.json.modules[m].cost_cents === 0, `${m} reused or skipped, no cost`);
    }
    check(r1.json.summary && typeof r1.json.summary === 'object', 'summary present');
    console.log(`  summary: ${JSON.stringify(r1.json.summary).slice(0, 600)}`);

    // 3 visibility, validation
    if (process.env.DUMP_FILE) require('fs').writeFileSync(process.env.DUMP_FILE, JSON.stringify(r1.json, null, 1), { mode: 0o600 });
    const other = await call('GET', `/api/reports/${c1.json.id}`, b.cookie);
    check(other.status === 404, 'another expert gets 404');
    const nc = await call('POST', '/api/reports', a.cookie, { ...body, refresh: { carfax: true } });
    check(nc.status === 400 && nc.json?.params?.reason === 'confirm_required', 'refresh without confirm -> 400 confirm_required');
    const bad = await call('POST', '/api/reports', a.cookie, { ...body, vin: 'X' });
    check(bad.status === 400 && bad.json?.params?.reason === 'invalid_vin', 'bad VIN -> 400 invalid_vin');
    const nocsrf = await fetch(`${BASE}/api/reports`, { method: 'POST', headers: { cookie: `${COOKIE}=${a.cookie}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    check(nocsrf.status === 403, 'POST without X-VC-Csrf -> 403');
    const est = await call('POST', '/api/reports/estimate', a.cookie, { ...body, refresh: { apiauctions: true, carfax: true, ai_guarantee: true } });
    check(est.status === 200, `estimate -> ${est.status}`);
    console.log(`  estimate: ${JSON.stringify(est.json)}`);
    const list = await call('GET', '/api/reports?mine=1', a.cookie);
    check(list.status === 200 && list.json.items.some((x) => x.id === c1.json.id), 'list holds the report');

    // 2 paid refresh on a stage with blank keys
    if (NOT_CONFIGURED) {
      const c2 = await call('POST', '/api/reports', a.cookie, { ...body, refresh: { apiauctions: true, carfax: true, ai_guarantee: true }, confirm_spend: true });
      check(c2.status === 202, `paid refresh run accepted (${c2.status})`);
      const r2 = await waitDone(c2.json.id, a.cookie);
      console.log(`  run 2 (refresh, blank keys) ended ${r2.json.status} in ${r2.ms} ms, spend ${r2.json.spend_cents}`);
      printModules(r2);
      for (const m of ['collect.apiauctions', 'collect.carfax', 'ai.guarantee']) {
        check(r2.json.modules[m].status === 'not_configured', `${m} not_configured on stage`);
      }
      // AutoHelperBot is not paid and never scraped by a report: not_configured where DEMO_PAID_OFF=true, else reuse or skip
      const ahb = r2.json.modules['collect.autohelperbot'];
      check(['not_configured', 'skipped', 'done'].includes(ahb.status) && ahb.cost_cents === 0, `collect.autohelperbot ${ahb.status} (${ahb.reason}), no scrape`);
      check(r2.json.spend_cents === 0, 'run 2 spent nothing');
    }
    const [{ n: spendAfter }] = (await db.query('SELECT count(*)::int AS n FROM spend_events')).rows;
    check(spendAfter === spendBefore, `no new spend_events row (${spendBefore} -> ${spendAfter})`);
  } finally {
    await cleanup();
    await db.end();
  }
  console.log(failures ? `${failures} FAILED` : 'ALL OK');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e.message); process.exit(2); });

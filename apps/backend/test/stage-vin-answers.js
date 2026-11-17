'use strict';
// PHASE 2 REVIEW: save the fold-in's /api/m/vin/{vin} answer for the 100 baseline VINs, through the whole door of the RUNNING stage stack (:3101),
// so that apps/models/tests/vin/answercmp.py can compare them with the OLD Oracle's own code run in-process. HOST ONLY, STAGE ONLY (tools/ci/p27/answers.sh).
//
//   STAGE_BASE=http://127.0.0.1:3101 OUT=<dir> BASELINE_TOOLS=<release>/tools/baseline PG* (role vin_core, stage database)   node test/stage-vin-answers.js
//
// One throw-away admin (@p2fix-answers.invalid, random password in memory only, deleted at the end). For each VIN two variants: `bare` (no repair figure) and `r1500`
// (repair=1500). The date is the server's own default (today UTC) because the Oracle has no as_of parameter. A 202 is followed the way the kit does (poll, repeat the
// request). Nothing printed holds a password, token or cookie.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const bcrypt = require('bcryptjs');

const BASE = process.env.STAGE_BASE || 'http://127.0.0.1:3101';
const OUT = process.env.OUT || '/tmp/p2fix-answers';
const BTOOLS = process.env.BASELINE_TOOLS || '';
const LIMIT = Number(process.env.LIMIT || 100000);
const COOKIE = 'vc_session_stage';
const DOMAIN = '@p2fix-answers.invalid';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, cookie) {
  const r = await fetch(BASE + url, { headers: { cookie: `${COOKIE}=${cookie}` }, redirect: 'manual' });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text, retry: Number(r.headers.get('retry-after') || 0) };
}

async function follow(url, cookie, maxMs = 240000) {
  const t0 = Date.now();
  let r = await get(url, cookie);
  while ((r.status === 202 || r.status === 429 || r.status === 503) && Date.now() - t0 < maxMs) {
    await sleep(Math.min(5000, Math.max(800, (r.json && r.json.poll_after_ms) || (r.retry || 2) * 1000)));
    r = await get(url, cookie);
  }
  return r;
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const db = new Client({ application_name: 'p2fix-answers' });
  await db.connect();
  await db.query(`DELETE FROM users WHERE email LIKE '%${DOMAIN}'`);
  const pw = crypto.randomBytes(18).toString('base64url');
  const email = `p2fix-answers${DOMAIN}`;
  await db.query('INSERT INTO users (email, password_hash, name, role, is_active) VALUES ($1, $2, $3, $4, true)', [email, bcrypt.hashSync(pw, 10), 'P2fix answers', 'admin']);
  try {
    const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: pw }) });
    const m = new RegExp(`${COOKIE}=([^;]+)`).exec(r.headers.get('set-cookie') || '');
    if (r.status !== 200 || !m) throw new Error(`login failed: ${r.status}`);
    const cookie = m[1];
    const vins = fs.readFileSync(path.join(BTOOLS, 'vins100.txt'), 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).slice(0, LIMIT);
    const index = [];
    let n = 0;
    for (const vin of vins) {
      for (const [variant, q] of [['bare', ''], ['r1500', '&repair=1500']]) {
        const t0 = Date.now();
        const a = await follow(`/api/m/vin/${vin}?lang=en${q}`, cookie);
        fs.writeFileSync(path.join(OUT, `${vin}.${variant}.json`), a.text);
        index.push({ vin, variant, status: a.status, ms: Date.now() - t0 });
      }
      n++;
      if (n % 10 === 0) console.log(`${n} of ${vins.length} VINs saved`);
    }
    fs.writeFileSync(path.join(OUT, '_index.json'), JSON.stringify(index, null, 1));
    const bad = index.filter((x) => x.status !== 200 && x.status !== 404 && x.status !== 422);
    console.log(`saved ${index.length} answers; statuses: ${JSON.stringify(index.reduce((o, x) => { o[x.status] = (o[x.status] || 0) + 1; return o; }, {}))}`);
    if (bad.length) { console.log(`FAIL: ${bad.length} answer(s) were not 200/404/422`); process.exitCode = 1; }
  } finally {
    await db.query(`DELETE FROM users WHERE email LIKE '%${DOMAIN}'`).catch(() => undefined);
    await db.end().catch(() => undefined);
  }
}
main().catch((e) => { console.log(`FAIL: ${e && e.stack ? e.stack : e}`); process.exit(1); });

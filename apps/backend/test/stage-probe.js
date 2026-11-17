'use strict';
// stage-probe.js: ask the RUNNING stage API a few questions as a throw-away user of a chosen role, and print status, selected headers and the start of the
// body. HOST ONLY, STAGE DATABASE ONLY (see tools/ci/p22/probe.sh, which supplies the connection through the environment).
//   ROLE=admin node test/stage-probe.js /api/m/lab/meta /api/health/platform ...
// The user (@p22i-probe.invalid) and its random password exist only for the run. Nothing printed holds a password, token or cookie.
const crypto = require('crypto');
const { Client } = require('pg');
const bcrypt = require('bcryptjs');

const BASE = process.env.STAGE_BASE || 'http://127.0.0.1:3101';
const ROLE = process.env.ROLE || 'expert';
const MAX = Number(process.env.MAX || 700);
const EMAIL = `p22i-probe-${ROLE}@p22i-probe.invalid`;

async function main() {
  const db = new Client({ application_name: 'p22i-probe' });
  await db.connect();
  const pw = crypto.randomBytes(18).toString('base64url');
  await db.query("DELETE FROM users WHERE email LIKE '%@p22i-probe.invalid'");
  await db.query('INSERT INTO users (email, password_hash, name, role, is_active) VALUES ($1, $2, $3, $4, true)', [EMAIL, bcrypt.hashSync(pw, 10), 'probe', ROLE]);
  try {
    const l = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: EMAIL, password: pw }) });
    const m = /vc_session_stage=([^;]+)/.exec(l.headers.get('set-cookie') || '');
    if (!m) throw new Error(`login failed: ${l.status}`);
    const jar = { cookie: `vc_session_stage=${m[1]}` };
    for (const p of process.argv.slice(2)) {
      const t0 = Date.now();
      const r = await fetch(BASE + p, { headers: jar, redirect: 'manual' });
      const text = await r.text();
      const h = ['x-served-from', 'x-snapshot-set-id', 'x-as-of', 'retry-after', 'location', 'content-type'].map((k) => (r.headers.get(k) ? `${k}=${r.headers.get(k)}` : '')).filter(Boolean).join(' ');
      console.log(`== GET ${p} -> ${r.status} in ${Date.now() - t0} ms  ${h}`);
      console.log(text.slice(0, MAX));
    }
  } finally {
    await db.query("DELETE FROM users WHERE email LIKE '%@p22i-probe.invalid'");
    await db.end();
  }
}
main().catch((e) => { console.error(`probe crashed: ${e.message}`); process.exit(2); });

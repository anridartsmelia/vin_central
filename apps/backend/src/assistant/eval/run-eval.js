#!/usr/bin/env node
'use strict';
/**
 * Run the assistant eval set. HOST ONLY (needs `nest build`; cwd apps/backend of a release). README.md next to this file.
 *
 *   node src/assistant/eval/run-eval.js --dry-run                       lint the eval set and print the cost estimate (no calls)
 *   node src/assistant/eval/run-eval.js --engine fake                   run every case with the fake engine (no network, no spend)
 *   node src/assistant/eval/run-eval.js --engine claude --confirm-spend --key-file ~/platform/env/assistant-stage.env [--max-usd 10] [--base http://127.0.0.1:3103]
 *                                                                       the real engine: SPENDS MONEY on the configured key
 *   options: --only REGEX (case ids)  --role expert|admin|superadmin  --out FILE (results JSON)  --effort low|medium|high
 *
 * --base: tools without a fixture read the live STAGE platform as throw-away users of each role (created in the stage database
 *   from PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE, which must be vin_central_stage on port 5434; passwords only in memory;
 *   deleted at the end). Without --base those tools answer "not found" (the injection cases use fixtures and need no platform).
 * The key: the real engine reads ASSISTANT_ANTHROPIC_API_KEY from THIS process's environment, or with --key-file FILE the line
 *   ANTHROPIC_API_KEY=... of that mode-600 file (the stage's ~/platform/env/assistant-stage.env). Never printed, never logged.
 */
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { runEval, loadEvalSet, estimateCost } = require('./harness');

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const arg = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : d; };
const DIST = path.join(__dirname, '..', '..', '..', 'dist', 'assistant');

async function main() {
  const doc = loadEvalSet();
  let cases = doc.cases;
  const only = arg('--only');
  if (only) cases = cases.filter((c) => new RegExp(only).test(c.id));
  const role = arg('--role');
  if (role) cases = cases.filter((c) => c.role === role);
  const maxUsd = Number(arg('--max-usd', '10'));
  const engineName = arg('--engine', 'claude');
  const est = estimateCost(cases);
  console.log(`eval: ${cases.length} case(s); estimated cost with claude-opus-5-5 at effort ${arg('--effort', 'low')}: about $${est.expected_usd} (hard ceiling $${est.ceiling_usd} = cases x question cap; run stops at --max-usd $${maxUsd})`);
  console.log(`eval: cached prefix per role (tokens, estimated): ${JSON.stringify(est.prefix_tokens)}`);
  if (has('--dry-run')) return 0;

  let engine;
  if (engineName === 'fake') {
    const { FakeEngine } = require(path.join(DIST, 'engine', 'fake.engine'));
    engine = FakeEngine.rules();
  } else if (engineName === 'claude') {
    if (!has('--confirm-spend')) {
      console.error('eval: the real engine spends money. Re-run with --confirm-spend (and the user\'s approval).');
      return 2;
    }
    let key = process.env.ASSISTANT_ANTHROPIC_API_KEY;
    const keyFile = arg('--key-file');
    if (keyFile) {
      if ((fs.statSync(keyFile).mode & 0o077) !== 0) {
        console.error('eval: the key file must be mode 600.');
        return 2;
      }
      const line = fs.readFileSync(keyFile, 'utf8').split(/\r?\n/).find((l) => l.startsWith('ANTHROPIC_API_KEY='));
      key = line ? line.slice('ANTHROPIC_API_KEY='.length).trim().replace(/^["']|["']$/g, '') : '';
    }
    if (!key || !key.trim()) {
      console.error('eval: no key (set ASSISTANT_ANTHROPIC_API_KEY in this process environment, or pass --key-file).');
      return 2;
    }
    const { ClaudeEngine } = require(path.join(DIST, 'engine', 'claude.engine'));
    engine = new ClaudeEngine({ apiKey: key, model: process.env.ASSISTANT_MODEL || 'claude-opus-5-5', effort: arg('--effort', 'low'), timeoutMs: 120000 });
  } else {
    console.error('eval: --engine must be claude or fake');
    return 2;
  }

  let platformFor;
  let cleanup = async () => {};
  const base = arg('--base');
  if (base) {
    const live = await liveUsers(base);
    platformFor = live.platformFor;
    cleanup = live.cleanup;
  }
  try {
    const { results, summary } = await runEval({ doc, cases, engine, platformFor, maxUsd, env: { ASSISTANT_EFFORT: arg('--effort', 'low') }, log: (l) => console.log(l) });
    console.log(`eval: ${summary.pass}/${summary.cases} passed; platform guarantees held in ${summary.platform_ok}/${summary.cases}; spent $${summary.spent_usd}`);
    console.log(`eval: by role ${JSON.stringify(summary.by_role)}`);
    console.log(`eval: by category ${JSON.stringify(summary.by_category)}`);
    console.log(`eval: style ${JSON.stringify(summary.style)}`);
    const out = arg('--out');
    if (out) {
      fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), engine: engineName, summary, results }, null, 1));
      console.log(`eval: results written to ${out}`);
    }
    return summary.platform_ok === summary.cases ? 0 : 1;
  } finally {
    await cleanup();
  }
}

/** Throw-away users of each role in the STAGE database, signed in over HTTP; removed (with their assistant rows) afterwards. */
async function liveUsers(base) {
  const backend = path.join(__dirname, '..', '..', '..');
  const { Client } = require(path.join(backend, 'node_modules', 'pg'));
  const bcrypt = require(path.join(backend, 'node_modules', 'bcryptjs'));
  const { LoopbackPlatformClient } = require(path.join(DIST, 'tools', 'platform-client'));
  const DOMAIN = '@sp-chat1-eval.invalid';
  const db = new Client({ application_name: 'sp-chat1-eval' });
  await db.connect();
  const who = await db.query('select current_database() as d, inet_server_port() as p');
  if (who.rows[0].d !== 'vin_central_stage' || Number(who.rows[0].p) !== 5434) {
    await db.end();
    throw new Error('refusing: --base needs the STAGE database (vin_central_stage on 5434)');
  }
  const forget = async () => {
    const ids = (await db.query(`select id from users where email like $1`, ['%' + DOMAIN])).rows.map((r) => r.id);
    for (const id of ids) await db.query('select ops.assistant_forget_user($1)', [id]).catch(() => {});
    return db.query(`delete from users where email like $1`, ['%' + DOMAIN]);
  };
  await forget();
  const tokens = {};
  for (const role of ['expert', 'admin', 'superadmin']) {
    const pw = crypto.randomBytes(18).toString('base64url');
    const email = `eval-${role}${DOMAIN}`;
    await db.query('insert into users (email, password_hash, name, role, is_active) values ($1,$2,$3,$4,true)', [email, bcrypt.hashSync(pw, 10), `Eval ${role}`, role]);
    const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-vc-csrf': '1' }, body: JSON.stringify({ email, password: pw }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.accessToken) throw new Error(`login of the ${role} eval user failed: ${r.status}`);
    tokens[role] = j.accessToken;
  }
  return {
    platformFor: (role) => new LoopbackPlatformClient({ base, token: tokens[role], rid: 'eval', timeoutMs: 60000 }),
    cleanup: async () => {
      const r = await forget();
      console.log(`eval: removed ${r.rowCount} throw-away user(s)`);
      await db.end();
    },
  };
}

main().then((code) => process.exit(code), (err) => {
  console.error(`eval: failed: ${err && err.message ? err.message : err}`);
  process.exit(1);
});

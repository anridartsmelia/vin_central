'use strict';
// Throw-away users for the web foundation's checks against the REAL stage API (tools/ci/P2.9.sh step 9). HOST ONLY, STAGE DATABASE ONLY.
//
//   P22_CTX=<backend build context>  PGHOST PGPORT PGUSER PGDATABASE PGPASSWORD  node e2e/real-door/seed.cjs seed <creds.json>
//                                                                                 node e2e/real-door/seed.cjs disable|enable <email>
//                                                                                 node e2e/real-door/seed.cjs cleanup
//
// Same method as the auth end-to-end test (auth/test/stage-e2e.js): rows in `users` with the reserved domain @p29-e2e.invalid, random
// passwords generated here and written ONLY to the mode-600 creds file the caller names (the caller deletes it), removed again by `cleanup`
// (also run at the start of `seed`, in case an earlier run died). The connection settings are in this process's environment, never on a
// command line. Nothing here prints a password, a hash, a token or a connection string.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const CTX = process.env.P22_CTX;
if (!CTX) { console.error('P22_CTX (the stage API build context, with pg and bcryptjs) is not set'); process.exit(2); }
const need = (m) => require(path.join(CTX, 'node_modules', m));
const { Client } = need('pg');
const bcrypt = need('bcryptjs');

const DOMAIN = '@p29-e2e.invalid';
const ROLES = [['expert', 'expert'], ['admin', 'admin'], ['root', 'superadmin']];

async function main() {
  const [cmd, arg] = process.argv.slice(2);
  const db = new Client({ application_name: 'p29-e2e' });
  await db.connect();
  try {
    // the stage database and nothing else
    const who = await db.query('select current_database() as d, inet_server_port() as p');
    if (who.rows[0].d !== 'vin_central_stage' || Number(who.rows[0].p) !== 5434) {
      console.error(`refusing: connected to ${who.rows[0].d} on port ${who.rows[0].p}, not vin_central_stage on 5434`);
      process.exit(3);
    }
    const cleanup = () => db.query(`delete from users where email like '%${DOMAIN}'`);
    if (cmd === 'cleanup') { const r = await cleanup(); console.log(`removed ${r.rowCount} throw-away user(s)`); }
    else if (cmd === 'seed') {
      if (!arg) { console.error('seed needs a creds file path'); process.exit(2); }
      await cleanup();
      const out = {};
      for (const [name, role] of ROLES) {
        const pw = crypto.randomBytes(18).toString('base64url');
        const email = `p29-${name}${DOMAIN}`;
        await db.query('insert into users (email, password_hash, name, role, is_active) values ($1, $2, $3, $4, true)',
          [email, bcrypt.hashSync(pw, 10), name === 'root' ? null : `P29 ${name}`, role]);
        out[name] = { email, password: pw, role };
      }
      fs.writeFileSync(arg, JSON.stringify(out), { mode: 0o600 });
      fs.chmodSync(arg, 0o600);
      console.log(`seeded ${ROLES.length} throw-away users (${ROLES.map((r) => r[0]).join(', ')}); credentials in ${arg} (mode 600)`);
    } else if (cmd === 'disable' || cmd === 'enable') {
      if (!arg || !arg.endsWith(DOMAIN)) { console.error(`refusing: ${cmd} only touches ${DOMAIN} users`); process.exit(2); }
      const r = await db.query('update users set is_active = $1 where email = $2', [cmd === 'enable', arg]);
      console.log(`${cmd}d ${r.rowCount} user(s)`);
    } else { console.error('usage: seed <creds.json> | disable <email> | enable <email> | cleanup'); process.exit(2); }
  } finally { await db.end(); }
}
main().catch((e) => { console.error(String(e && e.message ? e.message : e)); process.exit(1); });

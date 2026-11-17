/* tools/demo/test-user.js - a THROW-AWAY login for the demo smoke test (copied into each frozen release as api/test-user.js).
 *
 *   DATABASE_URL=... node test-user.js create <email> <role> <outfile>   creates the user with a random password; writes EMAIL= and PASSWORD= to <outfile> (mode 600)
 *   DATABASE_URL=... node test-user.js delete <email>                    deletes that user (only addresses ending in @demo-smoke.invalid)
 * Never prints a password, a hash or the connection string. The database must be vin_central_demo.
 */
'use strict';
const fs = require('fs');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { Client } = require('pg');

const [cmd, email, role, out] = process.argv.slice(2);
if (!email || !/^[a-z0-9._-]+@demo-smoke\.invalid$/.test(email)) { console.error('test-user: the email must end in @demo-smoke.invalid'); process.exit(2); }

(async () => {
  const db = new Client({ connectionString: process.env.DATABASE_URL, application_name: 'demo-test-user' });
  await db.connect();
  const { rows } = await db.query('select current_database() as d');
  if (rows[0].d !== 'vin_central_demo') { console.error('test-user: refusing, not the demo database'); process.exit(2); }
  if (cmd === 'create') {
    if (!['expert', 'admin', 'superadmin'].includes(role) || !out) { console.error('test-user: create <email> <expert|admin|superadmin> <outfile>'); process.exit(2); }
    const pw = crypto.randomBytes(18).toString('base64url');
    const hash = await bcrypt.hash(pw, 10);
    await db.query(
      `insert into users (email, password_hash, name, role, is_active) values ($1, $2, 'demo smoke test', $3, true)
       on conflict (email) do update set password_hash = excluded.password_hash, role = excluded.role, is_active = true`,
      [email, hash, role]);
    const fd = fs.openSync(out, 'w', 0o600);
    fs.writeSync(fd, `EMAIL=${email}\nPASSWORD=${pw}\n`);
    fs.closeSync(fd);
    fs.chmodSync(out, 0o600);
    console.log(`test-user: ${email} (${role}) ready; credentials in ${out}`);
  } else if (cmd === 'delete') {
    const r = await db.query('delete from users where lower(email) = lower($1)', [email]);
    console.log(`test-user: deleted ${r.rowCount} row(s) for ${email}`);
  } else {
    console.error('test-user: create|delete'); process.exit(2);
  }
  await db.end();
})().catch((e) => { console.error(`test-user: ${e && e.code ? e.code : ''} ${e && e.message ? e.message.replace(/postgres(ql)?:\/\/\S+/g, '***') : e}`); process.exit(1); });

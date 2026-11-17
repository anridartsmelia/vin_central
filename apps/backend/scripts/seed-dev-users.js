/**
 * Create (or reset) the local development logins.
 *
 * Why this file exists: the demo accounts in a development database were once
 * made by hand through the admin screen, so their passwords were never written
 * down anywhere. A seed that lives in the repo is the fix.
 *
 * What changed: this script used to carry one fixed password for three
 * accounts and refuse only on the database host name. That password was
 * committed, and the three accounts ended up in the shared host database, where
 * one of them was in daily use. Now:
 *
 *   - it runs only when APP_ENV=local is set explicitly;
 *   - it refuses on the GPU host and on anything that looks like a service host
 *     (see isServiceHost below), whatever the database address says;
 *   - the password is NOT in this file. It is generated at random on every run
 *     (or taken from DEV_SEED_PASSWORD) and written to a mode-600 file in your
 *     home directory. The script prints the path of that file, never the value.
 *
 *   APP_ENV=local node scripts/seed-dev-users.js
 *
 * One account per role, so every permission path can be exercised:
 *
 *   dev.superadmin@local.test   superadmin   everything, including deleting users
 *   dev.admin@local.test        admin        everything except DELETING users
 *   dev.expert@local.test       expert       assessment work only; 403 on /api/users
 *
 * All three share the generated password.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { Client } = require('pg');

const USERS = [
  { email: 'dev.superadmin@local.test', name: 'Dev Superadmin', role: 'superadmin' },
  { email: 'dev.admin@local.test',      name: 'Dev Admin',      role: 'admin' },
  { email: 'dev.expert@local.test',     name: 'Dev Expert',     role: 'expert' },
];

function refuse(why) {
  console.error(
    `Refusing to run: ${why}\n` +
    `This script creates logins that are meant for a developer's own machine.\n` +
    `They must never exist in a database that other people or other machines can reach.`);
  process.exit(1);
}

// 1. An explicit opt-in. Silence is not consent.
if (process.env.APP_ENV !== 'local') {
  refuse(`APP_ENV is "${process.env.APP_ENV || ''}", not "local". Run it as: APP_ENV=local node scripts/seed-dev-users.js`);
}

// 2. Not on a host. Any one of these marks a machine that runs services for
//    other people: the platform's own directory layout, a platform role marker,
//    a production runtime, or an ssh login (a developer's machine is not
//    something you reach by ssh to run a seed).
function isServiceHost() {
  const home = os.homedir();
  if (process.env.VIN_PLATFORM_ROLE) return 'VIN_PLATFORM_ROLE is set';
  if (process.env.NODE_ENV === 'production') return 'NODE_ENV is production';
  if (process.env.SSH_CONNECTION || process.env.SSH_TTY) return 'this is an ssh session';
  for (const marker of ['platform/env', 'start_all.sh', 'watchdog.sh', 'pgdata']) {
    if (fs.existsSync(path.join(home, marker))) return `${path.join(home, marker)} exists (this is the GPU host)`;
  }
  return null;
}
const hostReason = isServiceHost();
if (hostReason) refuse(`this machine is a service host: ${hostReason}.`);

// 3. The database must be local. Read the same connection the app reads
//    (DATABASE_URL), falling back to the older DB_* variables.
require('dotenv').config();
const LOCAL = ['localhost', '127.0.0.1', '::1', '[::1]'];
let cfg;
if (process.env.DATABASE_URL) {
  let u;
  try { u = new URL(process.env.DATABASE_URL); } catch { refuse('DATABASE_URL is not a valid URL.'); }
  // A socket path in ?host= would bypass the host check, so any query host is refused.
  if (u.searchParams.get('host') || u.searchParams.get('hostaddr')) refuse('DATABASE_URL names its host in the query string.');
  cfg = { connectionString: process.env.DATABASE_URL };
  var dbHost = u.hostname;
} else {
  cfg = {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 5432),
    database: process.env.DB_NAME || 'vin_central',
    user: process.env.DB_USER || 'vin',
    password: process.env.DB_PASSWORD || undefined,
  };
  var dbHost = cfg.host;
}
if (!LOCAL.includes(dbHost)) {
  refuse(`the database host is "${dbHost}", not a local database.`);
}

// 4. The password: from the caller, or random. Never a constant in this file.
const given = process.env.DEV_SEED_PASSWORD;
if (given !== undefined && given.length < 12) refuse('DEV_SEED_PASSWORD must be at least 12 characters.');
const password = given || crypto.randomBytes(18).toString('base64url');
const outFile = process.env.DEV_SEED_PASSWORD_FILE || path.join(os.homedir(), '.vin-dev-seed-password');

(async () => {
  const db = new Client(cfg);
  await db.connect();
  const hash = await bcrypt.hash(password, 10);
  for (const u of USERS) {
    // Upsert, so re-running resets a forgotten password instead of erroring.
    const { rowCount } = await db.query(
      `INSERT INTO users (email, password_hash, name, role, is_active, created_at, updated_at)
       VALUES ($1, $2, $3, $4, true, now(), now())
       ON CONFLICT (email) DO UPDATE
         SET password_hash = EXCLUDED.password_hash,
             name          = EXCLUDED.name,
             role          = EXCLUDED.role,
             is_active     = true,
             updated_at    = now()`,
      [u.email, hash, u.name, u.role]);
    console.log(`  ${rowCount ? 'ok  ' : 'skip'} ${u.role.padEnd(10)} ${u.email}`);
  }
  const { rows } = await db.query(
    `SELECT role, count(*)::int AS n FROM users WHERE is_active GROUP BY role ORDER BY role`);
  console.log('\nactive users now:', rows.map(r => `${r.role} ${r.n}`).join(', '));
  await db.end();

  // Mode 600 from the first byte (the mode option applies at creation; the chmod
  // covers a file that already existed with a looser mode).
  fs.writeFileSync(outFile, `${password}\n`, { mode: 0o600 });
  fs.chmodSync(outFile, 0o600);
  console.log(`password for all three is in ${outFile} (mode 600); it is not printed.`);
})().catch(e => { console.error(e.message); process.exit(1); });

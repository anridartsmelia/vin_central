#!/usr/bin/env node
/**
 * tools/hygiene/presenter-logins.js (decision D2)
 *
 * Gives the two demo accounts a fresh RANDOM password that only the presenters know, so the shared
 * development logins can be deactivated without taking the demo away from anyone.
 *
 *   admin@demo.com    role admin
 *   expert@demo.com   role expert
 *
 * The passwords are generated here (crypto.randomBytes) and written to ONE mode-600 file on the host that
 * the user reads. This script never prints a password, a hash or a connection string. If an account does
 * not exist yet it is created; an existing account keeps its role and name and only gets the new password
 * and is_active = true.
 *
 * Runs on the GPU host, from a folder whose node_modules holds bcryptjs and pg:
 *
 *   export PATH=~/envs/apps/bin:$PATH
 *   cd ~/platform/scratch/api-build
 *   PGHOST=/tmp PGPORT=5432 PGUSER=vin PGDATABASE=vin_central \
 *     node ~/platform/tools/hygiene/presenter-logins.js            # DRY RUN: says what it would do, writes nothing
 *   ... node ~/platform/tools/hygiene/presenter-logins.js --apply   # does it
 *   ... node ~/platform/tools/hygiene/presenter-logins.js --rollback --apply   # puts the previous hashes back
 *
 * The connection comes from the standard PG* environment variables (the live cluster trusts the local socket,
 * so no password is involved; a scratch cluster may also set PGPASSWORD in the environment).
 *
 * Files (all mode 600, written atomically):
 *   --out   FILE  the new credentials   default ~/platform/env/presenter-logins.env
 *   --prior FILE  the hashes they replaced, for rollback   default ~/platform/rollback/presenter-logins.prior.tsv
 *
 * Existing browser sessions of these two accounts stay valid until their token expires (12 h by default):
 * changing a password does not revoke a signed token. Only rotating JWT_SECRET does, and that logs everyone out.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { Client } = require('pg');

const ACCOUNTS = [
  { key: 'ADMIN',  email: 'admin@demo.com',  name: 'Demo Admin',  role: 'admin' },
  { key: 'EXPERT', email: 'expert@demo.com', name: 'Demo Expert', role: 'expert' },
];

function arg(name, dflt) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
}
const has = (f) => process.argv.includes(f);
const APPLY = has('--apply');
const ROLLBACK = has('--rollback');
const OUT = arg('--out', path.join(os.homedir(), 'platform', 'env', 'presenter-logins.env'));
const PRIOR = arg('--prior', path.join(os.homedir(), 'platform', 'rollback', 'presenter-logins.prior.tsv'));

function writePrivate(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try { fs.writeSync(fd, text); } finally { fs.closeSync(fd); }
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
}

async function main() {
  const db = new Client();           // PGHOST/PGPORT/PGUSER/PGDATABASE/PGPASSWORD from the environment
  await db.connect();
  await db.query('BEGIN');
  try {
    if (ROLLBACK) {
      if (!fs.existsSync(PRIOR)) throw new Error(`no prior file at ${PRIOR}; nothing to roll back`);
      const rows = fs.readFileSync(PRIOR, 'utf8').split('\n').filter(Boolean).map((l) => l.split('\t'));
      for (const [email, hash, active, existed] of rows) {
        if (existed === '1') {
          console.log(`  ${APPLY ? 'restore' : 'would restore'} previous password hash and is_active=${active}  ${email}`);
          if (APPLY) await db.query(
            'UPDATE users SET password_hash=$2, is_active=$3, updated_at=now() WHERE lower(email)=lower($1)',
            [email, hash, active === 't']);
        } else {
          console.log(`  ${APPLY ? 'deactivate' : 'would deactivate'} ${email} (it did not exist before; deactivated, not deleted)`);
          if (APPLY) await db.query('UPDATE users SET is_active=false, updated_at=now() WHERE lower(email)=lower($1)', [email]);
        }
      }
      await db.query(APPLY ? 'COMMIT' : 'ROLLBACK');
      if (APPLY) {
        // Keep the file (it is the only copy of the old hashes) but move it out of the way so a later apply works.
        fs.renameSync(PRIOR, `${PRIOR}.rolled-back-${new Date().toISOString().replace(/[:.]/g, '')}`);
      }
      console.log(APPLY ? 'rolled back.' : 'dry run: nothing changed. Add --apply to roll back.');
      return;
    }

    // A second --apply would overwrite the saved ORIGINAL hashes with the already-reset ones and make a
    // rollback impossible. Refuse until the first set has been rolled back or moved aside on purpose.
    if (APPLY && fs.existsSync(PRIOR)) {
      throw new Error(`${PRIOR} already exists: presenter logins were already applied. Roll back first (--rollback --apply) or move the file aside.`);
    }
    const prior = [];
    const creds = [];
    for (const a of ACCOUNTS) {
      const found = await db.query(
        'SELECT id, role, is_active, password_hash FROM users WHERE lower(email)=lower($1)', [a.email]);
      const row = found.rows[0];
      prior.push([a.email, row ? row.password_hash : '', row ? (row.is_active ? 't' : 'f') : 'f', row ? '1' : '0'].join('\t'));
      const password = crypto.randomBytes(18).toString('base64url');
      creds.push({ a, password });
      console.log(`  ${APPLY ? (row ? 'reset  ' : 'create ') : (row ? 'would reset  ' : 'would create ')} ${a.role.padEnd(6)} ${a.email}` +
        (row ? `  (existing id ${row.id}, role ${row.role}, active ${row.is_active})` : ''));
      if (!APPLY) continue;
      const hash = await bcrypt.hash(password, 10);
      if (row) {
        await db.query('UPDATE users SET password_hash=$2, is_active=true, updated_at=now() WHERE id=$1', [row.id, hash]);
      } else {
        await db.query(
          `INSERT INTO users (email, password_hash, name, role, is_active, created_at, updated_at)
           VALUES ($1,$2,$3,$4,true,now(),now())`, [a.email, hash, a.name, a.role]);
      }
    }
    if (!APPLY) {
      await db.query('ROLLBACK');
      console.log('dry run: nothing changed and nothing written. Add --apply to do it.');
      return;
    }
    // Write the rollback file and the credentials BEFORE the commit: if either write fails the database
    // change is rolled back and nobody is locked out of an account with a password nobody knows.
    writePrivate(PRIOR, prior.join('\n') + '\n');
    const lines = [
      '# Presenter logins (D2). Mode 600. Read it yourself; nobody else has seen these values.',
      `# Written ${new Date().toISOString()} by tools/hygiene/presenter-logins.js`,
    ];
    for (const { a, password } of creds) {
      lines.push(`PRESENTER_${a.key}_EMAIL=${a.email}`, `PRESENTER_${a.key}_PASSWORD=${password}`);
    }
    writePrivate(OUT, lines.join('\n') + '\n');
    await db.query('COMMIT');
    console.log(`credentials written to ${OUT} (mode 600); previous hashes saved to ${PRIOR} (mode 600). No value was printed.`);
  } catch (e) {
    await db.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    await db.end();
  }
}

main().catch((e) => { console.error(`presenter-logins: ${e.message}`); process.exit(1); });

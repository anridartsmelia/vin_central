#!/usr/bin/env node
'use strict';
// Append a credentials line for edge-guard. The password is read from STDIN (never argv, never echoed):
//   printf '%s' "$PW" | node hash-password.js <username> <credentials-file>
// The file is created mode 600. An existing line for the same user is replaced.
const fs = require('fs'), crypto = require('crypto');
const [user, file] = process.argv.slice(2);
if (!user || !file || /[:\s]/.test(user)) { console.error('usage: printf %s "$PW" | node hash-password.js <user> <file>'); process.exit(2); }
let pw = ''; process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (pw += d)).on('end', () => {
  pw = pw.replace(/\r?\n$/, ''); if (pw.length < 12) { console.error('password must be at least 12 characters'); process.exit(2); }
  const N = 16384, r = 8, p = 1, salt = crypto.randomBytes(16), h = crypto.scryptSync(pw, salt, 32, { N, r, p, maxmem: 256 * N * r });
  const line = user + ':scrypt$' + N + '$' + r + '$' + p + '$' + salt.toString('base64') + '$' + h.toString('base64');
  const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter((l) => l && !l.startsWith(user + ':')) : [];
  fs.writeFileSync(file, old.concat(line).join('\n') + '\n', { mode: 0o600 }); fs.chmodSync(file, 0o600);
  console.log('wrote user ' + user + ' to ' + file + ' (mode 600)');
});

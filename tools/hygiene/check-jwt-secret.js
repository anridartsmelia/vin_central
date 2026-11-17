#!/usr/bin/env node
'use strict';
// tools/hygiene/check-jwt-secret.js - would the NEW API build accept the JWT_SECRET it will find? (review; HOST ONLY.)
// The new build refuses to boot when JWT_SECRET is missing, blank or the old published default. If the live API were killed first and
// the new one then refused, the demo would stay down. This runs the new build's OWN check (requireJwtSecret from the staged dist) on
// the value the API would actually see, BEFORE anything is stopped. It prints a verdict and a length CLASS only, never the value.
//
//   node check-jwt-secret.js [--env FILE] [--pid PID|none] [--build DIR]
//     --env    the API's .env (default ~/VIN-Intelligence-Platform-Docs/apps/backend/.env)
//     --pid    the running API's pid, whose process environment takes priority over .env as ConfigModule does (default: the pid
//              listening on :3001; "none" to ignore the process)
//     --build  the staged build (default ~/platform/scratch/api-build)
// Exit 0 = the new build would boot with this secret, 1 = it would refuse, 2 = could not check.
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const home = os.homedir();
const envFile = arg('--env', path.join(home, 'VIN-Intelligence-Platform-Docs/apps/backend/.env'));
const build = arg('--build', path.join(home, 'platform/scratch/api-build'));
let pid = arg('--pid', '');
if (!pid) { try { pid = (cp.execSync("ss -ltnpH | awk '$4 ~ /:3001$/' | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2", { encoding: 'utf8' }) || '').trim(); } catch (e) { pid = ''; } }
let dotenv, strat;
try { dotenv = require(path.join(build, 'node_modules/dotenv')); strat = require(path.join(build, 'dist/auth/jwt.strategy.js')); }
catch (e) { console.log('check-jwt-secret: cannot load the staged build at ' + build + ': ' + e.message.split('\n')[0]); process.exit(2); }
let value, source = 'none';
if (pid && pid !== 'none') {
  try {
    for (const kv of fs.readFileSync('/proc/' + pid + '/environ', 'latin1').split('\0')) if (kv.startsWith('JWT_SECRET=')) { value = kv.slice(11); source = 'process environment of pid ' + pid; }
  } catch (e) { console.log('check-jwt-secret: note: cannot read /proc/' + pid + '/environ (' + e.code + '); using .env only'); }
}
if (value === undefined) {
  try { const parsed = dotenv.parse(fs.readFileSync(envFile)); if ('JWT_SECRET' in parsed) { value = parsed.JWT_SECRET; source = '.env file ' + envFile; } else source = '.env file ' + envFile + ' (no JWT_SECRET line)'; }
  catch (e) { console.log('check-jwt-secret: cannot read ' + envFile + ': ' + e.code); process.exit(2); }
}
const warned = []; const origWarn = console.warn;
let verdict = 0, why = '';
try {
  // the check logs a warning through Nest's Logger for short secrets; capture stderr output instead of printing it
  const w = process.stderr.write.bind(process.stderr); process.stderr.write = (s) => { warned.push(String(s)); return true; };
  try { strat.requireJwtSecret({ get: (k) => (k === 'JWT_SECRET' ? value : undefined) }); } finally { process.stderr.write = w; }
} catch (e) { verdict = 1; why = e.message.split('.')[0]; }
const len = typeof value === 'string' ? value.trim().length : 0;
const cls = len === 0 ? 'empty or absent' : len < 32 ? 'under 32 characters (accepted with a warning)' : '32 characters or more';
console.log('check-jwt-secret: source: ' + source + '; length class: ' + cls);
console.log(verdict === 0 ? 'check-jwt-secret: PASS: the new build would boot with this JWT_SECRET' : 'check-jwt-secret: FAIL: the new build would REFUSE to start (' + why + '). Do not start the window; fix it first (set-env-secret.sh, which logs everyone out).');
process.exit(verdict);

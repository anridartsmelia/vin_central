#!/usr/bin/env node
'use strict';
// Edge-guard acceptance test. Runs ONLY on the host, ONLY on spare stage-range ports (3179-3181, 3189).
//   EG_TEST_PASSWORD_FILE=<mode-600 file with a random test password> node test.js
// Prints PASS/FAIL per check and 'ALL OK' or 'FAILED n'. Never prints the password.
const http = require('http'), net = require('net'), fs = require('fs'), os = require('os'), path = require('path'), { spawn, execFileSync } = require('child_process');
const { SIZE, sha, block } = require('./test-data.js');
const G = 3180, UP = 3181, G2 = 3179, G3 = 3178, DEAD = 3189, here = __dirname, USER = 'stage-tester';
if (!process.env.EG_TEST_PASSWORD_FILE) { console.error('EG_TEST_PASSWORD_FILE required'); process.exit(2); }
const PW = fs.readFileSync(process.env.EG_TEST_PASSWORD_FILE, 'utf8').trim();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eg-test-')), creds = path.join(tmp, 'creds'), kids = [];
const basic = (u, p) => 'Basic ' + Buffer.from(u + ':' + p).toString('base64');
let bad = 0; const check = (name, ok, info) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : '')); if (!ok) bad++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function req(port, p, o = {}) { // -> {status, headers, body:Buffer, ms}
  return new Promise((ok, no) => { const t0 = Date.now();
    const r = http.request({ host: '127.0.0.1', port, path: p, method: o.method || 'GET', headers: o.headers || {}, agent: false }, (res) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(c), ms: Date.now() - t0 })); });
    r.on('error', no); if (o.body) r.end(o.body); else r.end(); });
}
function start(name, file, env) { const out = fs.openSync(path.join(tmp, name + '.log'), 'a'); const c = spawn(process.execPath, [path.join(here, file)], { env: { ...process.env, ...env }, stdio: ['ignore', out, out] }); kids.push(c); return c; }
const listening = (port) => new Promise((ok) => { const t = setInterval(() => { const s = net.connect(port, '127.0.0.1', () => { s.destroy(); clearInterval(t); ok(true); }); s.on('error', () => {}); }, 100); setTimeout(() => { clearInterval(t); ok(false); }, 15000); });
const inUse = (port) => new Promise((ok) => { const s = net.connect(port, '127.0.0.1', () => { s.destroy(); ok(true); }); s.on('error', () => ok(false)); });
function wsOpen(port, headers, payload) { // raw WebSocket-style Upgrade; resolves {status, seen, echo}
  return new Promise((ok) => { const s = net.connect(port, '127.0.0.1'); let buf = ''; let done = false;
    const fin = (v) => { if (!done) { done = true; s.destroy(); ok(v); } };
    s.on('connect', () => s.write('GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: Upgrade\r\nUpgrade: echo\r\n' + headers + '\r\n'));
    s.on('data', (d) => { buf += d.toString('latin1'); const m = /^HTTP\/1.1 (\d+)/.exec(buf); if (!m) return;
      if (m[1] !== '101') return fin({ status: +m[1] });
      const i = buf.indexOf('\r\n\r\n'); if (i < 0) return;
      if (!s.sent) { s.sent = 1; s.write('MARK-' + payload); }
      if (buf.slice(i + 4).includes('MARK-' + payload)) fin({ status: 101, seen: (/X-Seen-Auth: (\S+)/i.exec(buf) || [])[1], echo: true }); });
    s.on('error', () => fin({ status: 0 })); s.on('close', () => fin({ status: 0 })); setTimeout(() => fin({ status: -1 }), 5000); });
}
(async () => {
  for (const p of [G, UP, G2, G3, DEAD]) if (await inUse(p)) { console.error('port ' + p + ' is in use; refusing to run'); process.exit(2); }
  execFileSync(process.execPath, [path.join(here, 'hash-password.js'), USER, creds], { input: PW });
  check('credentials file is mode 600 and holds a scrypt hash, not the password', (fs.statSync(creds).mode & 0o777) === 0o600 && /scrypt\$/.test(fs.readFileSync(creds, 'utf8')) && !fs.readFileSync(creds, 'utf8').includes(PW));
  start('upstream', 'test-upstream.js', { UP_PORT: String(UP) });
  const guard = start('guard', 'edge-guard.js', { VIN_PLATFORM_ROLE: 'edge-guard', EDGE_LISTEN_PORT: String(G), EDGE_UPSTREAM_PORT: String(UP), EDGE_CREDENTIALS_FILE: creds, EDGE_REALM: 'stage test' });
  check('upstream and guard listen', (await listening(UP)) && (await listening(G)));
  const role = fs.readFileSync('/proc/' + guard.pid + '/environ', 'latin1').split('\0').includes('VIN_PLATFORM_ROLE=edge-guard'); check('guard process carries VIN_PLATFORM_ROLE=edge-guard in /proc/<pid>/environ', role);
  const ok = basic(USER, PW);

  let r = await req(G, '/__edge-guard/health'); check('health endpoint open', r.status === 200);
  r = await req(G, '/echo'); check('no credentials -> 401 + WWW-Authenticate', r.status === 401 && /^Basic realm=/.test(r.headers['www-authenticate'] || ''), 'status=' + r.status);
  r = await req(G, '/big'); check('no credentials -> 401 on the big route too (no body leaked)', r.status === 401 && r.body.length < 100);
  r = await req(G, '/echo', { headers: { Authorization: basic(USER, PW + 'x') } }); check('wrong password -> 401', r.status === 401);
  r = await req(G, '/echo', { headers: { Authorization: basic('nobody', PW) } }); check('unknown user -> 401', r.status === 401);
  r = await req(G, '/echo', { headers: { Authorization: 'Basic %%%notbase64' } }); check('malformed Basic -> 401', r.status === 401);
  r = await req(G, '/echo', { headers: { Authorization: 'Bearer abc' } }); check('Bearer alone (no cookie) -> 401', r.status === 401);
  r = await req(G, '/echo?x=1', { headers: { Authorization: ok, Cookie: 'app_sess=keepme; eg_session=junk', 'X-Custom': 'v' } });
  const echo = r.status === 200 ? JSON.parse(r.body) : {};
  check('correct credentials -> 200 from upstream', r.status === 200 && echo.url === '/echo?x=1');
  check('Basic credentials are NOT forwarded upstream', !echo.headers || !('authorization' in echo.headers));
  check('app cookie kept, eg_session stripped, custom header kept, x-forwarded-for set', echo.headers && echo.headers.cookie === 'app_sess=keepme' && echo.headers['x-custom'] === 'v' && /127\.0\.0\.1/.test(echo.headers['x-forwarded-for'] || ''));
  const sc = [].concat(r.headers['set-cookie'] || []); const eg = sc.find((c) => c.startsWith('eg_session='));
  check('upstream Set-Cookie preserved and eg_session cookie issued HttpOnly SameSite=Strict', sc.some((c) => c.startsWith('app_pref=1')) && !!eg && /HttpOnly/.test(eg) && /SameSite=Strict/.test(eg));
  const cookie = (eg || '').split(';')[0];
  r = await req(G, '/echo', { headers: { Cookie: cookie, Authorization: 'Bearer app-token-123' } }); const e2 = r.status === 200 ? JSON.parse(r.body) : {};
  check('cookie + app Bearer -> 200; upstream sees the Bearer, not our cookie', r.status === 200 && e2.headers.authorization === 'Bearer app-token-123' && !(e2.headers.cookie || '').includes('eg_session'));
  r = await req(G, '/echo', { headers: { Cookie: cookie.slice(0, -2) + 'AA' } }); check('tampered cookie -> 401', r.status === 401);
  r = await req(G, '/echo', { headers: { Cookie: 'eg_session=1.' + cookie.split('.').slice(1).join('.') } }); check('expired/forged expiry cookie -> 401', r.status === 401);

  r = await req(G, '/big', { headers: { Authorization: ok } });
  check('5 MB response with content-length: full size and sha256 identical', r.status === 200 && r.body.length === SIZE && sha(r.body) === sha(block), r.body.length + ' bytes in ' + r.ms + ' ms');
  r = await req(G, '/chunked', { headers: { Authorization: ok } });
  check('5 MB chunked response: full size and sha256 identical', r.status === 200 && r.body.length === SIZE && sha(r.body) === sha(block) && /chunked/.test(r.headers['transfer-encoding'] || ''), r.body.length + ' bytes in ' + r.ms + ' ms');
  r = await req(G, '/upload', { method: 'POST', headers: { Authorization: ok, 'Content-Length': SIZE }, body: block });
  const up = r.status === 200 ? JSON.parse(r.body) : {}; check('5 MB request body upload arrives intact', up.bytes === SIZE && up.sha256 === sha(block));
  r = await req(G, '/nothing', { headers: { Authorization: ok } }); check('upstream 404 passed through', r.status === 404);

  // client abort stops the upstream transfer
  await new Promise((done) => { const c = http.request({ host: '127.0.0.1', port: G, path: '/slow', headers: { Authorization: ok }, agent: false }, (res) => { let n = 0; res.on('data', (d) => { n += d.length; if (n > 100000) { c.destroy(); done(); } }); }); c.on('error', () => {}); c.end(); });
  await sleep(500); r = await req(UP, '/stats'); const st = JSON.parse(r.body); check('client abort mid-stream closes the upstream transfer', st.slowOpen === 1 && st.slowClosed === 1, JSON.stringify(st));

  let w = await wsOpen(G, '', 'a'); check('WebSocket upgrade without credentials -> 401', w.status === 401, 'status=' + w.status);
  w = await wsOpen(G, 'Authorization: ' + ok + '\r\n', 'b'); check('WebSocket upgrade with credentials -> 101, echo works, Basic not forwarded', w.status === 101 && w.echo === true && w.seen === 'none', JSON.stringify(w));

  // upstream down -> 502
  start('guard2', 'edge-guard.js', { VIN_PLATFORM_ROLE: 'edge-guard', EDGE_LISTEN_PORT: String(G2), EDGE_UPSTREAM_PORT: String(DEAD), EDGE_CREDENTIALS_FILE: creds }); await listening(G2);
  r = await req(G2, '/x', { headers: { Authorization: ok } }); check('upstream down -> 502, not a hang', r.status === 502);

  // startup refusals (exit code 2, before any bind)
  const refuse = (name, env) => new Promise((done) => { const c = spawn(process.execPath, [path.join(here, 'edge-guard.js')], { env: { PATH: process.env.PATH, ...env }, stdio: 'ignore' }); c.on('exit', (code) => { check(name, code === 2, 'exit=' + code); done(); }); });
  await refuse('refuses a live listen port without CUTOVER=1', { EDGE_LISTEN_PORT: '5190', EDGE_UPSTREAM_PORT: String(UP), EDGE_CREDENTIALS_FILE: creds });
  const wide = path.join(tmp, 'wide'); fs.writeFileSync(wide, fs.readFileSync(creds), { mode: 0o644 }); fs.chmodSync(wide, 0o644);
  await refuse('refuses a group/world-readable credentials file', { EDGE_LISTEN_PORT: '3178', EDGE_UPSTREAM_PORT: String(UP), EDGE_CREDENTIALS_FILE: wide });
  await refuse('refuses listen port == upstream port', { EDGE_LISTEN_PORT: '3178', EDGE_UPSTREAM_PORT: '3178', EDGE_CREDENTIALS_FILE: creds });
  const logs = fs.readFileSync(path.join(tmp, 'guard.log'), 'utf8');
  check('guard log has requests but never the password or Authorization values', /GET \/echo 200/.test(logs) && !logs.includes(PW) && !logs.includes(Buffer.from(USER + ':' + PW).toString('base64')) && !/Bearer app-token/.test(logs));

  // CSRF: browser-borne cross-origin requests that change something, and cross-origin upgrades, are refused
  r = await req(G, '/echo', { method: 'POST', headers: { Authorization: ok, 'Sec-Fetch-Site': 'cross-site' }, body: 'x' }); check('CSRF: POST with valid credentials and Sec-Fetch-Site: cross-site -> 403', r.status === 403, 'status=' + r.status);
  r = await req(G, '/echo', { method: 'POST', headers: { Authorization: ok, 'Sec-Fetch-Site': 'same-site' }, body: 'x' }); check('CSRF: POST from another origin of the same site (Sec-Fetch-Site: same-site, e.g. another local port) -> 403', r.status === 403, 'status=' + r.status);
  r = await req(G, '/echo', { method: 'POST', headers: { Authorization: ok, Origin: 'http://evil.example' }, body: 'x' }); check('CSRF: POST with a foreign Origin -> 403', r.status === 403, 'status=' + r.status);
  r = await req(G, '/echo', { method: 'POST', headers: { Cookie: cookie, Origin: 'null' }, body: 'x' }); check('CSRF: POST with the session cookie and Origin: null -> 403', r.status === 403, 'status=' + r.status);
  r = await req(G, '/echo', { method: 'DELETE', headers: { Cookie: cookie, 'Sec-Fetch-Site': 'cross-site' } }); check('CSRF: DELETE with the session cookie, cross-site -> 403', r.status === 403, 'status=' + r.status);
  r = await req(G, '/echo', { method: 'POST', headers: { Authorization: ok, Origin: 'http://127.0.0.1:' + G, 'Sec-Fetch-Site': 'same-origin' }, body: 'x' }); check('CSRF: same-origin POST (Origin equals Host) -> 200', r.status === 200, 'status=' + r.status);
  r = await req(G, '/echo', { method: 'POST', headers: { Authorization: ok }, body: 'x' }); check('CSRF: POST without Origin or Sec-Fetch headers (a script, not a browser) -> 200', r.status === 200, 'status=' + r.status);
  r = await req(G, '/echo', { headers: { Authorization: ok, 'Sec-Fetch-Site': 'cross-site' } }); check('CSRF: a cross-site GET (a link, an image) is still allowed -> 200', r.status === 200, 'status=' + r.status);
  w = await wsOpen(G, 'Authorization: ' + ok + '\r\nOrigin: http://evil.example\r\n', 'd'); check('CSRF: WebSocket upgrade from a foreign Origin with valid credentials -> 403, not 101', w.status === 403, 'status=' + w.status);
  w = await wsOpen(G, 'Authorization: ' + ok + '\r\nOrigin: http://127.0.0.1\r\n', 'e'); check('CSRF: WebSocket upgrade from the guard\'s own origin -> 101', w.status === 101, 'status=' + w.status);
  const g3 = start('guard3', 'edge-guard.js', { VIN_PLATFORM_ROLE: 'edge-guard', EDGE_LISTEN_PORT: String(G3), EDGE_UPSTREAM_PORT: String(UP), EDGE_CREDENTIALS_FILE: creds, EDGE_ALLOWED_ORIGINS: 'http://trusted.example' }); await listening(G3);
  r = await req(G3, '/echo', { method: 'POST', headers: { Authorization: ok, Origin: 'http://trusted.example', 'Sec-Fetch-Site': 'cross-site' }, body: 'x' }); check('CSRF: an origin listed in EDGE_ALLOWED_ORIGINS is accepted', r.status === 200, 'status=' + r.status);
  r = await req(G3, '/echo', { method: 'POST', headers: { Authorization: ok, Origin: 'http://evil.example' }, body: 'x' }); check('CSRF: an origin NOT in the list is still refused on that instance', r.status === 403, 'status=' + r.status);

  // Revocation: removing a user or changing a password takes effect within about a second, without a restart
  const PW2 = PW + '-second', hp = (u, pw) => execFileSync(process.execPath, [path.join(here, 'hash-password.js'), u, creds], { input: pw });
  hp('second-user', PW2);
  await sleep(1300);
  const ok2 = basic('second-user', PW2);
  r = await req(G, '/echo', { headers: { Authorization: ok } }); const cA = ([].concat(r.headers['set-cookie'] || []).find((c) => c.startsWith('eg_session=')) || '').split(';')[0];
  r = await req(G, '/echo', { headers: { Authorization: ok2 } }); const cB = ([].concat(r.headers['set-cookie'] || []).find((c) => c.startsWith('eg_session=')) || '').split(';')[0];
  check('revocation setup: both users get a session cookie that names them', !!cA && !!cB && cA !== cB);
  r = await req(G, '/echo', { headers: { Cookie: cA } }); const rA = r.status; r = await req(G, '/echo', { headers: { Cookie: cB } }); check('revocation setup: both cookies work', rA === 200 && r.status === 200);
  fs.writeFileSync(creds, fs.readFileSync(creds, 'utf8').split('\n').filter((l) => l && !l.startsWith(USER + ':')).join('\n') + '\n', { mode: 0o600 });
  await sleep(1300);
  r = await req(G, '/echo', { headers: { Cookie: cA } }); check('revocation: the removed user\'s session cookie stops working within a second', r.status === 401, 'status=' + r.status);
  r = await req(G, '/echo', { headers: { Authorization: ok } }); check('revocation: the removed user\'s Basic header (cached for 5 min before) stops working at once', r.status === 401, 'status=' + r.status);
  r = await req(G, '/echo', { headers: { Cookie: cB } }); check('revocation: another user\'s cookie is unaffected', r.status === 200, 'status=' + r.status);
  hp('second-user', PW + '-changed');
  await sleep(1300);
  r = await req(G, '/echo', { headers: { Cookie: cB } }); check('revocation: a password change invalidates that user\'s old cookie', r.status === 401, 'status=' + r.status);
  r = await req(G, '/echo', { headers: { Authorization: ok2 } }); check('revocation: and the old password (cached Basic) is refused', r.status === 401, 'status=' + r.status);
  r = await req(G, '/echo', { headers: { Authorization: basic('second-user', PW + '-changed') } }); check('revocation: the new password works', r.status === 200, 'status=' + r.status);
  hp(USER, PW); await sleep(1300);
  r = await req(G, '/echo', { headers: { Authorization: ok } }); check('revocation: a user added back to the file works again', r.status === 200, 'status=' + r.status);

  // last: failed-attempt throttle (locks 127.0.0.1 on this instance for 60 s)
  let codes = []; for (let i = 0; i < 12; i++) codes.push((await req(G, '/echo', { headers: { Authorization: basic(USER, 'wrong-' + i) } })).status);
  check('bad Basic attempts are 401 until 10 failures per minute, then 429 (throttle)', codes[0] === 401 && codes[11] === 429 && !codes.includes(200), codes.join(','));
  r = await req(G, '/echo', { headers: { Authorization: ok } }); check('throttled IP is also refused with the right password (lockout, 429)', r.status === 429);
  w = await wsOpen(G, 'Authorization: ' + ok + '\r\n', 'c'); check('throttled IP is refused on WebSocket upgrade too (429, not 101)', w.status === 429, 'status=' + w.status);
  fs.writeFileSync(path.join(tmp, 'tmpdir.txt'), tmp);
  for (const k of kids) try { k.kill('SIGTERM'); } catch (e) { /* gone */ }
  await sleep(300); fs.rmSync(tmp, { recursive: true, force: true });
  console.log(bad ? 'FAILED ' + bad : 'ALL OK'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('test crashed:', e.message); for (const k of kids) try { k.kill(); } catch (x) { /* */ } process.exit(3); });

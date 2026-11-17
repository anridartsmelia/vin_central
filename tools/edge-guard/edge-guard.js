#!/usr/bin/env node
'use strict';
// edge-guard: HTTP Basic in front of ONE loopback port. No dependencies (Node >= 18).
// One instance = one listener port forwarding to one upstream loopback port.
//
//   VIN_PLATFORM_ROLE=edge-guard EDGE_LISTEN_PORT=3180 EDGE_UPSTREAM_PORT=3181 \
//     EDGE_CREDENTIALS_FILE=~/platform/env/edge-guard.creds node edge-guard.js
//
// Env: EDGE_LISTEN_PORT, EDGE_UPSTREAM_PORT (required); EDGE_LISTEN_HOST (default 127.0.0.1);
//      EDGE_CREDENTIALS_FILE (required, mode 0600, lines "user:scrypt$N$r$p$salt$hash", see hash-password.js);
//      EDGE_REALM; CUTOVER=1 is required to listen on a live port (3001 5190 5173 5180 8099 8110 8600 5432).
// Basic credentials are consumed here and never forwarded. After one good Basic, an HttpOnly cookie
// (eg_session, signed with a per-process random key) is accepted too, so an app that sends its own
// "Authorization: Bearer" on every fetch is not locked out; that cookie is stripped before forwarding.
const http = require('http'), net = require('net'), fs = require('fs'), crypto = require('crypto');
const env = process.env, LIVE = [3001, 5190, 5173, 5180, 8099, 8110, 8600, 5432];
const LPORT = +env.EDGE_LISTEN_PORT, UPORT = +env.EDGE_UPSTREAM_PORT, LHOST = env.EDGE_LISTEN_HOST || '127.0.0.1';
const CREDS = (env.EDGE_CREDENTIALS_FILE || '').replace(/^~(?=\/)/, env.HOME || '~'), REALM = env.EDGE_REALM || 'restricted';
const die = (m) => { console.error('edge-guard: ' + m); process.exit(2); };
if (!(LPORT > 0 && UPORT > 0)) die('EDGE_LISTEN_PORT and EDGE_UPSTREAM_PORT are required');
if (LPORT === UPORT) die('listen and upstream port are the same');
if (LIVE.includes(LPORT) && env.CUTOVER !== '1') die('refusing to listen on live port ' + LPORT + ' (CUTOVER=1 needed; plan decision D5)');
if (!CREDS) die('EDGE_CREDENTIALS_FILE is required');
if (fs.statSync(CREDS).mode & 0o077) die('credentials file must be mode 600');

let users = new Map(), loadedAt = 0, mtime = 0;
const okCache = new Map(); // sha256(Basic header) -> {exp ms, user}; emptied whenever the credentials file changes
const fpOf = (e) => crypto.createHash('sha256').update(e.hash).update(e.salt).digest('hex').slice(0, 12); // changes with the password
function loadUsers(initial) {
  const st = fs.statSync(CREDS); if (st.mtimeMs === mtime && st.size === size) return; mtime = st.mtimeMs; size = st.size;
  const m = new Map();
  for (const line of fs.readFileSync(CREDS, 'utf8').split('\n')) {
    const i = line.indexOf(':'); if (!line.trim() || line[0] === '#' || i < 1) continue;
    const p = line.slice(i + 1).trim().split('$'); // scrypt N r p salt hash
    if (p[0] === 'scrypt' && p.length === 6) m.set(line.slice(0, i), { N: +p[1], r: +p[2], p: +p[3], salt: Buffer.from(p[4], 'base64'), hash: Buffer.from(p[5], 'base64') });
  }
  if (!m.size) { if (initial) die('no usable credentials in file'); throw new Error('no usable credentials'); } users = m;
  okCache.clear(); // a removed user or a changed password must stop working at once, not after the 5 minute cache
}
let size = -1;
loadUsers(true);
// Look at the credentials file at most once a second, on EVERY request (not only on a Basic cache miss), so that removing a user
// or changing a password takes effect within a second for Basic, for cookies and for new WebSocket upgrades.
function refresh() { if (Date.now() - loadedAt > 1000) { loadedAt = Date.now(); try { loadUsers(); } catch (e) { /* unreadable or empty file: keep the old set */ } } }
const DUMMY = { N: 16384, r: 8, p: 1, salt: crypto.randomBytes(16), hash: crypto.randomBytes(32) };
const scrypt = (pw, e) => new Promise((ok, no) => crypto.scrypt(pw, e.salt, e.hash.length, { N: e.N, r: e.r, p: e.p, maxmem: 256 * e.N * e.r }, (er, k) => er ? no(er) : ok(k)));
const KEY = crypto.randomBytes(32), SESSION_S = 8 * 3600;
// Session cookie: eg_session=<expiry ms>.<user, base64url>.<password fingerprint>.<HMAC of the first three>. It is accepted only while
// that user still exists with that same password, so removing a user or changing a password revokes their cookies (within a second)
// without restarting the guard; the per-process key still logs everyone out on a restart.
const sign = (body) => crypto.createHmac('sha256', KEY).update(body).digest('base64url');
function mkCookie(user) { const e = users.get(user); if (!e) return ''; const body = (Date.now() + SESSION_S * 1000) + '.' + Buffer.from(user).toString('base64url') + '.' + fpOf(e); return body + '.' + sign(body); }
const cookieOf = (h) => /(?:^|;\s*)eg_session=(\d+)\.([\w-]+)\.([0-9a-f]{12})\.([\w-]+)/.exec(h || '');
function cookieUser(h) { // -> the user name for a valid, unexpired cookie of a user that still exists with the same password; else ''
  const m = cookieOf(h); if (!m || +m[1] < Date.now()) return '';
  const a = Buffer.from(m[4]), b = Buffer.from(sign(m[1] + '.' + m[2] + '.' + m[3])); if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return '';
  const user = Buffer.from(m[2], 'base64url').toString('utf8'), e = users.get(user); return e && fpOf(e) === m[3] ? user : '';
}
async function basicUser(h) { // the user name for a well-formed Basic header whose password verifies, else '' (constant work for unknown users)
  const m = /^Basic\s+([A-Za-z0-9+/=]+)$/.exec(h || ''); if (!m) return '';
  const s = Buffer.from(m[1], 'base64').toString('utf8'), i = s.indexOf(':'); if (i < 0) return '';
  const ck = crypto.createHash('sha256').update(h).digest('hex'), c = okCache.get(ck); if (c && c.exp > Date.now() && users.has(c.user)) return c.user;
  const user = s.slice(0, i), u = users.get(user), e = u || DUMMY, k = await scrypt(s.slice(i + 1), e);
  const good = k.length === e.hash.length && crypto.timingSafeEqual(k, e.hash) && !!u;
  if (good) { okCache.set(ck, { exp: Date.now() + 300000, user }); if (okCache.size > 500) okCache.delete(okCache.keys().next().value); }
  return good ? user : '';
}
const fails = new Map(); // ip -> {n, t}: 10 bad tries per minute then 429
const throttled = (ip) => { const f = fails.get(ip); return !!f && Date.now() - f.t < 60000 && f.n >= 10; };
const failed = (ip) => { const f = fails.get(ip); fails.set(ip, f && Date.now() - f.t < 60000 ? { n: f.n + 1, t: f.t } : { n: 1, t: Date.now() }); if (fails.size > 2000) fails.clear(); };
async function check(req) { // -> 'cookie' | 'basic' | 'throttled' | false; sets req.egUser for the first two
  refresh();
  const ip = req.socket.remoteAddress; if (throttled(ip)) return 'throttled';
  let u = cookieUser(req.headers.cookie); if (u) { req.egUser = u; return 'cookie'; }
  u = await basicUser(req.headers.authorization); if (u) { req.egUser = u; return 'basic'; }
  if (req.headers.authorization && /^Basic/i.test(req.headers.authorization)) failed(ip); return false;
}
// CSRF. A browser sends cached Basic credentials and SameSite=Strict cookies to this port from any page of the same SITE (another
// local port, for instance), and WebSocket upgrades carry them too. So requests that can change something (anything but GET, HEAD,
// OPTIONS) and every upgrade are refused when the browser says they come from another origin: Sec-Fetch-Site other than same-origin
// or none, or an Origin whose host differs from the Host header. A client that sends neither header (curl, a script) is not a
// browser-borne request and still needs credentials. EDGE_ALLOWED_ORIGINS="http://a:1,http://b:2" lists deliberate exceptions.
const OK_ORIGINS = new Set((env.EDGE_ALLOWED_ORIGINS || '').split(',').map((x) => x.trim()).filter(Boolean));
function crossSite(req) {
  const m = req.method, safe = m === 'GET' || m === 'HEAD' || m === 'OPTIONS';
  if (safe && !req.headers.upgrade) return false;
  const origin = req.headers.origin; if (origin && OK_ORIGINS.has(origin)) return false;
  const sfs = req.headers['sec-fetch-site']; if (sfs && sfs !== 'same-origin' && sfs !== 'none') return true;
  if (origin) { if (origin === 'null') return true; try { return new URL(origin).host !== req.headers.host; } catch (e) { return true; } }
  return false;
}
const HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']);
function cleanHeaders(req, keepUpgrade) { // drop our credentials, keep the app's own Bearer and cookies
  const h = {}; const raw = req.rawHeaders;
  for (let i = 0; i < raw.length; i += 2) {
    const k = raw[i].toLowerCase(), v = raw[i + 1];
    if (HOP.has(k) && !(keepUpgrade && (k === 'connection' || k === 'upgrade'))) continue;
    if (k === 'authorization' && /^Basic\s/i.test(v)) continue;
    if (k === 'cookie') { const c = v.split(/;\s*/).filter((x) => !x.startsWith('eg_session=')).join('; '); if (c) h[k] = c; continue; }
    h[k] = h[k] ? [].concat(h[k], v) : v;
  }
  const ip = req.socket.remoteAddress; h['x-forwarded-for'] = (h['x-forwarded-for'] ? h['x-forwarded-for'] + ', ' : '') + ip; return h;
}
const log = (req, status, extra) => console.log(new Date().toISOString(), req.socket.remoteAddress, req.method, (req.url || '').split('?')[0], status, extra || '');
const deny = (res, req, why) => { const t = why === 'throttled';
  res.writeHead(t ? 429 : 401, { 'WWW-Authenticate': 'Basic realm="' + REALM + '", charset="UTF-8"', 'Content-Type': 'text/plain', 'Cache-Control': 'no-store', ...(t ? { 'Retry-After': '60' } : {}) });
  res.end(t ? 'too many failed attempts\n' : 'authentication required\n'); log(req, t ? 429 : 401, 'auth'); };

const server = http.createServer(async (req, res) => {
  if (crossSite(req)) { res.writeHead(403, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); res.end('cross-origin request refused\n'); return log(req, 403, 'csrf'); }
  if (req.url === '/__edge-guard/health') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok\n'); }
  req.pause(); let who; try { who = await check(req); } catch (e) { who = false; }
  if (who !== 'cookie' && who !== 'basic') return deny(res, req, who === false ? '' : 'throttled');
  const up = http.request({ host: '127.0.0.1', port: UPORT, method: req.method, path: req.url, headers: cleanHeaders(req) }, (ur) => {
    const h = { ...ur.headers };
    const sess = who === 'basic' ? mkCookie(req.egUser) : '';
    if (sess) h['set-cookie'] = [].concat(h['set-cookie'] || [], 'eg_session=' + sess + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + SESSION_S);
    res.writeHead(ur.statusCode, ur.statusMessage, h); ur.pipe(res); ur.on('end', () => log(req, ur.statusCode, who));
  });
  up.on('error', (e) => { if (!res.headersSent) { res.writeHead(502, { 'Content-Type': 'text/plain' }); res.end('upstream unavailable\n'); } else res.destroy(); log(req, 502, e.code); });
  res.on('close', () => { if (!res.writableFinished) up.destroy(); }); // client went away: stop the upstream transfer
  req.pipe(up); req.resume();
});
server.on('upgrade', async (req, sock, head) => { // WebSocket (Vite HMR): same check, then a raw byte pipe
  sock.on('error', () => {});
  if (crossSite(req)) { sock.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'); return log(req, 403, 'csrf ws'); }
  sock.on('error', () => {}); let who; try { who = await check(req); } catch (e) { who = false; }
  if (who !== 'cookie' && who !== 'basic') { sock.end('HTTP/1.1 ' + (who === false ? '401 Unauthorized' : '429 Too Many Requests') + '\r\nWWW-Authenticate: Basic realm="' + REALM + '"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'); return log(req, 401, 'ws'); }
  const us = net.connect(UPORT, '127.0.0.1', () => {
    const h = cleanHeaders(req, true); us.write(req.method + ' ' + req.url + ' HTTP/1.1\r\n' + Object.entries(h).map(([k, v]) => [].concat(v).map((x) => k + ': ' + x).join('\r\n')).join('\r\n') + '\r\n\r\n');
    if (head && head.length) us.write(head); us.pipe(sock); sock.pipe(us); log(req, 101, 'ws');
  });
  us.on('error', () => sock.destroy()); sock.on('close', () => us.destroy()); us.on('close', () => sock.destroy());
});
server.listen(LPORT, LHOST, () => console.log('edge-guard role=' + (env.VIN_PLATFORM_ROLE || 'unset') + ' listening ' + LHOST + ':' + LPORT + ' -> 127.0.0.1:' + UPORT + ' users=' + users.size));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => server.close(() => process.exit(0)));

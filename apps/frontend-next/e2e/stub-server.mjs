#!/usr/bin/env node
/**
 * A stand-in for Nest + the gateway, for the web foundation's browser tests. Stage's
 * real door (:3101) may not be up, and it has no test users with a known password (the
 * dev accounts are deactivated and no worker reads a credential), so the login flow is
 * proved against this server, which implements the CONTRACT:
 *
 *   - a session cookie (HttpOnly, SameSite=Lax) named by COOKIE_NAME (default vc_session_stage);
 *     the app never sends a token; an `Authorization` header is recorded as a violation
 *   - POST /api/auth/login (5 wrong tries a minute per email, then 429 login_throttled), POST /api/auth/logout,
 *     GET /api/auth/me; 401 codes auth_required / session_expired / account_disabled
 *   - CSRF: a cookie-authenticated non-GET without X-VC-Csrf is 403 csrf_required
 *   - /api/m/**: the Lab and registry routes REPLAY the answers the baseline captured from the live API
 *     (~/platform/baseline/routes, read only), so the real pages draw real data; /api/m/ops/** needs admin
 *   - the 202 contract for /api/m/lab/vinprice (pending with a job to poll, or warming), 503 busy,
 *     and GET /api/jobs/:id
 *   - everything else under dist/ is served like nginx.conf does (index.html and config.js uncached,
 *     SPA fallback for paths that are not /api)
 *
 * Test control (never reachable from the app): POST /__stub/{reset,expire,disable,mode}, GET /__stub/log.
 * Test users are fixtures of this file, with passwords nobody uses anywhere: they open nothing.
 *
 *   node e2e/stub-server.mjs        env: STUB_PORT (3191) STUB_DIST (../dist) BASELINE_ROUTES COOKIE_NAME
 * Binds 127.0.0.1 only.
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { USERS } from './users.mjs';

const PORT = Number(process.env.STUB_PORT ?? 3191);
const DIST = path.resolve(process.env.STUB_DIST ?? fileURLToPath(new URL('../dist', import.meta.url)));
const BASE = process.env.BASELINE_ROUTES ?? path.join(os.homedir(), 'platform/baseline/routes');
const COOKIE = process.env.COOKIE_NAME ?? 'vc_session_stage';


// ---- state --------------------------------------------------------------------------------------------
let sessions, disabled, attempts, mode, log, jobs, vpCalls;
function reset() {
  sessions = new Map();           // token -> { userId, expired }
  disabled = new Set();           // user ids
  attempts = new Map();           // email -> [timestamps of wrong tries]
  mode = { busyLeft: 0, vinprice: 'normal' };
  log = [];
  jobs = new Map();               // id -> { polls }
  vpCalls = 0;
}
reset();

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain' };

// ---- the Lab's captured answers -------------------------------------------------------------------------
const LAB_FILES = {
  'meta': 'meta', 'series': 'series', 'replay': 'replay', 'ai/evidence': 'ai_evidence', 'leaderboard': 'leaderboard',
  'horizon': 'horizon', 'regime': 'regime', 'targets': 'targets', 'price/units': 'price_units', 'price': 'price',
  'explain': 'explain', 'duration': 'duration', 'maxbid': 'maxbid', 'gauge': 'gauge', 'pressure': 'pressure',
  'events': 'events', 'emerging': 'emerging', 'emerging/matrix': 'emerging_matrix', 'forward': 'forward',
  'policy': 'policy', 'pricetime': 'pricetime', 'health': 'health', 'vinprice': 'vinprice',
  'vinprice/estimate': 'vinprice_estimate', 'vinprice/meta': 'vinprice_meta',
};
function baseline(name) {
  const f = path.join(BASE, name + '.json');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;
}
const FALLBACK = {
  meta: { snapshot: 'stub', asof: '2026-10-12', coverage_start: '2022-07-01', grains: ['market'], segments: [], approaches: [], origins: [], horizon: 6, ai_grains: [] },
  targets: { volume: { available: true, grains: ['market'] }, price: { available: true, units: 1, horizon_months: 6 }, duration: { available: false, note: '' } },
  health: { ok: true, snapshot: 'stub', narrator: { available: false, reason: 'stub', model: null } },
  models: { cards: [], families: [] }, glossary: { terms: [] },
};
function labBody(rel, query) {
  if (rel === 'vinprice/leaderboard') {
    const t = query.get('target');
    return baseline(t === 'new' ? 'vinprice_leaderboard_new' : t === 'auction' ? 'vinprice_leaderboard_auction' : 'vinprice_leaderboard');
  }
  const name = LAB_FILES[rel];
  if (!name) return undefined;
  return baseline(name) ?? (FALLBACK[name] ? JSON.stringify(FALLBACK[name]) : null);
}

// ---- helpers --------------------------------------------------------------------------------------------
function send(res, status, body, headers = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
  res.end(text);
}
function err(res, rid, status, code, message, extra = {}, headers = {}) {
  send(res, status, { statusCode: status, error: ({ 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 429: 'Too Many Requests', 503: 'Service Unavailable' })[status] ?? 'Error', message, code, rid, ...extra }, headers);
}
function readBody(req) {
  return new Promise((resolve) => {
    let b = '';
    req.on('data', (c) => { b += c; if (b.length > 1_100_000) req.destroy(); });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch { resolve({}); } });
  });
}
function cookieOf(req) {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return v.join('=');
  }
  return null;
}
const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role });
const setCookie = (token) => `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200`;
const clearCookie = () => `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;

function sessionUser(req) {
  const tok = cookieOf(req);
  if (!tok) return { fail: ['auth_required', 'Sign in to continue.'] };
  const s = sessions.get(tok);
  if (!s) return { fail: ['auth_required', 'Sign in to continue.'] };
  const u = USERS.find((x) => x.id === s.userId);
  if (disabled.has(s.userId)) return { fail: ['account_disabled', 'This account is no longer active.'] };
  if (s.expired) return { fail: ['session_expired', 'Your session has expired.'] };
  return { user: u };
}

// ---- the API --------------------------------------------------------------------------------------------
async function api(req, res, url) {
  const rid = crypto.randomUUID();
  const rh = { 'X-Request-Id': rid };
  const p = url.pathname;
  const entry = { t: Date.now(), method: req.method, path: p, query: url.search, cookie: !!cookieOf(req), csrf: req.headers['x-vc-csrf'] ?? null,
    authorization: !!req.headers['authorization'], status: 0 };
  log.push(entry);
  const done = (status, body, h = {}) => { entry.status = status; send(res, status, body, { ...rh, ...h }); };
  const fail = (status, code, message, extra, h = {}) => { entry.status = status; err(res, rid, status, code, message, extra, { ...rh, ...h }); };

  // ---- auth
  if (p === '/api/auth/login' && req.method === 'POST') {
    const b = await readBody(req);
    const email = String(b.email ?? '').toLowerCase();
    const now = Date.now();
    const recent = (attempts.get(email) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= 5) return fail(429, 'login_throttled', 'Too many attempts.', { retry_after_s: 30 }, { 'Retry-After': '30' });
    const u = USERS.find((x) => x.email === email);
    if (!u || u.password !== b.password || disabled.has(u.id)) {
      recent.push(now); attempts.set(email, recent);
      return fail(401, 'invalid_credentials', 'Wrong email or password.');
    }
    const tok = crypto.randomBytes(24).toString('hex');
    sessions.set(tok, { userId: u.id, expired: false });
    return done(200, { accessToken: 'stub-not-used-by-the-web-app', user: publicUser(u) }, { 'Set-Cookie': setCookie(tok) });
  }
  const who = sessionUser(req);
  if (who.fail) {
    const [code, msg] = who.fail;
    return fail(401, code, msg, {}, code === 'auth_required' ? {} : { 'Set-Cookie': clearCookie() });
  }
  const user = who.user;
  const unsafe = !/^(GET|HEAD|OPTIONS)$/.test(req.method);
  if (unsafe && !req.headers['x-vc-csrf']) return fail(403, 'csrf_required', 'The X-VC-Csrf header is required.');

  if (p === '/api/auth/me') return done(200, publicUser(user));
  if (p === '/api/auth/logout' && req.method === 'POST') {
    sessions.delete(cookieOf(req));
    return done(200, { ok: true }, { 'Set-Cookie': clearCookie() });
  }

  // ---- jobs
  const jm = /^\/api\/jobs\/(j\d+)$/.exec(p);
  if (jm) {
    const j = jobs.get(jm[1]);
    if (!j) return fail(404, 'job_not_found', 'No such job.');
    j.polls++;
    const done2 = j.polls >= 2;
    return done(200, {
      id: jm[1], kind: 'price.estimate', queue: 'estimate', status: done2 ? 'succeeded' : 'running', attempts: 1, max_attempts: 3,
      created_at: new Date(j.created).toISOString(), started_at: new Date(j.created).toISOString(),
      finished_at: done2 ? new Date().toISOString() : null, eta_s: done2 ? 0 : 3, queue_position: 0,
      progress: { fraction: done2 ? 1 : 0.4 }, result_url: j.result_url, error: null, rid,
    });
  }

  // ---- the gateway
  if (p.startsWith('/api/m/')) {
    const rel = p.slice('/api/m/'.length);
    if (rel.startsWith('ops/') && user.role === 'expert') {
      return fail(403, 'forbidden_role', 'Requires role: superadmin or admin. You are expert.');
    }
    if (rel === 'lab/meta' && mode.busyLeft > 0) {
      mode.busyLeft--;
      return fail(503, 'busy', 'The system is busy.', { retry_after_s: 1 }, { 'Retry-After': '1' });
    }
    if (rel === 'lab/vinprice' && mode.vinprice !== 'normal') {
      vpCalls++;
      if (mode.vinprice === 'warming' && vpCalls <= 2) {
        return done(202, { status: 'warming', rid, reason_code: 'fits_loading', poll_after_ms: 600, retry_after_s: 1, result_url: p + url.search }, { 'Retry-After': '1' });
      }
      if (mode.vinprice === 'pending' && vpCalls === 1) {
        const id = 'j' + (1000 + jobs.size + 1);
        jobs.set(id, { polls: 0, created: Date.now(), result_url: p + url.search });
        return done(202, { status: 'pending', rid, job_id: id, status_url: '/api/jobs/' + id, kind: 'price.estimate', queue: 'estimate',
          eta_s: 3, queue_position: 0, poll_after_ms: 600, retry_after_s: 1, result_url: p + url.search }, { 'Retry-After': '1', Location: '/api/jobs/' + id });
      }
    }
    let body;
    if (rel.startsWith('lab/')) body = labBody(rel.slice(4), url.searchParams);
    else if (rel === 'models') body = baseline(url.searchParams.get('cards') === 'true' ? 'models_cards' : 'models') ?? JSON.stringify(FALLBACK.models);
    else if (rel.startsWith('models/')) body = baseline('models_card');
    else if (rel === 'glossary') body = baseline('glossary') ?? JSON.stringify(FALLBACK.glossary);
    else if (rel.startsWith('ops/')) body = JSON.stringify({ ok: true, stub: true });
    if (body === undefined || body === null) return fail(404, 'not_found', 'No such route.');
    entry.status = 200;
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...rh });
    return res.end(body);
  }

  return fail(404, 'not_found', 'No such route.');
}

// ---- test control ---------------------------------------------------------------------------------------
async function control(req, res, url) {
  const p = url.pathname;
  if (p === '/__stub/log') return send(res, 200, log);
  const b = req.method === 'POST' ? await readBody(req) : {};
  if (p === '/__stub/reset') { reset(); return send(res, 200, { ok: true }); }
  if (p === '/__stub/expire') { for (const s of sessions.values()) s.expired = true; return send(res, 200, { ok: true }); }
  if (p === '/__stub/disable') { const u = USERS.find((x) => x.email === b.email); if (u) disabled.add(u.id); return send(res, 200, { ok: !!u }); }
  if (p === '/__stub/mode') { Object.assign(mode, b); vpCalls = 0; return send(res, 200, mode); }
  if (p === '/__stub/clear-log') { log = []; return send(res, 200, { ok: true }); }
  return send(res, 404, { error: 'no such control' });
}

// ---- static files, like nginx.conf --------------------------------------------------------------------
function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  let file = path.join(DIST, rel);
  if (!file.startsWith(DIST)) { res.writeHead(403); return res.end(); }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    if (path.extname(rel)) { res.writeHead(404); return res.end('not found'); }
    file = path.join(DIST, 'index.html'); // SPA fallback
  }
  const base = path.basename(file);
  const h = { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' };
  if (base === 'index.html' || base === 'config.js') h['Cache-Control'] = 'no-store, no-cache, must-revalidate';
  else if (file.includes(`${path.sep}assets${path.sep}`)) h['Cache-Control'] = 'public, max-age=31536000, immutable';
  res.writeHead(200, h);
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://stub');
    if (url.pathname.startsWith('/__stub/')) return await control(req, res, url);
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    return serveStatic(req, res, url);
  } catch (e) {
    console.error('[stub] error', e);
    res.writeHead(500); res.end('stub error');
  }
});
server.listen(PORT, '127.0.0.1', () => console.log(`[stub] http://127.0.0.1:${PORT}  dist=${DIST}  baseline=${fs.existsSync(BASE) ? BASE : '(none: built-in fallbacks)'}  cookie=${COOKIE}`));

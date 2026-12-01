#!/usr/bin/env node
/**
 * The expertise app's server: serves the built app (dist/) and passes every /api request to the platform API unchanged,
 * so the browser sees one origin and the platform's session cookie, CSRF header and roles work as they do in the main app.
 * Node built-ins only (no npm install needed to run it).
 *
 *   PORT=3108 HOST=0.0.0.0 API_URL=http://127.0.0.1:3103 node server.mjs
 *
 * Settings: PORT (default 3108), HOST (default 127.0.0.1), API_URL (the platform API, default http://127.0.0.1:3103),
 * DIST_DIR (default ./dist next to this file), V2_DIST_DIR (the redesigned app under /v2/, default ../expert-web/dist), API_ALLOW (comma-separated API paths passed through; a trailing / is a prefix;
 * default sign-in and /api/expertise/). GET /healthz answers 200 when dist/index.html is there.
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { request as httpRequest, createServer } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3108);
const HOST = process.env.HOST ?? '127.0.0.1';
const API = new URL(process.env.API_URL ?? 'http://127.0.0.1:3103');
const DIST = resolve(process.env.DIST_DIR ?? join(here, 'dist'));
const INDEX = join(DIST, 'index.html');
// The redesigned app (apps/expert-web), served under /v2/ from the same port: one origin, one sign-in for both.
const V2 = resolve(process.env.V2_DIST_DIR ?? join(here, '..', 'expert-web', 'dist'));
// Only the API this app calls is passed through: sign-in and /api/expertise. Everything else of the platform API answers 404
// here, so exposing this port does not expose the rest of the platform.
const API_ALLOW = (process.env.API_ALLOW ?? '/api/auth/login,/api/auth/logout,/api/auth/me,/api/expertise/')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const apiAllowed = (path) => API_ALLOW.some((p) => (p.endsWith('/') ? path.startsWith(p) : path === p));

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

// Auction photos come from the auction sites (https:), everything else from this origin; no inline script anywhere.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: https:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

const PAGE_HEADERS = {
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  // No referrer to the auction photo hosts (some refuse a foreign one) and none to anyone else.
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store, no-cache, must-revalidate',
};

function sendFile(res, file, headers, method) {
  const type = TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': statSync(file).size, ...headers });
  if (method === 'HEAD') return res.end();
  createReadStream(file).pipe(res);
}

function proxy(req, res) {
  const send = API.protocol === 'https:' ? httpsRequest : httpRequest;
  const headers = { ...req.headers, host: API.host };
  const fwd = req.socket.remoteAddress ?? '';
  headers['x-forwarded-for'] = headers['x-forwarded-for'] ? `${headers['x-forwarded-for']}, ${fwd}` : fwd;
  headers['x-forwarded-proto'] = 'http';
  const up = send(
    { protocol: API.protocol, hostname: API.hostname, port: API.port, method: req.method, path: req.url, headers },
    (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    },
  );
  up.setTimeout(120_000, () => up.destroy(new Error('upstream timeout')));
  up.on('error', () => {
    if (res.headersSent) return res.destroy();
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ statusCode: 502, code: 'upstream_error', message: 'The platform API could not be reached.' }));
  });
  req.pipe(up);
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://local');
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
    if (apiAllowed(url.pathname)) return proxy(req, res);
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ statusCode: 404, code: 'not_found', message: 'Not served by the expertise app.' }));
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    return res.end();
  }
  if (url.pathname === '/healthz') {
    const ok = existsSync(INDEX);
    res.writeHead(ok ? 200 : 503, { 'Content-Type': 'text/plain' });
    return res.end(ok ? 'ok' : 'no build');
  }
  let path;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400);
    return res.end();
  }
  if (path === '/v2') {
    res.writeHead(301, { Location: '/v2/' });
    return res.end();
  }
  if (path.startsWith('/v2/')) return serveApp(req, res, V2, path.slice(3));
  return serveApp(req, res, DIST, path);
});

/** One built single-page app: its files, a 404 for a missing asset, and its index.html for every other path. */
function serveApp(req, res, dist, path) {
  const index = join(dist, 'index.html');
  const file = normalize(join(dist, path));
  if (file.startsWith(dist + sep) && existsSync(file) && statSync(file).isFile() && !file.endsWith('index.html')) {
    // Vite names built assets by their content hash, so they never change under the same name.
    const hashed = file.startsWith(join(dist, 'assets') + sep);
    return sendFile(res, file, { 'X-Content-Type-Options': 'nosniff', ...(hashed ? { 'Cache-Control': 'public, max-age=31536000, immutable' } : {}) }, req.method);
  }
  // A missing asset is a 404, not the page: a stale tab asking for an old bundle must not get HTML as JavaScript.
  if (path.startsWith('/assets/') || extname(path)) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('not found');
  }
  if (!existsSync(index)) {
    res.writeHead(503, { 'Content-Type': 'text/plain' });
    return res.end('The app is not built (npm run build).');
  }
  return sendFile(res, index, PAGE_HEADERS, req.method);
}

server.listen(PORT, HOST, () => {
  console.log(`expertise app on http://${HOST}:${PORT} (api ${API.origin}, dist ${DIST}, /v2/ from ${V2})`);
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)));

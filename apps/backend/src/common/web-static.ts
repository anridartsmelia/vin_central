import { createHash } from 'crypto';
import { existsSync, readFileSync, statSync } from 'fs';
import { basename, resolve } from 'path';
import type { DynamicModule } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import { ServeStaticModule } from '@nestjs/serve-static';

/**
 * Paths the single-page-app fallback must never answer, so a mistyped API
 * path is a JSON 404 and not the app's HTML, and /config.js is a 404 when the
 * file is absent (nginx.conf: `location = /config.js` has no try_files).
 * Patterns are path-to-regexp 0.x, as @nestjs/serve-static 4 uses them.
 */
export const SPA_FALLBACK_EXCLUDE = ['/api', '/api/(.*)', '/metrics', '/config.js'];

/** The two files nginx.conf serves with no-store: the SPA entry (it names hashed assets) and the runtime config. */
const NO_STORE_FILES = new Set(['index.html', 'config.js']);
export const NO_STORE = 'no-store, no-cache, must-revalidate';

/**
 * Cache-Control exactly as apps/frontend/nginx.conf: `no-store, no-cache,
 * must-revalidate` for index.html and config.js; nothing else sets a
 * Cache-Control header (hashed assets are revalidated by ETag and
 * Last-Modified, which express.static adds like nginx does).
 */
export function setWebHeaders(res: { setHeader(name: string, value: string): unknown }, filePath: string, dirVar: 'SERVE_WEB_DIR' | 'SERVE_CHAT_DIR' = 'SERVE_WEB_DIR'): void {
  if (NO_STORE_FILES.has(basename(filePath))) {
    res.setHeader('Cache-Control', NO_STORE);
    res.setHeader('Expires', '-1');
  }
  if (basename(filePath) === 'index.html') {
    for (const [k, v] of Object.entries(PAGE_SECURITY_HEADERS)) res.setHeader(k, v);
    res.setHeader('Content-Security-Policy', pageCsp(process.env, dirVar));
  }
}

/**
 * What the app's page says about itself (LEFT TO FIX item 6, 2026-10-21 status):
 *   - scripts: when this process serves the app, pageCsp() replaces 'unsafe-inline' with the sha256 of each inline <script> of the
 *     built index.html (the theme/language bootstrap), so an injected inline script does not run. PAGE_CSP below (with
 *     'unsafe-inline') is only the fallback for an index.html that cannot be read or that carries an inline on*= handler.
 *   - styles keep 'unsafe-inline': React style={{...}} attributes and the kit's inline styles are style attributes, which neither a
 *     nonce nor a hash can allow without 'unsafe-hashes' per value; removing it would unstyle the app.
 *   - the Kubernetes path (the DevOps-owned web nginx.conf serves index.html) sends no page CSP at all; that file stays byte-identical
 *     by rule, so the policy there is DevOps's change (the hash list is what pageCsp() prints for the built index.html).
 *   - the ops pages the app frames (/api/m/ops/legacy/*) are Python's HTML with Python's own CSP (frame-ancestors 'self' survives the
 *     gateway, gateway/test/stage-e2e.js).
 */
// A full policy fitting the SPA. Scripts: same origin plus inline (the theme script in index.html runs before the bundle; a nonce
// is a change of the page itself). Everything the app fetches is same-origin (/api, /api/m/** through the gateway); the ops pages it frames are same-origin
// (/api/m/ops/legacy/*), so frame-src is 'self' (plus blob: for a generated PDF). Images may come from auction sites (https:). Google Fonts is allowed for the
// brand stylesheet. Nothing may frame the app except itself.
export const PAGE_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "connect-src 'self'",
  "frame-src 'self' blob:",
  "worker-src 'self' blob:",
  "media-src 'self' data: blob:",
  "manifest-src 'self'",
  "frame-ancestors 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

/**
 * Security verify finding 'CSP allows inline scripts': when this process serves the web app (SERVE_WEB_DIR), script-src names the
 * sha256 of every inline <script> of that index.html instead of 'unsafe-inline' (the theme/language bootstrap keeps running, an
 * injected inline script does not). Recomputed when index.html changes; with no SERVE_WEB_DIR (nginx serves the app) or an
 * unreadable file the policy above is kept, so the page is never blanked by a hash that does not match.
 */
const cspCache = new Map<string, { key: string; csp: string }>();

export function inlineScriptHashes(html: string): string[] | null {
  const out: string[] = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const attrs = m[1] ?? '';
    if (/\bsrc\s*=/i.test(attrs)) continue;
    // an inline module or JSON block is hashed the same way; an event handler attribute could not be, so give up on hashes then
    out.push(`'sha256-${createHash('sha256').update(m[2], 'utf8').digest('base64')}'`);
  }
  if (/\son[a-z]+\s*=\s*["']/i.test(html.replace(/<script\b[\s\S]*?<\/script>/gi, ''))) return null;
  return out;
}

export function cspForIndex(html: string): string {
  const hashes = inlineScriptHashes(html);
  if (hashes === null) return PAGE_CSP;
  return PAGE_CSP.replace("script-src 'self' 'unsafe-inline'", ['script-src', "'self'", ...hashes].join(' '));
}

export function pageCsp(env: NodeJS.ProcessEnv = process.env, dirVar: 'SERVE_WEB_DIR' | 'SERVE_CHAT_DIR' = 'SERVE_WEB_DIR'): string {
  const dir = (env[dirVar] ?? '').trim();
  if (!dir) return PAGE_CSP;
  try {
    const file = resolve(dir, 'index.html');
    const st = statSync(file);
    const key = `${file}|${st.mtimeMs}|${st.size}`;
    const hit = cspCache.get(dirVar);
    if (hit?.key === key) return hit.csp;
    const csp = cspForIndex(readFileSync(file, 'utf8'));
    cspCache.set(dirVar, { key, csp });
    return csp;
  } catch {
    return PAGE_CSP;
  }
}

/** The separate chat app is served under this path, by this same process, so it shares origin, cookie and CSRF. */
export const CHAT_ROOT = '/chat';

export const PAGE_SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy': PAGE_CSP,
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

/**
 * The module that serves the built web app from SERVE_WEB_DIR, or nothing.
 *
 * Unset (Kubernetes: nginx serves the app; local development: Vite does) it
 * adds no module and no middleware. Set, it must name a directory with an
 * index.html or the process refuses to start: a typo would otherwise serve a
 * blank page with a healthy /api. Called while AppModule's decorator is
 * evaluated, after ConfigModule.forRoot() has loaded .env into process.env.
 *
 * Nest's routes are registered before this module's handlers, so /api/**
 * always wins; the fallback to index.html applies to GET and HEAD only, and
 * only outside SPA_FALLBACK_EXCLUDE.
 */
export function webStaticImports(env: NodeJS.ProcessEnv = process.env): DynamicModule[] {
  const out: DynamicModule[] = [];
  // SERVE_CHAT_DIR serves the separate chat app (apps/assistant-web) under /chat/, registered first so its own
  // index.html answers /chat/** and the main app's fallback never does.
  const chatDir = (env.SERVE_CHAT_DIR ?? '').trim();
  if (chatDir) {
    const chatRoot = resolve(chatDir);
    if (!existsSync(chatRoot) || !statSync(chatRoot).isDirectory() || !existsSync(resolve(chatRoot, 'index.html'))) {
      throw new Error(`SERVE_CHAT_DIR is set but "${chatRoot}" is not a directory with an index.html. Refusing to start (unset it to serve no chat app).`);
    }
    new Logger('WebStatic').log(`Serving the chat app from ${chatRoot} under ${CHAT_ROOT}/`);
    out.push(
      ServeStaticModule.forRoot({
        rootPath: chatRoot,
        serveRoot: CHAT_ROOT,
        exclude: ['/api', '/api/(.*)', '/metrics', '/config.js'],
        serveStaticOptions: {
          cacheControl: false,
          setHeaders: (res: { setHeader(name: string, value: string): unknown }, filePath: string) => setWebHeaders(res, filePath, 'SERVE_CHAT_DIR'),
        },
      }),
    );
  }
  const dir = (env.SERVE_WEB_DIR ?? '').trim();
  if (!dir) return out;
  const root = resolve(dir);
  if (!existsSync(root) || !statSync(root).isDirectory() || !existsSync(resolve(root, 'index.html'))) {
    throw new Error(`SERVE_WEB_DIR is set but "${root}" is not a directory with an index.html. Refusing to start (unset it to serve no web app).`);
  }
  new Logger('WebStatic').log(`Serving the web app from ${root} (SPA fallback outside /api)`);
  out.push(
    ServeStaticModule.forRoot({
      rootPath: root,
      exclude: chatDir ? [...SPA_FALLBACK_EXCLUDE, CHAT_ROOT, `${CHAT_ROOT}/(.*)`] : SPA_FALLBACK_EXCLUDE,
      serveStaticOptions: {
        // nginx sends no Cache-Control for hashed assets; express.static would add "public, max-age=0".
        cacheControl: false,
        setHeaders: (res: { setHeader(name: string, value: string): unknown }, filePath: string) => setWebHeaders(res, filePath),
      },
    }),
  );
  return out;
}

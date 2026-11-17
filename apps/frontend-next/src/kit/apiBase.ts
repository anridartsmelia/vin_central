/**
 * Where the API is, and how the app names its routes (plan section 3 "Gateway contract").
 *
 * Two families of route, one origin:
 *
 *   /api/<x>      Nest's own routes (auth, users, vehicles, dealers, jobs, settings ...)   apiUrl('/auth/me')
 *   /api/m/<x>    the gateway: Nest authorises, signs an assertion and forwards to Python   mUrl('/lab/meta')
 *                   /api/m/lab/<x>   the Demand Lab routes (mounted unchanged in Python)  labUrl('/meta')
 *                   /api/m/models, /api/m/glossary, /api/m/vin/<VIN>, /api/m/ops/...
 *
 * `apiBaseUrl` comes from `window.__VIN_CONFIG__` (public/config.js; in a container the
 * entrypoint rewrites it from $API_BASE_URL, DevOps's contract). It is `/api` for same-origin.
 * Never read it elsewhere: every URL the app builds goes through the three helpers below.
 */

declare global { interface Window { __VIN_CONFIG__?: { apiBaseUrl?: string } } }

/** The configured API base, without a trailing slash. Default `/api`. */
export function apiBase(): string {
  const c = typeof window !== 'undefined' ? window.__VIN_CONFIG__?.apiBaseUrl : undefined;
  const b = typeof c === 'string' && c.trim() ? c.trim() : '/api';
  return b.replace(/\/+$/, '');
}

function join(base: string, path: string): string {
  return base + (path.startsWith('/') ? path : '/' + path);
}

/** A Nest route: `apiUrl('/auth/me')` is `/api/auth/me`. */
export function apiUrl(path: string): string {
  return join(apiBase(), path);
}

/** A gateway route: `mUrl('/models')` is `/api/m/models`. */
export function mUrl(path: string): string {
  return join(apiBase() + '/m', path);
}

/** A Demand Lab route through the gateway: `labUrl('/vinprice')` is `/api/m/lab/vinprice`. */
export function labUrl(path: string): string {
  return join(apiBase() + '/m/lab', path);
}

/**
 * A URL the SERVER wrote into a body (`status_url`, `result_url`, `Location`): an absolute
 * path such as `/api/jobs/j48213`. Same-origin it is used as it is; when the API lives on
 * another host (API_BASE_URL is absolute) it is attached to that host.
 */
export function serverUrl(p: string): string {
  if (/^https?:\/\//i.test(p)) return p;
  const b = apiBase();
  if (/^https?:\/\//i.test(b)) {
    try { return new URL(b).origin + (p.startsWith('/') ? p : '/' + p); } catch { return p; }
  }
  return p;
}

/**
 * The Demand Lab's own routes as the OLD Lab frontend spelled them (`/api/vinprice`).
 * Taken from docs/contracts/route-policy.json, field `legacy`, for every `lab.*` route.
 * Unmodified Lab feature code that still writes one of these (src/features/** is not
 * edited by the foundation) is routed through the gateway by `toGatewayUrl`; new code uses
 * `labUrl`. `models/<id>` and `glossary` moved to /api/m/models and /api/m/glossary.
 */
export const LAB_LEGACY_ROUTES: readonly string[] = [
  'meta', 'series', 'replay', 'ai/evidence', 'leaderboard', 'horizon', 'regime', 'targets',
  'price/units', 'price', 'explain', 'duration', 'maxbid', 'gauge', 'pressure', 'events',
  'emerging', 'emerging/matrix', 'forward', 'policy', 'pricetime', 'health',
  'vinprice', 'vinprice/estimate', 'vinprice/leaderboard', 'vinprice/meta',
];

/**
 * Rewrite an old-style relative URL (`/api/vinprice?vin=X`) to the gateway form
 * (`/api/m/lab/vinprice?vin=X`), and leave every other URL alone. Anything under /api/m/,
 * any Nest route (`/api/auth/me`, `/api/ai/assessments`) and any absolute URL passes
 * through. When the configured base is not `/api`, an `/api/...` URL is re-based onto it.
 */
export function toGatewayUrl(url: string): string {
  if (!url.startsWith('/api/')) return url;
  const rest = url.slice('/api/'.length);
  const qi = rest.indexOf('?');
  const path = qi >= 0 ? rest.slice(0, qi) : rest;
  const query = qi >= 0 ? rest.slice(qi) : '';
  if (path === 'm' || path.startsWith('m/')) return rebase(rest);
  if (LAB_LEGACY_ROUTES.includes(path)) return mUrl('/lab/' + path) + query;
  if (path === 'models' || path.startsWith('models/')) return mUrl('/' + path) + query;
  if (path === 'glossary') return mUrl('/glossary') + query;
  return rebase(rest);
}

function rebase(rest: string): string {
  const b = apiBase();
  return b === '/api' ? '/api/' + rest : b + '/' + rest;
}

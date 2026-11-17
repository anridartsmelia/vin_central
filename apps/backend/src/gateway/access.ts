import {
  BODY_LIMIT_BYTES,
  CLASS_LIMITS,
  GATEWAY_ROUTES,
  GatewayRoute,
  NOT_EXPOSED,
  PER_USER_IN_FLIGHT,
  PER_USER_RATE_PER_MIN,
  PolicyRole,
  POLICY_SOURCE,
  POLICY_VERSION,
} from './access.table.generated';

/**
 * The gateway's policy table: which public path maps to which route, who may call it, its class, the as_of spelling of the upstream
 * and the day-1 path on the old services.
 *
 * The TABLE is generated (access.table.generated.ts, by scripts/gen-access.js from docs/contracts/route-policy.json) and is never
 * edited by hand; this file is the code around it: matching a request path to a route, and filling a path template.
 * apps/frontend-next/src/auth/access.generated.ts is written by the same generator run, so the menu and this table agree.
 */
export type { GatewayRoute, PolicyRole, RouteClass, AsOfSpelling } from './access.table.generated';
export { BODY_LIMIT_BYTES, CLASS_LIMITS, GATEWAY_ROUTES, NOT_EXPOSED, PER_USER_IN_FLIGHT, PER_USER_RATE_PER_MIN, POLICY_SOURCE, POLICY_VERSION };

/** What each path parameter may look like. A value outside its pattern is refused before any upstream is addressed. */
export const PARAM_PATTERNS: Readonly<Record<string, RegExp>> = {
  vin: /^[A-Za-z0-9]{1,32}$/,
  card_id: /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/,
  run_id: /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/,
};

interface Compiled {
  route: GatewayRoute;
  /** Segments of the public path; a segment {name} is a parameter. */
  segs: readonly { lit?: string; param?: string }[];
  params: number;
}

function compile(route: GatewayRoute): Compiled {
  const segs = trimSlashes(route.path)
    .split('/')
    .map((s) => {
      const m = /^\{([a-z_]+)\}$/.exec(s);
      return m ? { param: m[1] } : { lit: s };
    });
  return { route, segs, params: segs.filter((s) => s.param).length };
}

const trimSlashes = (p: string): string => p.replace(/^\/+|\/+$/g, '');

const COMPILED: readonly Compiled[] = GATEWAY_ROUTES.map(compile)
  // A literal segment beats a parameter at the same position: the route with the fewest parameters is tried first.
  .sort((a, b) => a.params - b.params);

const NOT_EXPOSED_SET: ReadonlySet<string> = new Set(NOT_EXPOSED.map((n) => `${n.method} ${trimSlashes(n.path)}`));

/**
 * The segments of a request path, percent-decoded, or null when the path is not one the gateway will route: an empty segment
 * ("//"), a "." or ".." segment, a decoded "/" or "\" or NUL or control character inside a segment, or malformed percent-encoding.
 * Matching never normalises: an odd path is a 404, not a quietly different path.
 */
export function splitPath(path: string): string[] | null {
  const raw = trimSlashes(path.split('?')[0]).split('/');
  const out: string[] = [];
  for (const s of raw) {
    if (s === '' || s === '.' || s === '..') return null;
    let d: string;
    try {
      d = decodeURIComponent(s);
    } catch {
      return null;
    }
    // eslint-disable-next-line no-control-regex
    if (d === '.' || d === '..' || /[/\\\u0000-\u001f\u007f]/.test(d)) return null;
    out.push(d);
  }
  return out;
}

export interface RouteMatch {
  route: GatewayRoute;
  /** Decoded path parameters, already checked against PARAM_PATTERNS. */
  params: Record<string, string>;
}

export type MatchResult = RouteMatch | { badParam: string; route: GatewayRoute } | null;

/**
 * The route for a method and a path UNDER /api (for example "/m/lab/price/units"), or null (a 404). A path that fits a route's shape
 * but carries a malformed parameter answers { badParam }. HEAD matches the GET route.
 */
export function matchRoute(method: string, path: string): MatchResult {
  const segs = splitPath(path);
  if (!segs) return null;
  const m = method.toUpperCase() === 'HEAD' ? 'GET' : method.toUpperCase();
  for (const c of COMPILED) {
    if (c.route.method !== m || c.segs.length !== segs.length) continue;
    const params: Record<string, string> = {};
    let fits = true;
    for (let i = 0; i < segs.length; i++) {
      const s = c.segs[i];
      if (s.lit !== undefined) {
        if (s.lit !== segs[i]) { fits = false; break; }
      } else {
        params[s.param as string] = segs[i];
      }
    }
    if (!fits) continue;
    for (const [k, v] of Object.entries(params)) {
      const re = PARAM_PATTERNS[k];
      if (!re || !re.test(v)) return { badParam: k, route: c.route };
    }
    return { route: c.route, params };
  }
  return null;
}

/** True when the path is one the policy lists as deliberately not served (its answer is a 404 like any unknown path). */
export function isNotExposed(method: string, path: string): boolean {
  return NOT_EXPOSED_SET.has(`${method.toUpperCase() === 'HEAD' ? 'GET' : method.toUpperCase()} ${trimSlashes(path.split('?')[0])}`);
}

/** Fills {param} segments of a template; every value is percent-encoded. The template's own trailing slash is kept. */
export function fillTemplate(template: string, params: Record<string, string>): string {
  return template.replace(/\{([a-z_]+)\}/g, (_m, name: string) => {
    const v = params[name];
    if (v === undefined) throw new Error(`template ${template} needs {${name}}`);
    return encodeURIComponent(v);
  });
}

export const mayCallRoute = (route: GatewayRoute, role: string | undefined): boolean =>
  !!role && (route.roles as readonly string[]).includes(role);

/** The scopes of a role's assertion (identity-assertion.md section 2.1). */
export const ROLE_SCOPES: Readonly<Record<PolicyRole, readonly string[]>> = {
  expert: ['models:read', 'vin:read'],
  admin: ['models:read', 'vin:read', 'ops:read'],
  superadmin: ['models:read', 'vin:read', 'ops:read', 'ops:run'],
};

/** Every route's scope must be one its roles can hold; checked at load so a drifted table fails loudly, not as a 403 from Python. */
export function assertTableConsistent(): void {
  for (const r of GATEWAY_ROUTES) {
    for (const role of r.roles) {
      if (!ROLE_SCOPES[role].includes(r.scope)) {
        throw new Error(`access table: route ${r.id} needs scope ${r.scope}, which role ${role} does not carry`);
      }
    }
  }
}

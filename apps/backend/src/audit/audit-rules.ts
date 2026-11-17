/**
 * Which requests write an ops.audit_log row, and what the row is about.
 *
 * Source of truth: docs/contracts/route-policy.json, field `audit` (values vin, dealer, login, admin_write; `none` is not
 * listed here, a route that is not in this table is not audited one by one, it only appears in the JSON request log). This table is
 * a COPY of every route whose audit is not `none`, because the backend image is built from apps/backend alone and cannot read
 * docs/. A host test (src/audit/test/policy.test.js, run by tools/ci/P2.3.sh) compares the two files in both directions, so a
 * change of the policy that is not made here fails the build.
 *
 * Paths are relative to /api. Native routes use Express style (`/users/:id`); gateway routes (/m/...) keep the policy's
 * `{name}` spelling. Both are matched on the request, see matchAuditRule().
 *
 * Audit classes (docs/contracts/access-matrix.md section 6):
 *   vin          a read or action on one VIN: user id, role, VIN, route, request id
 *   dealer       a read of one dealer or a dealer list: dealer id (or the filter names), route, request id; never a masked field
 *   login        a login, a failed login, a logout: email, outcome, IP, request id
 *   admin_write  an admin change: user id, route, the changed KEYS (never their values), request id
 */
export type AuditClass = 'vin' | 'dealer' | 'login' | 'admin_write';

export interface AuditRule {
  /** The route id of route-policy.json. It becomes the `action` of the row. */
  id: string;
  method: string;
  /** Relative to /api. */
  path: string;
  cls: AuditClass;
  /** Name of the parameter (path, query or body) that holds the VIN, for class `vin` (route-policy `audit_param`, default `vin`). */
  param?: string;
  /** true: not in route-policy.json with a non-none audit; a deliberate addition (see the comment on the rule). */
  extra?: boolean;
}

export const AUDIT_RULES: readonly AuditRule[] = [
  // ---- gateway (/api/m/...) ----------------------------------------------------------------------------------------------
  { id: 'lab.vinprice', method: 'GET', path: '/m/lab/vinprice', cls: 'vin', param: 'vin' },
  { id: 'vin.answer', method: 'GET', path: '/m/vin/{vin}', cls: 'vin', param: 'vin' },
  { id: 'vin.profile', method: 'GET', path: '/m/vin/{vin}/profile', cls: 'vin', param: 'vin' },
  { id: 'vin.prices', method: 'GET', path: '/m/vin/{vin}/prices', cls: 'vin', param: 'vin' },
  { id: 'ops.promote', method: 'POST', path: '/m/ops/promote', cls: 'admin_write' },
  { id: 'ops.rollback', method: 'POST', path: '/m/ops/rollback', cls: 'admin_write' },
  // route-policy.json says audit "none" for ops.enqueue but its note says "Audited as an admin write by Nest". A superadmin
  // starting a backtest or a GPU job is an admin write, so it is audited; the policy file should say so (reported).
  { id: 'ops.enqueue', method: 'POST', path: '/m/ops/jobs', cls: 'admin_write', extra: true },

  // ---- native (/api/...) -------------------------------------------------------------------------------------------------
  { id: 'auth.login', method: 'POST', path: '/auth/login', cls: 'login' },
  { id: 'auth.logout', method: 'POST', path: '/auth/logout', cls: 'login' },
  { id: 'users.create', method: 'POST', path: '/users', cls: 'admin_write' },
  { id: 'users.update', method: 'PATCH', path: '/users/:id', cls: 'admin_write' },
  { id: 'users.delete', method: 'DELETE', path: '/users/:id', cls: 'admin_write' },
  { id: 'settings.spend_cap', method: 'PATCH', path: '/settings/spend-cap', cls: 'admin_write' },
  { id: 'settings.sourcing', method: 'PATCH', path: '/settings/sourcing-criteria', cls: 'admin_write' },
  { id: 'layout.patch', method: 'PATCH', path: '/layout', cls: 'admin_write' },
  { id: 'vehicles.get', method: 'GET', path: '/vehicles/:vin', cls: 'vin', param: 'vin' },
  { id: 'vehicles.runs', method: 'GET', path: '/vehicles/:vin/runs', cls: 'vin', param: 'vin' },
  { id: 'gathering.vin_status', method: 'GET', path: '/vehicles/:vin/status', cls: 'vin', param: 'vin' },
  { id: 'gathering.retry', method: 'POST', path: '/gathering/dead-letters/:id/retry', cls: 'admin_write' },
  { id: 'collect.submit', method: 'POST', path: '/collect/submit', cls: 'vin', param: 'vin' },
  { id: 'collect.vin', method: 'POST', path: '/collect/vin', cls: 'vin', param: 'vin' },
  { id: 'carfax.collect', method: 'POST', path: '/carfax/collect', cls: 'vin', param: 'vin' },
  { id: 'carfax.pdf', method: 'GET', path: '/carfax/:vin/pdf', cls: 'vin', param: 'vin' },
  { id: 'autohelperbot.collect', method: 'POST', path: '/autohelperbot/collect', cls: 'vin', param: 'vin' },
  { id: 'myauto.sync', method: 'POST', path: '/myauto/sync', cls: 'admin_write' },
  { id: 'myauto.ingest', method: 'POST', path: '/myauto/ingest', cls: 'admin_write' },
  { id: 'myauto.collect', method: 'POST', path: '/myauto/collect', cls: 'vin', param: 'vin' },
  { id: 'ai.assess', method: 'POST', path: '/ai/assess', cls: 'vin', param: 'vin' },
  { id: 'ai.assessments', method: 'GET', path: '/ai/assessments', cls: 'vin', param: 'vin' },
  { id: 'ai.assessment', method: 'GET', path: '/ai/assessments/:id', cls: 'vin', param: 'vin' },
  { id: 'ai.review', method: 'POST', path: '/ai/assessments/:id/review', cls: 'admin_write' },
  { id: 'ai.readiness', method: 'GET', path: '/ai/readiness/:vin', cls: 'vin', param: 'vin' },
  { id: 'ai.latest', method: 'GET', path: '/ai/latest/:vin', cls: 'vin', param: 'vin' },
  { id: 'dealers.list', method: 'GET', path: '/dealers', cls: 'dealer' },
  { id: 'dealers.get', method: 'GET', path: '/dealers/:id', cls: 'dealer' },
  { id: 'dealers.recommendations', method: 'GET', path: '/dealers/:id/recommendations', cls: 'dealer' },
  { id: 'dealers.lots', method: 'GET', path: '/dealers/:id/lots', cls: 'dealer' },
  { id: 'dealers.brief', method: 'GET', path: '/dealers/:id/brief', cls: 'dealer' },
  { id: 'workers.jobs_enqueue', method: 'POST', path: '/workers/jobs', cls: 'admin_write' },
  { id: 'workers.jobs_cancel', method: 'POST', path: '/workers/jobs/:id/cancel', cls: 'admin_write' },
  { id: 'workers.schedules_patch', method: 'PATCH', path: '/workers/schedules/:source', cls: 'admin_write' },
  { id: 'discovery.scan', method: 'POST', path: '/discovery/scan', cls: 'admin_write' },
  { id: 'discovery.candidate_patch', method: 'PATCH', path: '/discovery/candidates/:id', cls: 'admin_write' },
  { id: 'scrape.trigger', method: 'POST', path: '/scrape/:source', cls: 'admin_write' },
  { id: 'import.source', method: 'POST', path: '/import/:source', cls: 'admin_write' },
  { id: 'jobs.cancel', method: 'POST', path: '/jobs/:id/cancel', cls: 'admin_write' },
  // The VIN report (vin-report.md section 2.6). create, get and cancel write their own row with the VIN (the handler sets
  // req.auditDone); estimate is recorded from the body's vin.
  { id: 'reports.create', method: 'POST', path: '/reports', cls: 'vin', param: 'vin' },
  { id: 'reports.estimate', method: 'POST', path: '/reports/estimate', cls: 'vin', param: 'vin' },
  { id: 'reports.get', method: 'GET', path: '/reports/:id', cls: 'vin', param: 'vin' },
  { id: 'reports.cancel', method: 'POST', path: '/reports/:id/cancel', cls: 'vin', param: 'vin' },
  // Reads whose body can name a VIN (a job's result_url, a dead letter's args) leave a row too: who read which job. Class `vin`
  // with no VIN parameter writes resource_type 'jobs' and the job id (or no resource for the dead-letter list). GET /api/gathering/queue returns counts only
  // (JobQueueService.stats) and is deliberately not audited.
  { id: 'jobs.get', method: 'GET', path: '/jobs/:id', cls: 'vin', extra: true },
  { id: 'gathering.dead_letters', method: 'GET', path: '/gathering/dead-letters', cls: 'vin', extra: true },
];

// ---------------------------------------------------------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------------------------------------------------------

/** `/users/:id` and `/m/vin/{vin}` both become `/users/:` and `/m/vin/:` (the parameter name does not matter for the key). */
export function shapeKey(method: string, path: string): string {
  const p = path.replace(/\{[^}]+\}/g, ':x').replace(/:[A-Za-z_][A-Za-z0-9_]*/g, ':').replace(/\/+$/, '') || '/';
  return `${method.toUpperCase()} ${p}`;
}

const BY_SHAPE: ReadonlyMap<string, AuditRule> = new Map(AUDIT_RULES.map((r) => [shapeKey(r.method, `/api${r.path}`), r] as const));

interface GatewayMatcher {
  rule: AuditRule;
  re: RegExp;
  names: string[];
}
const GATEWAY: readonly GatewayMatcher[] = AUDIT_RULES.filter((r) => r.path.startsWith('/m/')).map((rule) => {
  const names: string[] = [];
  const src = rule.path
    .split('/')
    .map((seg) => {
      const m = /^\{([^}]+)\}$/.exec(seg) || /^:([A-Za-z_][A-Za-z0-9_]*)$/.exec(seg);
      if (m) {
        names.push(m[1]);
        return '([^/]+)';
      }
      return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  return { rule, re: new RegExp(`^/api${src}/?$`), names };
});

export interface AuditHit {
  rule: AuditRule;
  /** Path parameters by name. For a native route they are Express's req.params; for a gateway route they are read from the URL. */
  params: Record<string, string>;
}

interface ReqLike {
  method?: string;
  originalUrl?: string;
  url?: string;
  params?: Record<string, unknown>;
  route?: { path?: unknown };
}

/** The URL path of a request, without the query string. */
export function requestPath(req: ReqLike): string {
  return String(req.originalUrl ?? req.url ?? '').split('?')[0];
}

/**
 * Which audit rule applies to this request, if any.
 *
 * Native routes: the route template Express matched (req.route.path, e.g. `/api/dealers/:id`) is looked up by its shape, so
 * `/api/dealers/meta` (audit none) and `/api/dealers/:id` (dealer) cannot be confused; a template that is in no rule means the
 * route is not audited. Gateway routes (/api/m/...): the gateway is a catch-all, so the URL itself is matched against the rule
 * paths (every rule under /m/ has a distinct shape and method).
 */
export function matchAuditRule(req: ReqLike): AuditHit | undefined {
  // HEAD is the GET without a body: Express routes it to the GET handler and the gateway proxies it to the same upstream route (gateway/access.ts), so it is the same
  // read and leaves the same row. (A HEAD request on an audited route used to pass with no row.)
  const raw = String(req.method ?? '').toUpperCase();
  const method = raw === 'HEAD' ? 'GET' : raw;
  const tpl = req.route?.path;
  if (typeof tpl === 'string' && !/[*(]/.test(tpl)) {
    const rule = BY_SHAPE.get(shapeKey(method, tpl));
    if (!rule) return undefined;
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.params ?? {})) if (typeof v === 'string') params[k] = v;
    return { rule, params };
  }
  const path = requestPath(req);
  if (!path.startsWith('/api/m/')) return undefined;
  for (const g of GATEWAY) {
    if (g.rule.method !== method) continue;
    const m = g.re.exec(path);
    if (!m) continue;
    const params: Record<string, string> = {};
    g.names.forEach((n, i) => {
      try {
        params[n] = decodeURIComponent(m[i + 1]);
      } catch {
        params[n] = m[i + 1];
      }
    });
    return { rule: g.rule, params };
  }
  return undefined;
}

#!/usr/bin/env node
'use strict';
/**
 * gen-access: turns docs/contracts/route-policy.json, the ONE source of who may call what, into the two generated files that
 * must never disagree:
 *
 *   1. apps/backend/src/gateway/access.table.generated.ts   the gateway's table (access.ts reads it): roles, scope, class, as_of
 *                                                           spelling, the day-1 legacy path of every /api/m route
 *   2. apps/frontend-next/src/auth/access.generated.ts      what the web app's menu reads (same shape the stopgap generator wrote)
 *
 * Usage (cwd apps/backend; HOST ONLY, nothing runs on the laptop; plain node, no ts-node):
 *   node scripts/gen-access.js                       write both files
 *   node scripts/gen-access.js --check               write nothing; exit 1 when either file on disk differs from what would be written
 *   node scripts/gen-access.js --no-frontend         only the backend table (the frontend repo is split off; the table is committed there)
 *   node scripts/gen-access.js --policy P --backend-out F --frontend-out F
 *
 * Why .js and not .ts (the plan says gen-access.ts): apps/backend/tsconfig.build.json has no "include", so tsc compiles every .ts
 * under apps/backend except node_modules, test and dist. A .ts file in scripts/ would move tsc's common root from src/ to the package
 * root and the build would emit dist/src/main.js instead of dist/main.js (every start script and the Dockerfile name dist/main.js).
 * tsconfig.build.json is not owned by this package, so the generator is plain JavaScript.
 *
 * The frontend file is compared by its BODY in --check (the leading comment block is ignored) so the stopgap generator's file and
 * this one's agree on content while the header says which tool wrote it.
 *
 * The drift check belongs in the monorepo CI (`node scripts/gen-access.js --check`, cwd apps/backend). It needs docs/contracts, so it
 * runs in the monorepo, never in the split repositories.
 */
const fs = require('fs');
const path = require('path');

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const HERE = path.resolve(__dirname, '..');
const POLICY = path.resolve(HERE, arg('--policy', '../../docs/contracts/route-policy.json'));
const BACKEND_OUT = path.resolve(HERE, arg('--backend-out', 'src/gateway/access.table.generated.ts'));
const FRONTEND_OUT = path.resolve(HERE, arg('--frontend-out', '../frontend-next/src/auth/access.generated.ts'));
const CHECK = argv.includes('--check');
const NO_FRONTEND = argv.includes('--no-frontend');

const ROLES = ['superadmin', 'admin', 'expert'];
const q = (s) => JSON.stringify(s);

function loadPolicy() {
  const policy = JSON.parse(fs.readFileSync(POLICY, 'utf8'));
  if (policy.version !== 1) throw new Error(`route-policy.json version ${policy.version}: this generator reads version 1`);
  return policy;
}

/** A role set name (all, admin_up, superadmin), a literal list, or one of the words the native routes use. */
function who(setName, id, sets) {
  if (Array.isArray(setName)) return setName;
  if (sets[setName]) return sets[setName];
  if (['public', 'service', 'internal', 'by_kind'].includes(setName)) return setName;
  throw new Error(`route ${id}: unknown role set '${setName}'`);
}

function validate(policy) {
  const ids = new Set();
  for (const r of [...policy.gateway, ...policy.native]) {
    if (ids.has(r.id)) throw new Error(`duplicate route id ${r.id}`);
    ids.add(r.id);
  }
  for (const r of policy.gateway) {
    const roles = who(r.roles, r.id, policy.role_sets);
    for (const x of roles) if (!ROLES.includes(x)) throw new Error(`route ${r.id}: unknown role ${x}`);
    if (!['light', 'heavy', 'ops'].includes(r.class)) throw new Error(`route ${r.id}: unknown class ${r.class}`);
    if (!policy.defaults.classes[r.class]) throw new Error(`route ${r.id}: class ${r.class} has no default timeout`);
    if (!/^\/m\//.test(r.path)) throw new Error(`route ${r.id}: gateway path ${r.path} must start with /m/`);
    if (r.legacy !== undefined && !/^\//.test(r.legacy)) throw new Error(`route ${r.id}: legacy path ${r.legacy} must start with /`);
    // every {param} of the legacy path must exist in the public path, or the translator could not fill it
    const have = new Set([...r.path.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]));
    for (const m of (r.legacy || '').matchAll(/\{([a-z_]+)\}/g)) {
      if (!have.has(m[1])) throw new Error(`route ${r.id}: legacy path uses {${m[1]}} which ${r.path} does not have`);
    }
    if (r.method !== 'GET' && r.csrf !== true) throw new Error(`route ${r.id}: a ${r.method} route must have csrf: true`);
  }
}

function backendText(policy) {
  const sets = policy.role_sets;
  const lines = policy.gateway.map((r) => {
    const f = [
      `id: ${q(r.id)}`, `method: ${q(r.method)}`, `path: ${q(r.path)}`,
      `roles: [${who(r.roles, r.id, sets).map(q).join(', ')}]`,
      `scope: ${q(r.scope)}`, `cls: ${q(r.class)}`, `compute: ${q(r.compute)}`, `answer: ${q(r.answer)}`,
      `audit: ${q(r.audit)}`,
    ];
    if (r.audit_param) f.push(`auditParam: ${q(r.audit_param)}`);
    f.push(`cache: ${q(r.cache)}`, `csrf: ${r.csrf ? 'true' : 'false'}`, `asOf: ${q(r.as_of || 'none')}`);
    if (r.as_of_default) f.push(`asOfDefault: ${q(r.as_of_default)}`);
    if (r.legacy) f.push(`legacy: ${q(r.legacy)}`);
    if (r.returns_202) f.push('returns202: true');
    return `  { ${f.join(', ')} },`;
  });
  const cls = policy.defaults.classes;
  const classLine = (n) => `  ${n}: { timeoutS: ${Number(cls[n].timeout_s)}, semaphore: ${Number(cls[n].semaphore || 0)} },`;
  const ne = policy.not_exposed.map((n) => `  { method: ${q(n.method)}, path: ${q(n.path)} },`);
  return `// GENERATED by apps/backend/scripts/gen-access.js from docs/contracts/route-policy.json. DO NOT EDIT; re-run the generator.
// The web app's menu file (apps/frontend-next/src/auth/access.generated.ts) is written by the same run, so the menu and the gateway
// cannot disagree. A drift check (node scripts/gen-access.js --check) belongs in the monorepo CI.
// Paths are the PUBLIC paths under /api: the browser calls /api/m/<x>; Python serves /m/<x>; \`legacy\` is the path of the old
// service a day-1 route table translates to (Lab :8099, Oracle :8110, monitor :8600).
export const POLICY_VERSION = ${Number(policy.version)};
export const POLICY_SOURCE = ${q('docs/contracts/route-policy.json (status: ' + policy.status + ')')};

export type PolicyRole = 'superadmin' | 'admin' | 'expert';
export type RouteClass = 'light' | 'heavy' | 'ops';
export type AsOfSpelling = 'none' | 'as_of' | 'asof';
export type AnswerKind = 'number' | 'catalog' | 'status' | 'html';
export type AuditKind = 'none' | 'vin' | 'dealer' | 'admin_write';

export interface GatewayRoute {
  id: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Public path under /api, with {param} segments. */
  path: string;
  roles: readonly PolicyRole[];
  /** The scope the signed assertion must carry (identity-assertion.md section 2.1). */
  scope: string;
  cls: RouteClass;
  compute: 'sync' | 'precomputed' | 'per_car' | 'none';
  answer: AnswerKind;
  audit: AuditKind;
  /** Where the audited VIN is read from: a path parameter or a query parameter name. */
  auditParam?: string;
  cache: 'none' | 'stale_on_error';
  csrf: boolean;
  /** The UPSTREAM spelling of the as_of parameter ('asof' on eight library routes). */
  asOf: AsOfSpelling;
  asOfDefault?: 'today' | 'snapshot';
  /** The path of the same route on the old services (day-1 table). Absent: the old services have no such route. */
  legacy?: string;
  returns202?: boolean;
}

export const CLASS_LIMITS: Readonly<Record<RouteClass, { timeoutS: number; semaphore: number }>> = {
${classLine('light')}
${classLine('heavy')}
${classLine('ops')}
};
export const PER_USER_IN_FLIGHT = ${Number(policy.defaults.per_user_in_flight)};
export const PER_USER_RATE_PER_MIN = ${Number(policy.defaults.per_user_rate_per_min)};
export const BODY_LIMIT_BYTES = ${Number(policy.defaults.body_limit_bytes)};

export const GATEWAY_ROUTES: readonly GatewayRoute[] = [
${lines.join('\n')}
];

/** Paths the gateway deliberately does not serve (route-policy.json not_exposed). A request for one is a 404. */
export const NOT_EXPOSED: readonly { method: string; path: string }[] = [
${ne.join('\n')}
];
`;
}

const FRONTEND_HEADER = `// GENERATED by apps/backend/scripts/gen-access.js from docs/contracts/route-policy.json. DO NOT EDIT; re-run the generator.
// The gateway's own table (apps/backend/src/gateway/access.table.generated.ts) is written by the same run, so the menu and the gateway
// cannot disagree. The drift check is \`node scripts/gen-access.js --check\` (cwd apps/backend) in the monorepo CI.
// Paths are relative to /api: the browser calls /api/m/<x> for 'gateway' routes and /api/<x> for 'native' ones.
`;

function frontendText(policy) {
  const sets = policy.role_sets;
  const routes = [];
  for (const r of policy.gateway) {
    routes.push({ id: r.id, area: 'gateway', method: r.method, path: r.path, who: who(r.roles, r.id, sets), scope: r.scope, cls: r.class, csrf: !!r.csrf });
  }
  for (const r of policy.native) {
    routes.push({ id: r.id, area: 'native', method: r.method, path: r.path, who: who(r.target, r.id, sets) });
  }
  for (const r of routes) {
    if (Array.isArray(r.who)) for (const x of r.who) if (!ROLES.includes(x)) throw new Error(`route ${r.id}: unknown role ${x}`);
  }
  const lines = routes.map((r) => {
    const parts = [`id: ${q(r.id)}`, `area: ${q(r.area)}`, `method: ${q(r.method)}`, `path: ${q(r.path)}`,
      `who: ${Array.isArray(r.who) ? '[' + r.who.map(q).join(', ') + ']' : q(r.who)}`];
    if (r.scope) parts.push(`scope: ${q(r.scope)}`);
    if (r.cls) parts.push(`cls: ${q(r.cls)}`);
    if (r.csrf) parts.push('csrf: true');
    return `  { ${parts.join(', ')} },`;
  });
  const body = `export const ACCESS_POLICY_VERSION = ${Number(policy.version)};
export const ACCESS_SOURCE = ${q('docs/contracts/route-policy.json (status: ' + policy.status + ')')};

export type AccessRole = 'superadmin' | 'admin' | 'expert';
export type AccessWho = AccessRole[] | 'public' | 'service' | 'internal' | 'by_kind';
export interface AccessRoute {
  id: string;
  area: 'gateway' | 'native';
  method: string;
  path: string;
  who: AccessWho;
  scope?: string;
  cls?: string;
  csrf?: boolean;
}

export const ACCESS_ROUTES: readonly AccessRoute[] = [
${lines.join('\n')}
];
`;
  return { text: FRONTEND_HEADER + body, body, count: routes.length };
}

/** The text without its leading block of // comment lines (which names the generator and may differ between tools). */
function stripHeader(t) {
  const ls = t.split('\n');
  let i = 0;
  while (i < ls.length && ls[i].startsWith('//')) i++;
  return ls.slice(i).join('\n');
}

function main() {
  const policy = loadPolicy();
  validate(policy);
  const back = backendText(policy);
  const front = frontendText(policy);
  const outs = [{ name: 'gateway table', file: BACKEND_OUT, text: back, cmp: (t) => t }];
  if (!NO_FRONTEND) outs.push({ name: 'web access file', file: FRONTEND_OUT, text: front.text, cmp: stripHeader });
  let drift = 0;
  for (const o of outs) {
    if (CHECK) {
      const have = fs.existsSync(o.file) ? fs.readFileSync(o.file, 'utf8') : '';
      if (o.cmp(have) !== o.cmp(o.text)) {
        console.error(`DRIFT: ${path.relative(process.cwd(), o.file)} (${o.name}) differs from ${path.relative(process.cwd(), POLICY)}: run node scripts/gen-access.js`);
        drift++;
      } else {
        console.log(`ok: ${path.relative(process.cwd(), o.file)} (${o.name}) matches ${path.relative(process.cwd(), POLICY)}`);
      }
    } else {
      fs.mkdirSync(path.dirname(o.file), { recursive: true });
      fs.writeFileSync(o.file, o.text);
      console.log(`wrote ${path.relative(process.cwd(), o.file)} (${o.name})`);
    }
  }
  console.log(`${policy.gateway.length} gateway routes, ${policy.native.length} native routes, ${policy.not_exposed.length} not exposed`);
  if (drift) process.exit(1);
}

try { main(); } catch (e) { console.error(`gen-access: ${e.message}`); process.exit(2); }

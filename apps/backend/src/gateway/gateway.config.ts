import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { readFileSync, statSync } from 'fs';
import { join } from 'path';
import DEFAULT_ROUTES from './gateway.routes.json';

/** Where an upstream sits and how the gateway talks to it. */
export interface UpstreamDef {
  name: string;
  /**
   * legacy:   an old service (Lab :8099, Oracle :8110, monitor :8600). The public path is TRANSLATED to the old path, only GET and HEAD
   *           are ever sent, and no identity header goes with it (the old services have no concept of one).
   * platform: the merged Python app. The public path /m/... is sent unchanged with the signed X-Platform-Identity header.
   */
  kind: 'legacy' | 'platform';
  url: URL;
  /** Most requests the gateway has open to this upstream at once; the rest wait, then 503 busy. Absent: no cap. */
  maxInFlight?: number;
  /** platform only: the status path polled for readiness (never routed for users). */
  readyPath: string;
}

export interface RouteRule {
  match: string;
  /** "/m/vin/" for the rule "/m/vin/*"; null for an exact rule. */
  prefix: string | null;
  to: string;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const KEYS_TOP = new Set(['version', 'notes', 'upstreams', 'rules']);
const KEYS_UP = new Set(['kind', 'url', 'url_env', 'max_in_flight', 'ready_path', 'notes']);
const KEYS_RULE = new Set(['match', 'to', 'notes']);

export class GatewayConfig {
  constructor(
    readonly upstreams: ReadonlyMap<string, UpstreamDef>,
    readonly rules: readonly RouteRule[],
    readonly source: string,
  ) {}

  /** The upstream for a public path ("/m/lab/price"), or null when no rule fits (the table must end with "/m/*"). */
  resolve(publicPath: string): UpstreamDef | null {
    const p = publicPath.replace(/\/+$/, '');
    for (const r of this.rules) {
      const hit = r.prefix === null ? p === r.match : p === r.prefix.slice(0, -1) || p.startsWith(r.prefix);
      if (hit) return this.upstreams.get(r.to) ?? null;
    }
    return null;
  }

  platformUpstreams(): UpstreamDef[] {
    return [...this.upstreams.values()].filter((u) => u.kind === 'platform');
  }

  /** True when at least one rule points at a platform upstream (so the signing key is needed). */
  usesPlatform(): boolean {
    return this.rules.some((r) => this.upstreams.get(r.to)?.kind === 'platform');
  }
}

/** The ports of the live demo's services (and its database). Nothing that runs as a STAGE process may be pointed at one of them. */
const LIVE_PORTS = new Set(['3001', '5190', '5173', '5180', '8099', '8110', '8600', '5432']);

/**
 * A stage process (VIN_STAGE=1) must never read the live demo: the shipped day-1 table names the live Lab, Oracle and monitor, so a stage launcher that forgets to give its own
 * table would send real requests to them. Refused at load, on the first read and on a reload alike, unless the operator says so for this run (ALLOW_LIVE_LEGACY_READS=1,
 * for a parity run the user has approved). Everything else (the live demo itself, Kubernetes) is unaffected: VIN_STAGE is set on stage processes only.
 */
function refuseLiveServiceOnStage(name: string, url: URL, env: (key: string) => string | undefined): void {
  if ((env('ALLOW_LIVE_LEGACY_READS') ?? '').trim() === '1') return;
  if (!LIVE_PORTS.has(url.port)) return;
  if ((env('VIN_STAGE') ?? '').trim() === '1') {
    fail(`upstream "${name}": ${url.host} is a LIVE service port and this is a stage process (VIN_STAGE=1). Point the stage at its own table (tools/stage/gateway-mode.sh models), or set ALLOW_LIVE_LEGACY_READS=1 for an approved parity run`);
  }
  // In EVERY environment a rule that routes to one of the old live services needs an explicit flag. The shipped table routes everything to the
  // local Python app; a legacy table is a deliberate, named choice (GATEWAY_ALLOW_LEGACY=1), never something a missing GATEWAY_ROUTES_FILE falls back to.
  if ((env('GATEWAY_ALLOW_LEGACY') ?? '').trim() !== '1') {
    fail(`upstream "${name}": a rule routes to the old service at ${url.host}. Legacy upstreams need GATEWAY_ALLOW_LEGACY=1 (the default table routes everything to the local Python app)`);
  }
}

function fail(msg: string): never {
  throw new Error(`gateway route table: ${msg}`);
}

function parseUrl(name: string, raw: string, kind: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return fail(`upstream "${name}": "${raw}" is not a URL`);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') fail(`upstream "${name}": the URL must be http or https`);
  if (u.username || u.password) fail(`upstream "${name}": the URL must not carry credentials`);
  if ((u.pathname !== '/' && u.pathname !== '') || u.search || u.hash) fail(`upstream "${name}": the URL is an origin only (scheme, host, port)`);
  if (kind === 'legacy' && !LOOPBACK.has(u.hostname)) {
    fail(`upstream "${name}": a legacy upstream must be on loopback (the old services are never reachable from the network); got ${u.hostname}`);
  }
  return u;
}

/**
 * Validates a parsed route table. Strict on purpose: an unknown key, a rule that names no upstream, a legacy upstream that is not on
 * loopback, a table that does not end with a catch-all, are all refused (a typo must not become a silently different route).
 * Environment keys named by `url_env` are read through `env`.
 */
export function parseGatewayConfig(raw: unknown, env: (key: string) => string | undefined, source: string): GatewayConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('the file is not a JSON object');
  const o = raw as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!KEYS_TOP.has(k)) fail(`unknown key "${k}"`);
  if (o.version !== 1) fail('version must be 1');

  const ups = o.upstreams;
  if (!ups || typeof ups !== 'object' || Array.isArray(ups) || Object.keys(ups).length === 0) fail('"upstreams" must be an object with at least one upstream');
  const upstreams = new Map<string, UpstreamDef>();
  for (const [name, v] of Object.entries(ups as Record<string, unknown>)) {
    if (!/^[a-z][a-z0-9-]{1,30}$/.test(name)) fail(`upstream name "${name}" is not lowercase letters, digits and dashes`);
    if (!v || typeof v !== 'object' || Array.isArray(v)) fail(`upstream "${name}" is not an object`);
    const u = v as Record<string, unknown>;
    for (const k of Object.keys(u)) if (!KEYS_UP.has(k)) fail(`upstream "${name}": unknown key "${k}"`);
    if (u.kind !== 'legacy' && u.kind !== 'platform') fail(`upstream "${name}": kind must be "legacy" or "platform"`);
    let urlRaw = typeof u.url === 'string' ? u.url : '';
    if (u.url_env !== undefined) {
      if (typeof u.url_env !== 'string' || !/^[A-Z][A-Z0-9_]*$/.test(u.url_env)) fail(`upstream "${name}": url_env must be an environment key name`);
      const e = (env(u.url_env) ?? '').trim();
      if (e) urlRaw = e;
    }
    if (!urlRaw) fail(`upstream "${name}": no url`);
    const url = parseUrl(name, urlRaw, u.kind);
    let maxInFlight: number | undefined;
    if (u.max_in_flight !== undefined) {
      if (!Number.isInteger(u.max_in_flight) || (u.max_in_flight as number) < 1 || (u.max_in_flight as number) > 256) fail(`upstream "${name}": max_in_flight must be an integer from 1 to 256`);
      maxInFlight = u.max_in_flight as number;
    }
    let readyPath = '/readyz';
    if (u.ready_path !== undefined) {
      if (typeof u.ready_path !== 'string' || !/^\/[A-Za-z0-9._/-]*$/.test(u.ready_path)) fail(`upstream "${name}": ready_path must be a plain path`);
      readyPath = u.ready_path;
    }
    upstreams.set(name, { name, kind: u.kind, url, maxInFlight, readyPath });
  }

  if (!Array.isArray(o.rules) || o.rules.length === 0) fail('"rules" must be a non-empty list');
  const rules: RouteRule[] = [];
  for (const [i, v] of (o.rules as unknown[]).entries()) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) fail(`rule ${i} is not an object`);
    const r = v as Record<string, unknown>;
    for (const k of Object.keys(r)) if (!KEYS_RULE.has(k)) fail(`rule ${i}: unknown key "${k}"`);
    if (typeof r.match !== 'string' || !/^\/m\/(\*|[a-z0-9_{}./-]+(\/\*)?)$/.test(r.match)) fail(`rule ${i}: match "${String(r.match)}" must be /m/* , /m/<prefix>/* or an exact /m/<path>`);
    if (typeof r.to !== 'string' || !upstreams.has(r.to)) fail(`rule ${i}: "to" must name one of the upstreams (${[...upstreams.keys()].join(', ')})`);
    const prefix = r.match.endsWith('/*') ? r.match.slice(0, -1) : null;
    rules.push({ match: r.match, prefix, to: r.to });
  }
  if (rules[rules.length - 1].match !== '/m/*') fail('the LAST rule must be "/m/*", so every path has an upstream');
  // Only an upstream that a rule actually uses can send a request: the stage's own table keeps the old services DEFINED (so a flip back is one word) but routes nothing to them.
  for (const name of new Set(rules.map((r) => r.to))) {
    const up = upstreams.get(name) as UpstreamDef;
    if (up.kind === 'legacy') refuseLiveServiceOnStage(name, up.url, env);
  }
  return new GatewayConfig(upstreams, rules, source);
}

/**
 * The route table, re-read when the file changes (checked at most once a second), so flipping a rule to another upstream needs no
 * restart. A file that does not parse or validate is NOT applied: the last good table stays in force and the error is reported through
 * status(); only the first load can fail the process (a service must not boot with a table it cannot read).
 *
 * Source file: GATEWAY_ROUTES_FILE, else gateway.routes.json next to this module (nest build emits it into dist/gateway/ because it is
 * imported below; editing that copy is the one-line flip), else the copy compiled into the code.
 */
@Injectable()
export class GatewayConfigService {
  private readonly log = new Logger('Gateway');
  private cfg: GatewayConfig;
  private file: string | null;
  private stamp = '';
  private checkedAt = 0;
  private lastError: string | null = null;
  private loadedAt = Date.now();

  constructor(private readonly config: ConfigService) {
    const explicit = (this.config.get<string>('GATEWAY_ROUTES_FILE') ?? '').trim();
    this.file = explicit || join(__dirname, 'gateway.routes.json');
    this.cfg = this.loadInitial(explicit);
  }

  private env = (k: string): string | undefined => this.config.get<string>(k);

  private loadInitial(explicit: string): GatewayConfig {
    try {
      const text = readFileSync(this.file as string, 'utf8');
      this.stamp = this.stampOf();
      return parseGatewayConfig(JSON.parse(text), this.env, this.file as string);
    } catch (e) {
      if (explicit) throw e; // a named file that cannot be used is an error, never a silent fallback
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      this.file = null;
      return parseGatewayConfig(DEFAULT_ROUTES, this.env, 'built-in');
    }
  }

  private stampOf(): string {
    try {
      const s = statSync(this.file as string);
      return `${s.mtimeMs}:${s.size}`;
    } catch {
      return '';
    }
  }

  /** The table in force now. */
  current(): GatewayConfig {
    const now = Date.now();
    if (this.file && now - this.checkedAt >= 1000) {
      this.checkedAt = now;
      const stamp = this.stampOf();
      if (stamp && stamp !== this.stamp) {
        this.stamp = stamp;
        try {
          const next = parseGatewayConfig(JSON.parse(readFileSync(this.file, 'utf8')), this.env, this.file);
          this.cfg = next;
          this.lastError = null;
          this.loadedAt = now;
          this.log.log(`route table reloaded from ${this.file}: ${next.rules.map((r) => `${r.match}->${r.to}`).join(', ')}`);
        } catch (e) {
          this.lastError = (e as Error).message;
          this.log.error(`route table NOT reloaded (the previous table stays in force): ${this.lastError}`);
        }
      }
    }
    return this.cfg;
  }

  status(): { source: string; loadedAt: string; error: string | null; rules: { match: string; to: string }[] } {
    return {
      source: this.file ?? 'built-in',
      loadedAt: new Date(this.loadedAt).toISOString(),
      error: this.lastError,
      rules: this.cfg.rules.map((r) => ({ match: r.match, to: r.to })),
    };
  }
}

import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { IncomingHttpHeaders, IncomingMessage } from 'http';
import { pipeline, Transform } from 'stream';
import type { Request, Response } from 'express';
import { apiError } from '../common/api-error';
import { getRequestId, RidRequest } from '../common/request-id';
import type { AuthUser } from '../auth/decorators';
import { AuditedRequest, AuditRecorder } from '../audit/audit-recorder';
import {
  assertTableConsistent,
  CLASS_LIMITS,
  fillTemplate,
  GatewayRoute,
  isNotExposed,
  matchRoute,
  mayCallRoute,
  PER_USER_IN_FLIGHT,
} from './access';
import { GATEWAY_AUDIT_SINK, GatewayAuditEvent, GatewayAuditSink } from './audit.port';
import { GatewayConfigService, UpstreamDef } from './gateway.config';
import { AssertionSigner, signerFromEnv } from './identity-signer';
import { KeyedLimiter, LimitRejected } from './limiter';
import { ReadinessProbe, warmingReason } from './readiness';
import { StaleCache } from './stale-cache';
import { callUpstream, UpstreamFailure } from './upstream';
import { errorFromUpstream, isUpstreamFailureStatus } from './upstream-errors';
import { noteHanded } from '../workers/job-access';

/**
 * The gateway: the browser calls /api/m/<path>; this authorises (role of the policy table), maps the request to the upstream the route
 * table names, and streams the answer back. See apps/backend/src/gateway/README.md for the whole contract.
 *
 * Order of events for one request (every refusal is the platform's one error body, with the request id):
 *   1 path -> route (access table); unknown or not exposed: 404                       [JwtAuthGuard and CsrfGuard ran before this]
 *   2 role of the route: 403 forbidden_role
 *   3 as_of: accepted as as_of everywhere, sent in the UPSTREAM's spelling; not a date: 422 as_of_invalid
 *   4 upstream of the route table; a legacy upstream only for GET/HEAD and only for routes it has: else 503 models_unavailable
 *   5 per-user places (3 in flight; a short wait, then 429 concurrency_limited) and per-upstream places (503 busy)
 *   6 a per-car route to a platform upstream that is still building its store: 202 warming (never a verdict)
 *   7 the request goes upstream with ONLY an allow-list of headers: never Authorization, Cookie, X-VC-Csrf, X-Service-Token, or an
 *     X-Platform-Identity the browser sent; a platform upstream gets a fresh ES256 identity (60 s) whose rid equals X-Request-Id
 *   8 the answer is streamed back; an error answer is turned into the one error body (upstream-errors.ts); a failing catalog route is
 *     answered from the last good copy (X-Served-From: cache, Warning: 110 - "stale")
 */
interface Ctx {
  rid: string;
  user: AuthUser;
  route: GatewayRoute | null;
  upstream: string | null;
  servedFrom: string;
  vin?: string;
  started: number;
  done: boolean;
}

/** Headers of the browser's request that go upstream. Everything else, credentials above all, stays here. */
const FORWARD_REQUEST_HEADERS = ['accept', 'if-none-match', 'if-modified-since', 'idempotency-key'];

/** Headers of an upstream answer that never reach the browser. */
const DROP_RESPONSE_HEADERS = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade',
  'set-cookie', 'set-cookie2', 'x-request-id', 'server', 'x-powered-by', 'date', 'location', 'content-location', 'vary',
]);

const CACHEABLE_HEADERS = ['content-type', 'etag', 'last-modified', 'cache-control'];

/**
 * Every /api answer is for one signed-in user: a policy the Python app sends is kept (a model card may be revalidated by its ETag),
 * but never `public`, so no shared cache (a proxy, a CDN) stores it. Without one, the API's default `no-store` stays (configure-app.ts).
 */
export function privateCacheControl(v: string | string[]): string {
  const raw = Array.isArray(v) ? v.join(', ') : String(v);
  const parts = raw.split(',').map((x) => x.trim()).filter((x) => x && !/^public$/i.test(x) && !/^s-maxage=/i.test(x));
  if (!parts.some((x) => /^(private|no-store)$/i.test(x))) parts.unshift('private');
  return parts.join(', ');
}
const ERROR_BODY_LIMIT = 64 * 1024;
const QUERY_MAX = 8192;

/**
 * Requests one user may have in flight on /api/m. The route policy says PER_USER_IN_FLIGHT (3);
 * GATEWAY_PER_USER_IN_FLIGHT overrides it, and the demo instance (VIN_DEMO=1), where the Market
 * page fires ~7 forecasts at once and people share one login, defaults to 8.
 */
const USER_IN_FLIGHT = (() => {
  const n = Number(process.env.GATEWAY_PER_USER_IN_FLIGHT);
  if (Number.isInteger(n) && n > 0 && n <= 64) return n;
  return process.env.VIN_DEMO === '1' ? Math.max(8, PER_USER_IN_FLIGHT) : PER_USER_IN_FLIGHT;
})();

/** A date the way the contract writes it: YYYY-MM-DD and a real calendar day. */
export function isCalendarDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

export interface QueryResult {
  query: string;
  /** The as_of the browser asked for, when it sent a valid one. */
  asOf?: string;
}

/**
 * The query string for the upstream. The raw text is kept as it came (no re-encoding) except for the as_of key, which is renamed to
 * the upstream's spelling: `as_of` is accepted on every route, the library spells it `asof` on eight of them, and the old spelling is
 * still accepted on the routes that spell it as_of (identity contract: the old spelling lives for one release). When both spellings
 * are present as_of wins. A non-empty value that is not a real YYYY-MM-DD day is 422 as_of_invalid (the value is never echoed).
 */
export function mapQuery(raw: string, spelling: 'none' | 'as_of' | 'asof'): QueryResult {
  if (!raw) return { query: '' };
  if (raw.length > QUERY_MAX) throw apiError(414, 'bad_request', 'The query string is too long.');
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(raw)) throw apiError(400, 'bad_request', 'The query string holds a control character.');
  if (spelling === 'none') return { query: raw };
  const decode = (s: string): string => {
    try {
      return decodeURIComponent(s.replace(/\+/g, ' '));
    } catch {
      return s;
    }
  };
  const pairs = raw.split('&').filter((p) => p !== '');
  const key = (p: string): string => decode(p.split('=')[0]);
  const hasNew = pairs.some((p) => key(p) === 'as_of');
  const out: string[] = [];
  let asOf: string | undefined;
  let invalid = false;
  for (const p of pairs) {
    const k = key(p);
    if (k !== 'as_of' && k !== 'asof') {
      out.push(p);
      continue;
    }
    if (k === 'asof' && hasNew) continue; // the new spelling wins
    const eq = p.indexOf('=');
    const value = eq >= 0 ? decode(p.slice(eq + 1)) : '';
    if (value !== '') {
      if (isCalendarDate(value)) asOf = value;
      else invalid = true;
    }
    out.push(`${spelling}${eq >= 0 ? p.slice(eq) : ''}`);
  }
  if (invalid) {
    throw apiError(422, 'as_of_invalid', 'as_of is not a date. Use YYYY-MM-DD.', { details: [{ field: 'as_of', issue: 'as_of_invalid' }] });
  }
  return { query: out.join('&'), asOf };
}

export interface GatewayCounters {
  requests: number;
  byStatus: Record<string, number>;
  staleServed: number;
  upstreamFailures: number;
  rejectedUser: number;
  rejectedUpstream: number;
  warming: number;
}

@Injectable()
export class GatewayService implements OnModuleInit {
  private readonly log = new Logger('Gateway');
  private readonly signer: AssertionSigner | null;
  private readonly users: KeyedLimiter;
  private readonly upstreams: KeyedLimiter;
  private readonly cache: StaleCache;
  private readonly timeoutScale: number;
  readonly probe = new ReadinessProbe();
  private noKeyLogged = false;
  private readonly counters: GatewayCounters = {
    requests: 0,
    byStatus: {},
    staleServed: 0,
    upstreamFailures: 0,
    rejectedUser: 0,
    rejectedUpstream: 0,
    warming: 0,
  };

  constructor(
    private readonly cfg: GatewayConfigService,
    private readonly env: ConfigService,
    @Optional() @Inject(GATEWAY_AUDIT_SINK) private readonly audit?: GatewayAuditSink,
    // The audit row of an audited read is stored BEFORE the first byte (see auditBeforeAnswer). Optional, so the
    // gateway still runs (and its own tests construct it) without AuditModule.
    @Optional() private readonly recorder?: AuditRecorder,
  ) {
    this.signer = signerFromEnv((k) => this.env.get<string>(k));
    const waitMs = this.intEnv('GATEWAY_QUEUE_WAIT_MS', 1500, 0, 30_000);
    const queueMax = this.intEnv('GATEWAY_QUEUE_MAX', 6, 0, 100);
    this.users = new KeyedLimiter(queueMax, waitMs);
    this.upstreams = new KeyedLimiter(this.intEnv('GATEWAY_UPSTREAM_QUEUE_MAX', 32, 0, 1000), waitMs);
    this.cache = new StaleCache(
      this.intEnv('GATEWAY_STALE_CACHE_MB', 32, 1, 512) * 1024 * 1024,
      this.intEnv('GATEWAY_STALE_ENTRY_MB', 4, 1, 64) * 1024 * 1024,
      this.intEnv('GATEWAY_STALE_MAX_AGE_H', 72, 1, 24 * 365) * 3600 * 1000,
    );
    const scale = Number(this.env.get<string>('GATEWAY_TIMEOUT_SCALE') ?? '1');
    this.timeoutScale = Number.isFinite(scale) && scale > 0 && scale <= 10 ? scale : 1;
  }

  private intEnv(key: string, def: number, min: number, max: number): number {
    const raw = (this.env.get<string>(key) ?? '').trim();
    if (!raw) return def;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${key} must be an integer from ${min} to ${max}.`);
    return n;
  }

  /** Boot checks: the access table is consistent, the route table loads, and a table that sends traffic to a platform upstream has a key to sign with. */
  onModuleInit(): void {
    assertTableConsistent();
    const c = this.cfg.current();
    if (c.usesPlatform() && !this.signer) {
      throw new Error('The gateway route table sends traffic to a platform upstream, but ASSERTION_PRIVATE_KEY and ASSERTION_KID are not set. Refusing to start.');
    }
    this.log.log(`gateway ready: ${c.rules.map((r) => `${r.match}->${r.to}`).join(', ')}; identity key ${this.signer ? `kid ${this.signer.kid}` : 'not set (legacy upstreams only)'}`);
  }

  // ------------------------------------------------------------------------------------------------------------------------------
  /** The one entry point: GatewayController calls it for every request under /api/m. */
  async handle(req: Request, res: Response): Promise<void> {
    const rid = getRequestId(req as RidRequest, res);
    const user = (req as Request & { user?: AuthUser }).user;
    if (!user) throw apiError(401, 'auth_required', 'Sign in to continue.');
    const ctx: Ctx = { rid, user, route: null, upstream: null, servedFrom: 'none', started: Date.now(), done: false };
    const releases: Array<() => void> = [];
    const ac = new AbortController();
    res.once('close', () => {
      ac.abort();
      while (releases.length) (releases.pop() as () => void)();
      this.finish(ctx, req, res);
    });

    const originalUrl = req.originalUrl ?? req.url ?? '';
    const qi = originalUrl.indexOf('?');
    const pathOnly = qi >= 0 ? originalUrl.slice(0, qi) : originalUrl;
    const rawQuery = qi >= 0 ? originalUrl.slice(qi + 1) : '';
    const publicPath = pathOnly.replace(/^\/api(?=\/)/, '');

    // 1 route
    const hit = matchRoute(req.method, publicPath);
    if (!hit || isNotExposed(req.method, publicPath)) throw apiError(404, 'not_found', 'We could not find that.');
    const route = hit.route;
    ctx.route = route;
    // Name the real route for the request log and /metrics (health/request-log.middleware.ts), not `/api/m/*`.
    // The template, never the URL: a VIN in the path must not become a label.
    res.locals.routeTemplate = `/api${route.path}`;
    if ('badParam' in hit) {
      throw apiError(route.id.startsWith('vin.') ? 422 : 404, route.id.startsWith('vin.') ? 'validation_failed' : 'not_found',
        route.id.startsWith('vin.') ? 'That is not a VIN.' : 'We could not find that.',
        route.id.startsWith('vin.') ? { details: [{ field: hit.badParam, issue: 'invalid_vin' }] } : {});
    }
    const params = hit.params;

    // 2 role
    if (!mayCallRoute(route, user.role)) {
      throw apiError(403, 'forbidden_role', `Requires role: ${route.roles.join(' or ')}. You are ${user.role}.`, {
        params: { required: route.roles, yourRole: user.role },
      });
    }

    // 3 as_of
    const q = mapQuery(rawQuery, route.asOf);

    // 4 upstream
    const config = this.cfg.current();
    const up = config.resolve(publicPath);
    if (!up) throw apiError(503, 'models_unavailable', 'No service is configured for this route.');
    const isRead = req.method === 'GET' || req.method === 'HEAD';
    if (up.kind === 'legacy') {
      if (!isRead) throw apiError(503, 'models_unavailable', 'This action is not available on the legacy services.');
      if (!route.legacy || route.answer === 'html') {
        throw apiError(503, 'models_unavailable', 'This part of the platform is not connected yet. The rest of the app still works.');
      }
    }
    const upstreamPath = fillTemplate(up.kind === 'legacy' ? (route.legacy as string) : route.path, params);
    const pathAndQuery = q.query ? `${upstreamPath}?${q.query}` : upstreamPath;

    // the VIN to audit (never logged here; given to the audit sink)
    if (route.audit === 'vin' && route.auditParam) {
      const v = params[route.auditParam] ?? new URLSearchParams(rawQuery).get(route.auditParam) ?? undefined;
      if (v) ctx.vin = v.toUpperCase().slice(0, 32);
    }

    // a body only for the routes that have one
    let body: Buffer | undefined;
    if (!isRead) {
      const ct = String(req.headers['content-type'] ?? '');
      const len = Number(req.headers['content-length'] ?? 0);
      if (len > 0 && !/^application\/json\b/i.test(ct)) throw apiError(415, 'bad_request', 'Send the request body as application/json.');
      const b = (req as Request & { body?: unknown }).body;
      body = Buffer.from(JSON.stringify(b && typeof b === 'object' ? b : {}));
    }

    // 5 places
    const limit = USER_IN_FLIGHT;
    try {
      releases.push(await this.users.acquire(String(user.id), limit, ac.signal));
    } catch (e) {
      if (e instanceof LimitRejected && e.reason === 'aborted') return;
      this.counters.rejectedUser++;
      throw apiError(429, 'concurrency_limited', `You already have ${limit} requests running. Wait a moment and try again.`, { retryAfterS: 1, params: { limit } });
    }
    if (up.maxInFlight) {
      try {
        releases.push(await this.upstreams.acquire(up.name, up.maxInFlight, ac.signal));
      } catch (e) {
        if (e instanceof LimitRejected && e.reason === 'aborted') return;
        this.counters.rejectedUpstream++;
        throw apiError(503, 'busy', 'The system is busy. Trying again shortly.', { retryAfterS: 2 });
      }
    }

    // 6 a platform upstream that is still building its store: warming, never a verdict, never an error
    if (up.kind === 'platform' && route.compute === 'per_car') {
      const r = await this.probe.check(up);
      const why = warmingReason(r);
      if (why) {
        this.counters.warming++;
        ctx.servedFrom = 'none';
        await this.auditBeforeAnswer(req, route, 202);
        res.status(202).setHeader('Retry-After', '2');
        res.json({ status: 'warming', rid, poll_after_ms: 2000, retry_after_s: 2, reason_code: why, result_url: originalUrl.slice(0, 2000), snapshot_set_id: null });
        return;
      }
    }

    // 7 upstream request
    const headers = this.upstreamHeaders(req, route, up, rid, user, body);
    const timeoutMs = Math.max(50, Math.round(CLASS_LIMITS[route.cls].timeoutS * 1000 * this.timeoutScale));
    const cacheKey = route.cache === 'stale_on_error' && req.method === 'GET' ? `${route.id}|${pathAndQuery}` : null;
    const deadline = Date.now() + timeoutMs;

    let upRes: IncomingMessage;
    ctx.upstream = up.name; // the log names an upstream only when a request was really sent to it
    try {
      upRes = await callUpstream({ url: up.url, method: req.method === 'HEAD' ? 'HEAD' : req.method, path: pathAndQuery, headers, body, timeoutMs, signal: ac.signal });
    } catch (e) {
      if (!(e instanceof UpstreamFailure)) throw e;
      if (e.kind === 'aborted') return;
      this.counters.upstreamFailures++;
      if (e.kind === 'refused' && up.kind === 'platform') this.probe.markDown(up);
      if (cacheKey && this.serveStale(res, cacheKey, ctx)) return;
      if (e.kind === 'timeout') {
        throw apiError(504, 'upstream_timeout', 'The service did not answer in time. Try again.', { params: { timeout_s: Math.round(timeoutMs / 100) / 10 } });
      }
      if (e.kind === 'refused') throw apiError(503, 'models_unavailable', 'The price service is not reachable right now. Pages that do not need it still work.');
      throw apiError(502, 'upstream_error', 'The service dropped the connection. Try again; if it persists, quote the request id.');
    }

    const status = upRes.statusCode ?? 502;

    // an error answer (and a redirect, which would leak an upstream address): buffer a little, then say it in the platform's words
    if (status >= 400 || (status >= 300 && status !== 304)) {
      const buf = await this.readLimited(upRes, ERROR_BODY_LIMIT, Math.max(100, deadline - Date.now()));
      if (cacheKey && isUpstreamFailureStatus(up.kind, status) && this.serveStale(res, cacheKey, ctx)) return;
      if (status >= 300 && status < 400) {
        throw apiError(502, 'upstream_error', 'The service answered with a redirect. Try again; if it persists, quote the request id.');
      }
      const ra = Number(upRes.headers['retry-after']);
      throw errorFromUpstream({ status, body: buf, kind: up.kind, routeId: route.id, retryAfterS: Number.isFinite(ra) && ra > 0 ? ra : undefined });
    }

    // 8 stream the answer
    try {
      await this.auditBeforeAnswer(req, route, status);
    } catch (e) {
      upRes.destroy(); // nothing has been written to the browser: the refusal below is the whole answer
      throw e;
    }
    await this.streamAnswer(req, res, upRes, { route, up, ctx, q, cacheKey, deadline });
  }

  /**
   * Where the gateway meets the audit module. The audit interceptor runs when the handler returns, which for this streaming
   * handler is after the last byte; the rule ("the row exists when the client has its answer, and a VIN or dealer read whose row
   * cannot be stored is not served") needs the row first. So the gateway records the row itself, after the upstream has answered
   * and before anything is written to the browser, through AuditRecorder.record (which marks req.auditDone: the interceptor then
   * adds nothing). A refusal or an upstream error never gets here: it is thrown, and the interceptor records it as an error.
   * No recorder (AuditModule not registered) or a route that is not audited: nothing happens.
   */
  private async auditBeforeAnswer(req: Request, route: GatewayRoute, status: number): Promise<void> {
    if (!this.recorder || route.audit === 'none') return;
    const stored = await this.recorder.record(req as unknown as AuditedRequest, { outcome: 'ok', status });
    // HEAD is a read too (it is proxied to the same GET route): the same fail-closed rule
    if (stored === false && this.recorder.failClosed && (req.method === 'GET' || req.method === 'HEAD') && (route.audit === 'vin' || route.audit === 'dealer')) {
      throw apiError(500, 'internal_error', 'The request could not be completed.');
    }
  }

  // ------------------------------------------------------------------------------------------------------------------------------
  private upstreamHeaders(req: Request, route: GatewayRoute, up: UpstreamDef, rid: string, user: AuthUser, body?: Buffer): Record<string, string> {
    const h: Record<string, string> = { 'user-agent': 'vin-central-gateway', 'x-request-id': rid, accept: 'application/json' };
    for (const k of FORWARD_REQUEST_HEADERS) {
      const v = req.headers[k];
      if (typeof v !== 'string' || v === '') continue;
      if (k === 'idempotency-key' && (route.method === 'GET' || !/^[A-Za-z0-9._:-]{1,128}$/.test(v))) continue;
      if ((k === 'if-none-match' || k === 'if-modified-since') && route.method !== 'GET') continue;
      if (v.length <= 512) h[k] = v;
    }
    if (body) h['content-type'] = 'application/json';
    if (up.kind === 'platform') {
      if (!this.signer) {
        if (!this.noKeyLogged) {
          this.noKeyLogged = true;
          this.log.error('a route points at a platform upstream but ASSERTION_PRIVATE_KEY is not set: every such request answers 502 upstream_auth_failed');
        }
        throw apiError(502, 'upstream_auth_failed', 'The platform cannot sign its identity for the models service. This is for the operators.');
      }
      h['x-platform-identity'] = this.signer.sign({ id: user.id, email: user.email, role: user.role }, rid);
    }
    return h;
  }

  private async streamAnswer(
    req: Request,
    res: Response,
    upRes: IncomingMessage,
    o: { route: GatewayRoute; up: UpstreamDef; ctx: Ctx; q: QueryResult; cacheKey: string | null; deadline: number },
  ): Promise<void> {
    const { route, up, ctx } = o;
    const status = upRes.statusCode ?? 200;
    const out = this.responseHeaders(upRes.headers);
    // A 202 carries Location: the Nest job URL (jobs-202.md section 4). It is the one Location that passes, and only that shape:
    // any other would be an upstream address.
    const loc = upRes.headers['location'];
    if (status === 202 && typeof loc === 'string' && /^\/api\/jobs\/[js][0-9]{1,18}$/.test(loc)) {
      out['location'] = loc;
      res.locals.jobId = loc.slice('/api/jobs/'.length); // the request log names the job (health/request-log.middleware.ts)
      // this user may poll the (possibly shared) job it was handed (workers/job-access.ts)
      noteHanded(res.locals.jobId, (req as Request & { user?: { email?: string } }).user?.email);
    }
    const upServed = typeof upRes.headers['x-served-from'] === 'string' ? (upRes.headers['x-served-from'] as string) : '';
    if (up.kind === 'legacy') {
      // the day-1 table: the old services know nothing of snapshot sets; say so instead of staying silent (answer-contract.md section 2)
      out['x-served-from'] = 'legacy_upstream';
      if (route.answer === 'number' && !out['x-snapshot-set-id']) out['x-snapshot-set-id'] = 'legacy';
    }
    if (o.q.asOf && route.answer === 'number' && !out['x-as-of']) out['x-as-of'] = o.q.asOf;
    ctx.servedFrom = out['x-served-from'] || upServed || 'none';

    // collect a catalog answer while it streams, to keep the last good copy (a tee in the pipeline; nothing is buffered for the browser)
    let collect: Buffer[] | null = null;
    let collected = 0;
    const cacheable = !!o.cacheKey && status === 200 && !out['content-encoding'] && req.method === 'GET';
    const limit = this.cache.entryLimit;
    let tee: Transform | null = null;
    if (cacheable) {
      collect = [];
      tee = new Transform({
        transform(chunk: Buffer, _enc, cb) {
          if (collect) {
            collected += chunk.length;
            if (collected > limit) collect = null;
            else collect.push(chunk);
          }
          cb(null, chunk);
        },
      });
    }

    res.status(status);
    for (const [k, v] of Object.entries(out)) res.setHeader(k, k.toLowerCase() === 'cache-control' ? privateCacheControl(v) : v);

    const left = Math.max(50, o.deadline - Date.now());
    const timer = setTimeout(() => upRes.destroy(new Error('deadline')), left);
    await new Promise<void>((resolve) => {
      const done = (err?: NodeJS.ErrnoException | null): void => {
        clearTimeout(timer);
        if (err) {
          this.counters.upstreamFailures++;
        } else if (collect && o.cacheKey) {
          const headers: Record<string, string> = {};
          for (const k of CACHEABLE_HEADERS) if (out[k]) headers[k] = out[k];
          this.cache.set(o.cacheKey, { status, headers, body: Buffer.concat(collect), storedAt: Date.now() });
        }
        resolve();
      };
      if (tee) pipeline(upRes, tee, res, done);
      else pipeline(upRes, res, done);
    });
  }

  /** The headers of an upstream answer that may reach the browser (lower-case names). */
  private responseHeaders(h: IncomingHttpHeaders): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(h)) {
      const name = k.toLowerCase();
      if (DROP_RESPONSE_HEADERS.has(name) || name.startsWith('access-control-') || v === undefined) continue;
      out[name] = Array.isArray(v) ? v.join(', ') : v;
    }
    return out;
  }

  private serveStale(res: Response, key: string, ctx: Ctx): boolean {
    const hit = this.cache.get(key);
    if (!hit || res.headersSent) return false;
    for (const [k, v] of Object.entries(hit.headers)) res.setHeader(k, k.toLowerCase() === 'cache-control' ? privateCacheControl(v) : v);
    res.setHeader('X-Served-From', 'cache');
    res.setHeader('Warning', '110 - "stale"');
    res.setHeader('Age', String(Math.max(0, Math.round((Date.now() - hit.storedAt) / 1000))));
    res.status(hit.status).setHeader('Content-Length', String(hit.body.length));
    res.end(hit.body);
    ctx.servedFrom = 'stale';
    this.counters.staleServed++;
    return true;
  }

  /** Reads up to `limit` bytes of an answer (the rest is discarded) within `ms`. */
  private readLimited(r: IncomingMessage, limit: number, ms: number): Promise<Buffer> {
    return new Promise((resolve) => {
      const chunks: Buffer[] = [];
      let size = 0;
      const done = (): void => {
        clearTimeout(t);
        resolve(Buffer.concat(chunks));
      };
      const t = setTimeout(() => {
        r.destroy();
        done();
      }, ms);
      r.on('data', (c: Buffer) => {
        size += c.length;
        if (size <= limit) chunks.push(c);
      });
      r.on('end', done);
      r.on('error', done);
      r.on('close', done);
    });
  }

  /** Once per request, after the answer has gone: the log line and the audit event. */
  private finish(ctx: Ctx, req: Request, res: Response): void {
    if (ctx.done) return;
    ctx.done = true;
    const status = res.statusCode;
    const ms = Date.now() - ctx.started;
    this.counters.requests++;
    const k = String(status);
    this.counters.byStatus[k] = (this.counters.byStatus[k] ?? 0) + 1;
    // one JSON line; the route id, never the URL (a query string can carry a VIN)
    this.log.log(JSON.stringify({ ev: 'gateway', rid: ctx.rid, user: ctx.user.id, role: ctx.user.role, route: ctx.route?.id ?? null, upstream: ctx.upstream, status, ms, served_from: ctx.servedFrom }));
    const r = ctx.route;
    if (r && r.audit !== 'none' && this.audit) {
      const ev: GatewayAuditEvent = {
        rid: ctx.rid, userId: ctx.user.id, email: ctx.user.email, role: ctx.user.role, routeId: r.id, kind: r.audit,
        vin: ctx.vin, method: req.method, status, servedFrom: ctx.servedFrom, ms,
      };
      try {
        const p = this.audit.record(ev);
        if (p && typeof (p as Promise<void>).catch === 'function') (p as Promise<void>).catch((e: unknown) => this.log.error(`audit sink failed: ${(e as Error).message}`));
      } catch (e) {
        this.log.error(`audit sink failed: ${(e as Error).message}`);
      }
    } else if (r && r.audit !== 'none') {
      this.log.debug(`no audit sink: ${r.audit} read of ${r.id} rid=${ctx.rid}`);
    }
  }

  /** For /api/health/* and /metrics: what the gateway knows about its upstreams and its own load. */
  async status(refresh = false): Promise<{
    rules: { match: string; to: string }[];
    table: { source: string; loadedAt: string; error: string | null };
    upstreams: { name: string; kind: string; url: string; inFlight: number; ready?: boolean; reachable?: boolean; reason?: string | null; skewS?: number | null }[];
    staleCache: { entries: number; bytes: number };
    counters: GatewayCounters;
  }> {
    const c = this.cfg.current();
    const ups = [];
    for (const u of c.upstreams.values()) {
      const base = { name: u.name, kind: u.kind, url: u.url.origin, inFlight: this.upstreams.active(u.name) };
      if (u.kind === 'platform') {
        const r = refresh ? await this.probe.check(u, 0) : (this.probe.last(u) ?? (await this.probe.check(u)));
        ups.push({ ...base, ready: r.ready, reachable: r.reachable, reason: r.reason, skewS: r.skewS });
      } else {
        ups.push(base);
      }
    }
    const st = this.cfg.status();
    return { rules: st.rules, table: { source: st.source, loadedAt: st.loadedAt, error: st.error }, upstreams: ups, staleCache: this.cache.stats(), counters: this.counters };
  }
}

import { HttpException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import type { IncomingMessage } from 'http';
import { CLASS_LIMITS, fillTemplate, GATEWAY_ROUTES, GatewayRoute, mayCallRoute } from '../gateway/access';
import { GatewayConfigService } from '../gateway/gateway.config';
import { AssertionSigner, signerFromEnv } from '../gateway/identity-signer';
import { KeyedLimiter, LimitRejected } from '../gateway/limiter';
import { callUpstream, UpstreamFailure } from '../gateway/upstream';
import { errorFromUpstream } from '../gateway/upstream-errors';

/**
 * A module step that ended without data, with the reason code the report stores (vin-report.md section 3.2).
 * `state` is the module status it maps to (failed unless said otherwise).
 */
export class ReportStepError extends Error {
  constructor(
    readonly reason: string,
    message: string,
    readonly state: 'failed' | 'skipped' | 'needs_role' | 'not_configured' = 'failed',
    readonly httpStatus?: number,
    /** What the module still shows in place of numbers (a last CarFax attempt, the bid before repair). */
    readonly payload?: unknown,
  ) {
    super(message);
  }
}

export interface ReportActor {
  id: number;
  email: string;
  role: string;
}

export interface GatewayAnswer {
  status: number;
  body: any;
  routeId: string;
  meta: { snapshotSetId: string | null; servedFrom: string | null; asOf: string | null; ms: number };
}

const BODY_LIMIT = 8 * 1024 * 1024;
const POLL_202_MAX_MS = 120_000;

/**
 * GatewayService.call(routeId, params, actor) of the design (section 2.3), kept INSIDE the reports module so that the gateway's
 * own file is not edited by this work package: it reuses the same pieces the streaming proxy uses - the generated route table
 * (only route ids present there can be called), the route-table config (upstream of the path), the ES256 identity signer (the
 * report's creator is the subject, so Python's scope checks and VIN audit apply), callUpstream and the upstream error mapping.
 *
 * Differences from GatewayService.handle, documented in the hand-off: its semaphores are private to that service, so report
 * calls take places in a limiter of their own (heavy class: CLASS_LIMITS.heavy.semaphore = 4 across all reports of this process;
 * light: 16); they do NOT share the interactive users' heavy places. A 202 is followed by repeating the original request (the
 * result_url of jobs-202.md) every poll_after_ms (1 to 5 s) for up to 120 s, then upstream_timeout.
 */
@Injectable()
export class ReportGateway {
  private readonly signer: AssertionSigner | null;
  private readonly places = new KeyedLimiter(64, 60_000);
  private readonly timeoutScale: number;

  constructor(
    private readonly cfg: GatewayConfigService,
    env: ConfigService,
  ) {
    this.signer = signerFromEnv((k) => env.get<string>(k));
    const scale = Number(env.get<string>('GATEWAY_TIMEOUT_SCALE') ?? '1');
    this.timeoutScale = Number.isFinite(scale) && scale > 0 && scale <= 10 ? scale : 1;
  }

  route(routeId: string): GatewayRoute {
    const r = GATEWAY_ROUTES.find((x) => x.id === routeId);
    if (!r) throw new ReportStepError('upstream_error', `route ${routeId} is not in the route table`);
    return r;
  }

  mayCall(routeId: string, role: string): boolean {
    const r = GATEWAY_ROUTES.find((x) => x.id === routeId);
    return !!r && mayCallRoute(r, role);
  }

  /**
   * One GET through the route table. `params` fills {name} path segments first; the rest become the query. `as_of` is sent in the
   * upstream's spelling and only to routes that take one.
   */
  async call(routeId: string, params: Record<string, string | number | boolean | null | undefined>, actor: ReportActor, signal?: AbortSignal): Promise<GatewayAnswer> {
    const route = this.route(routeId);
    if (route.method !== 'GET') throw new ReportStepError('upstream_error', `route ${routeId} is not a read`);
    if (!mayCallRoute(route, actor.role)) {
      throw new ReportStepError('needs_role', `Requires role: ${route.roles.join(' or ')}.`, 'needs_role');
    }
    const pathParams: Record<string, string> = {};
    const query = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === null || v === '') continue;
      if (route.path.includes(`{${k}}`)) {
        pathParams[k] = String(v);
        continue;
      }
      if (k === 'as_of') {
        if (route.asOf === 'none') continue;
        query.set(route.asOf, String(v));
        continue;
      }
      query.set(k, String(v));
    }
    const publicPath = fillTemplate(route.path, pathParams);
    const up = this.cfg.current().resolve(publicPath);
    if (!up) throw new ReportStepError('models_unavailable', 'No service is configured for this route.');
    if (up.kind === 'legacy' && (!route.legacy || route.answer === 'html')) {
      throw new ReportStepError('models_unavailable', 'This part of the platform is not connected on this instance.');
    }
    const upstreamPath = up.kind === 'legacy' ? fillTemplate(route.legacy as string, pathParams) : publicPath;
    const qs = query.toString();
    const pathAndQuery = qs ? `${upstreamPath}?${qs}` : upstreamPath;

    const cls = route.cls;
    let release: (() => void) | null = null;
    try {
      release = await this.places.acquire(`class:${cls}`, CLASS_LIMITS[cls].semaphore, signal);
    } catch (e) {
      if (e instanceof LimitRejected) throw new ReportStepError('busy', 'The models service is busy; the report could not get a place in time.');
      throw e;
    }
    const started = Date.now();
    const pollDeadline = started + POLL_202_MAX_MS;
    try {
      for (;;) {
        const rid = randomUUID();
        const headers: Record<string, string> = { 'user-agent': 'vin-central-report', 'x-request-id': rid, accept: 'application/json' };
        if (up.kind === 'platform') {
          if (!this.signer) throw new ReportStepError('upstream_auth_failed', 'The platform cannot sign its identity for the models service.');
          headers['x-platform-identity'] = this.signer.sign({ id: actor.id, email: actor.email, role: actor.role }, rid);
        }
        const timeoutMs = Math.max(50, Math.round(CLASS_LIMITS[cls].timeoutS * 1000 * this.timeoutScale));
        let res: IncomingMessage;
        try {
          res = await callUpstream({ url: up.url, method: 'GET', path: pathAndQuery, headers, timeoutMs, signal });
        } catch (e) {
          if (e instanceof UpstreamFailure) {
            if (e.kind === 'timeout') throw new ReportStepError('upstream_timeout', 'The service did not answer in time.');
            if (e.kind === 'refused') throw new ReportStepError('models_unavailable', 'The models service is not reachable right now.');
            if (e.kind === 'aborted') throw new ReportStepError('cancelled', 'Cancelled.', 'skipped');
            throw new ReportStepError('upstream_error', 'The service dropped the connection.');
          }
          throw e;
        }
        const buf = await readBody(res, BODY_LIMIT, timeoutMs);
        const status = res.statusCode ?? 502;
        if (status === 202) {
          const j = parseJson(buf) as Record<string, unknown> | null;
          if (Date.now() > pollDeadline) throw new ReportStepError('upstream_timeout', 'The answer was still being computed after 120 s.');
          const wait = Math.min(5000, Math.max(1000, Number(j?.poll_after_ms) || 2000));
          await sleep(wait, signal);
          continue;
        }
        if (status >= 300) {
          const ra = Number(res.headers['retry-after']);
          const err = errorFromUpstream({ status, body: buf, kind: up.kind, routeId: route.id, retryAfterS: Number.isFinite(ra) && ra > 0 ? ra : undefined }) as HttpException;
          const r = err.getResponse() as { code?: string; message?: string };
          throw new ReportStepError(r.code ?? 'upstream_error', r.message ?? 'The service answered with an error.', 'failed', status);
        }
        const body = parseJson(buf);
        if (body === null && buf.length) throw new ReportStepError('upstream_error', 'The service answered with something that is not JSON.');
        const h = res.headers;
        const metaBody = (body && typeof body === 'object' ? (body as Record<string, any>).meta : null) ?? null;
        const snap = (typeof h['x-snapshot-set-id'] === 'string' ? h['x-snapshot-set-id'] : null) ??
          (metaBody && metaBody.snapshot_set_id != null ? String(metaBody.snapshot_set_id) : null);
        return {
          status,
          body,
          routeId: route.id,
          meta: {
            snapshotSetId: snap,
            servedFrom: (typeof h['x-served-from'] === 'string' ? h['x-served-from'] : null) ?? (metaBody?.served_from ?? null),
            asOf: (typeof h['x-as-of'] === 'string' ? h['x-as-of'] : null) ?? (metaBody?.as_of ?? null),
            ms: Date.now() - started,
          },
        };
      }
    } finally {
      if (release) release();
    }
  }
}

function parseJson(b: Buffer): unknown {
  if (!b.length) return null;
  try {
    return JSON.parse(b.toString('utf8'));
  } catch {
    return null;
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new ReportStepError('cancelled', 'Cancelled.', 'skipped'));
    }, { once: true });
  });
}

function readBody(r: IncomingMessage, limit: number, ms: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(t);
      if (err) reject(err);
      else resolve(Buffer.concat(chunks));
    };
    const t = setTimeout(() => {
      r.destroy();
      finish(new ReportStepError('upstream_timeout', 'The service did not finish its answer in time.'));
    }, ms);
    r.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        r.destroy();
        finish(new ReportStepError('upstream_error', 'The answer is too large for a report.'));
        return;
      }
      chunks.push(c);
    });
    r.on('end', () => finish());
    r.on('error', () => finish(new ReportStepError('upstream_error', 'The service dropped the connection.')));
  });
}

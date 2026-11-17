import type { NextFunction, Request, Response } from 'express';
import { MetricsService } from './metrics.service';
import { requestContext } from './request-context';

/** Optional provider token: where request lines go (tests replace it; the default is stdout). */
export const REQUEST_LOG_SINK = 'REQUEST_LOG_SINK';
export type LogSink = (line: string) => void;
export const stdoutSink: LogSink = (line) => {
  process.stdout.write(`${line}\n`);
};

type Req = Request & {
  rid?: string;
  user?: { id?: number; role?: string };
  serviceClient?: { name?: string };
};

/**
 * The label of a request in the log and in the metrics: the route TEMPLATE Express matched (`/api/dealers/:id`), never the URL.
 * The gateway (a catch-all) may name the real route by setting `res.locals.routeTemplate` (for example `/api/m/vin/{vin}`).
 */
export function routeLabel(req: Req, res: Response): string {
  const fromGateway = (res.locals as { routeTemplate?: unknown } | undefined)?.routeTemplate;
  if (typeof fromGateway === 'string' && fromGateway) return fromGateway.slice(0, 120);
  const tpl = req.route?.path;
  if (typeof tpl === 'string') return tpl;
  const path = String(req.originalUrl ?? req.url ?? '').split('?')[0];
  if (path.startsWith('/api/m/')) return '/api/m/*';
  return path.startsWith('/api') ? 'unmatched' : 'static';
}

export interface RequestLogOptions {
  /** REQUEST_LOG=false turns the lines off (the metrics stay). */
  enabled: boolean;
  sink: LogSink;
  metrics?: MetricsService;
}

const PROBE = /^\/api\/health\/(live|ready)$/;

/**
 * One JSON line per request, written when the response ends:
 *   {ts, level, msg:"request", rid, user, role, method, route, status, ms[, bytes, cache, job, snapshot_set_id]}
 * `user` is the user id (or the service client's name), `route` the template, `cache` the X-Served-From of an answer that did not
 * come from the origin, `job` the job id a 202 pointed at (res.locals.jobId), `snapshot_set_id` the one the answer carries.
 * Never written: the query string, a header, a cookie, a body, an email. A successful probe is not logged (it would be a line
 * every few seconds from every pod); a failing one is.
 *
 * The middleware also opens the AsyncLocalStorage scope that gives every other log line of the request its `rid`.
 */
export function requestLogMiddleware(opts: RequestLogOptions) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const r = req as Req;
    const t0 = process.hrtime.bigint();
    res.once('finish', () => {
      const seconds = Number(process.hrtime.bigint() - t0) / 1e9;
      const route = routeLabel(r, res);
      opts.metrics?.observe(req.method, route, res.statusCode, seconds);
      if (!opts.enabled) return;
      const path = String(req.originalUrl ?? '').split('?')[0];
      if (PROBE.test(path) && res.statusCode === 200) return;
      const served = res.getHeader('x-served-from');
      const snap = res.getHeader('x-snapshot-set-id');
      const job = (res.locals as { jobId?: unknown } | undefined)?.jobId;
      const len = Number(res.getHeader('content-length'));
      const line: Record<string, unknown> = {
        ts: new Date().toISOString(),
        level: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
        msg: 'request',
        rid: r.rid ?? null,
        user: r.user?.id ?? r.serviceClient?.name ?? null,
        role: r.user?.role ?? (r.serviceClient ? 'service' : null),
        method: req.method,
        route,
        status: res.statusCode,
        ms: Math.round(seconds * 10000) / 10,
      };
      if (Number.isFinite(len) && len >= 0) line.bytes = len;
      if (typeof served === 'string' && served && served !== 'origin') line.cache = served;
      if (typeof job === 'string' || typeof job === 'number') line.job = job;
      if (typeof snap === 'string' && snap) line.snapshot_set_id = snap;
      try {
        opts.sink(JSON.stringify(line));
      } catch {
        /* a broken log sink never fails a request */
      }
    });
    requestContext.run({ rid: r.rid ?? '' }, () => next());
  };
}

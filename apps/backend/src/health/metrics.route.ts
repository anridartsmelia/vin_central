import { createHash, timingSafeEqual } from 'crypto';
import type { Request, Response } from 'express';
import { MetricsService } from './metrics.service';

export interface MetricsRouteOptions {
  /** METRICS_ENABLED (default true). */
  enabled: boolean;
  /** METRICS_TOKEN: when set, the scrape must send `Authorization: Bearer <it>`. The value is never logged or returned. */
  token: string | null;
  /** METRICS_ALLOW_FORWARDED=true: answer a request that came through a reverse proxy (it has X-Forwarded-* headers). Default false. */
  allowForwarded: boolean;
}

export const FORWARD_HEADERS = ['x-forwarded-for', 'forwarded', 'x-real-ip', 'x-forwarded-host', 'x-forwarded-proto'];

const digest = (s: string): Buffer => createHash('sha256').update(s).digest();

/**
 * Who may read /metrics. The endpoint is on the SERVICE port and is not part of the /api surface that ingress and the web nginx
 * route; "internal port only" is enforced here as well, because a backend ingress that forwards every path would otherwise
 * publish it. With METRICS_TOKEN set a bearer token decides. Without it, a request that carries any proxy header is refused
 * (kubelet, Prometheus and curl on the host or pod network send none; a proxy always adds one).
 */
export function metricsAllowed(req: Pick<Request, 'headers'>, opts: MetricsRouteOptions): boolean {
  if (!opts.enabled) return false;
  if (opts.token) {
    const h = req.headers.authorization;
    const m = typeof h === 'string' ? /^Bearer +(\S+)$/i.exec(h.trim()) : null;
    return !!m && timingSafeEqual(digest(m[1]), digest(opts.token));
  }
  if (opts.allowForwarded) return true;
  return !FORWARD_HEADERS.some((h) => req.headers[h] !== undefined);
}

/** The express handler of GET /metrics. A refusal looks exactly like an unknown route. */
export function metricsHandler(metrics: MetricsService, opts: MetricsRouteOptions) {
  return async (req: Request, res: Response): Promise<void> => {
    if (!metricsAllowed(req, opts)) {
      const rid = (req as Request & { rid?: string }).rid ?? null;
      res.status(404).json({ statusCode: 404, error: 'Not Found', message: 'Not found.', code: 'not_found', rid });
      return;
    }
    try {
      const body = await metrics.render();
      res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      // end(), not send(): send() would add "; charset=utf-8" and reorder the media type Prometheus expects
      res.status(200).end(body);
    } catch {
      res.status(500).json({ statusCode: 500, error: 'Internal Server Error', message: 'Something went wrong on our side.', code: 'internal_error', rid: (req as Request & { rid?: string }).rid ?? null });
    }
  };
}

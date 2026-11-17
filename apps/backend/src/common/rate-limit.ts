import { ExecutionContext, Injectable } from '@nestjs/common';
import { ThrottlerGuard, ThrottlerLimitDetail, ThrottlerModuleOptions } from '@nestjs/throttler';
import { apiError } from './api-error';
import { matchRoute } from '../gateway/access';

/**
 * Requests per minute per user on /api/m, the gateway's routes (docs/contracts/identity-assertion.md section 1: Throttling).
 * 120 by contract; M_RATE_LIMIT_PER_MIN overrides it, and the demo instance (VIN_DEMO=1), where several people may
 * share one login and one page (Learn > Methods) makes ~60 calls, defaults to 600.
 */
export const M_RATE_LIMIT = positiveInt(process.env.M_RATE_LIMIT_PER_MIN, process.env.VIN_DEMO === '1' ? 600 : 120);

function positiveInt(raw: string | undefined, dflt: number): number {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 && n <= 100_000 ? n : dflt;
}
export const M_RATE_WINDOW_MS = 60_000;

/** /api/m and everything under it; not /api/models or /api/mine. */
const M_PATH = /^\/api\/m(\/|$)/;

export function isGatewayPath(url: string | undefined): boolean {
  return M_PATH.test((url ?? '').split('?')[0]);
}

/**
 * Options of the throttler module: ONE named limiter, "m", 120 per minute,
 * applied only to /api/m. Every other route is skipped (the login form has
 * its own failure-counting throttle in auth/login-throttle.service.ts, which
 * counts failures, not attempts; an office signing in on Monday morning must
 * not be throttled by its own successes).
 */
/**
 * Light reads of the gateway get their own, larger budget per user: GET routes of the light class that log nothing (audit none) and
 * compute nothing per car (catalogs, model cards, the glossary, vinprice/meta, the precomputed market series and forecasts). One person
 * opening Learn > Methods or the Market page fires dozens of them at once; the re-probe measured 12,865 answers 429 on stage, mostly
 * /m/models/{card_id} (1,723) and /m/lab/forward (876), from ordinary browsing. These answers are cheap or served from Python's caches,
 * and the per-user in-flight limit (GATEWAY_PER_USER_IN_FLIGHT) still bounds what one user runs at once. Every other gateway call
 * (per-car estimates, VIN-audited reads, ops pages, every write) keeps the contract's 120 per minute.
 * M_READ_RATE_LIMIT_PER_MIN overrides the read budget (default 600; 1200 on the demo instance).
 */
export const M_READ_RATE_LIMIT = positiveInt(process.env.M_READ_RATE_LIMIT_PER_MIN, process.env.VIN_DEMO === '1' ? 1200 : 600);

export function isLightGatewayRead(method: string | undefined, url: string | undefined): boolean {
  const m = String(method ?? '').toUpperCase();
  if (m !== 'GET' && m !== 'HEAD') return false;
  const p = (url ?? '').split('?')[0];
  if (!M_PATH.test(p)) return false;
  const hit = matchRoute(m, p.slice('/api'.length));
  if (!hit || 'badParam' in hit) return false;
  const r = hit.route;
  // A route that may answer 202 starts work, so it keeps the 120 budget, EXCEPT a precomputed one: /m/lab/forward answers 202 only
  // while its cached forecast warms, and it is exactly the read the re-probe saw throttled by ordinary browsing (876 of the 429s).
  return r.method === 'GET' && r.cls === 'light' && r.audit === 'none' && r.compute !== 'per_car' && (!r.returns202 || r.compute === 'precomputed');
}

export const THROTTLER_OPTIONS: ThrottlerModuleOptions = {
  throttlers: [
    {
      name: 'm',
      ttl: M_RATE_WINDOW_MS,
      limit: M_RATE_LIMIT,
      skipIf: (ctx: ExecutionContext) => {
        const req = ctx.switchToHttp().getRequest();
        return !isGatewayPath(req.originalUrl) || isLightGatewayRead(req.method, req.originalUrl);
      },
    },
    {
      name: 'mread',
      ttl: M_RATE_WINDOW_MS,
      limit: M_READ_RATE_LIMIT,
      skipIf: (ctx: ExecutionContext) => {
        const req = ctx.switchToHttp().getRequest();
        return !isLightGatewayRead(req.method, req.originalUrl);
      },
    },
  ],
};

/**
 * Per-user rate limit for /api/m. It is registered AFTER the JWT guard so
 * `req.user` exists and the key is the user, not the address: two experts
 * behind one office address do not share a budget. (An unauthenticated
 * request never gets here: the JWT guard has already answered 401.)
 *
 * The answer is the platform's error body: 429 `rate_limited` with
 * retry_after_s and the Retry-After header, never the library's plain text.
 */
@Injectable()
export class GatewayRateLimitGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    return req.user?.id !== undefined ? `user:${req.user.id}` : `ip:${req.ip}`;
  }

  protected async throwThrottlingException(_context: ExecutionContext, detail: ThrottlerLimitDetail): Promise<void> {
    // The library reports these in seconds.
    const wait = Math.max(1, Math.ceil(detail.timeToBlockExpire || detail.timeToExpire || 60));
    throw apiError(429, 'rate_limited', `Too many requests. Try again in ${wait} s.`, {
      retryAfterS: wait,
      params: { n: wait, limit: detail.limit },
    });
  }
}

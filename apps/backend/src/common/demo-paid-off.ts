import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';

/**
 * Per provider: on an instance that runs no scrapers (the demo, DEMO_PAID_OFF=true),
 * every button that would queue scraping or worker-fleet work is refused up front with 503 `provider_not_configured`,
 * instead of queueing work no worker will ever take (a stuck "1 waiting" queue) or failing later with a bare 500.
 *
 * The PAID providers are switched per key on such an instance: a paid route is let through exactly when its provider
 * key is set (API Auctions: APIAUCTIONS_API_TOKEN; CarFax: CARFAX_USER and CARFAX_PASSWORD), and refused otherwise.
 * The per-VIN collection itself (collection.service.ts) skips AutoHelperBot there with a clear reason, because that
 * source is a scrape job for the worker fleet.
 *
 * GET /api/collect/status (CollectionController) tells the web app the same thing, so it can disable the buttons for
 * every role before anyone clicks.
 */

/** POST/PUT/PATCH paths (after /api) of scraping and worker-queue work: always refused when DEMO_PAID_OFF=true. */
const SCRAPE_REFUSED: RegExp[] = [
  /^\/api\/autohelperbot\/collect$/,
  /^\/api\/myauto\/(collect|sync|ingest)$/,
  /^\/api\/scrape\/[^/]+$/,
  /^\/api\/import\/[^/]+$/,
  /^\/api\/discovery\/scan$/,
  /^\/api\/workers\/jobs$/,
  /^\/api\/gathering\/dead-letters\/[^/]+\/retry$/,
];

type Env = NodeJS.ProcessEnv;
const isSet = (env: Env, k: string) => !!String(env[k] ?? '').trim();

export const hasApiAuctionsKey = (env: Env = process.env) => isSet(env, 'APIAUCTIONS_API_TOKEN');
export const hasCarfaxKeys = (env: Env = process.env) => isSet(env, 'CARFAX_USER') && isSet(env, 'CARFAX_PASSWORD');
export const hasAiKey = (env: Env = process.env) => isSet(env, 'ANTHROPIC_API_KEY') || isSet(env, 'ANTHROPIC_AUTH_TOKEN');

/** POST/PUT/PATCH paths of the paid providers: let through when DEMO_PAID_OFF=true only if the provider key is set. */
const PAID_ROUTES: { re: RegExp; keyed: (env: Env) => boolean }[] = [
  { re: /^\/api\/collect\/(submit|vin)$/, keyed: hasApiAuctionsKey },
  { re: /^\/api\/carfax\/collect$/, keyed: hasCarfaxKeys },
];

export function paidOff(env: Env = process.env): boolean {
  return String(env.DEMO_PAID_OFF ?? '').trim().toLowerCase() === 'true';
}

/** True when this request is refused on an instance with DEMO_PAID_OFF=true (the caller checks paidOff() first). */
export function refusedWhenPaidOff(method: string | undefined, url: string | undefined, env: Env = process.env): boolean {
  const m = String(method ?? 'GET').toUpperCase();
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return false;
  const p = String(url ?? '').split('?')[0].replace(/\/+$/, '');
  if (SCRAPE_REFUSED.some((r) => r.test(p))) return true;
  const paid = PAID_ROUTES.find((r) => r.re.test(p));
  return !!paid && !paid.keyed(env);
}

/** Message of the AutoHelperBot step of a per-VIN collection on an instance without scrapers. */
export const AHB_OFF_MESSAGE =
  'AutoHelperBot is switched off on this instance (no scraper worker runs here); collected without it.';

/** Whether a per-VIN collection may run the worker-fleet scrape (AutoHelperBot) on this instance. */
export function scrapersOn(env: Env = process.env): boolean {
  return !paidOff(env);
}

/** What GET /api/collect/status answers. Key VALUES are never read out, only whether they are set. */
export function collectStatus(env: Env = process.env) {
  const off = paidOff(env);
  const apiauctions = hasApiAuctionsKey(env);
  const carfax = hasCarfaxKeys(env);
  return {
    // true when no paid source can run here (an older web app disables every collect button on it)
    paid_off: !apiauctions && !carfax,
    // DEMO_PAID_OFF itself: scraping and worker-queue work are refused on this instance
    demo_paid_off: off,
    scrapers: !off,
    apiauctions,
    carfax,
    autohelperbot: !off,
    ai: hasAiKey(env),
  };
}

type Req = { method?: string; originalUrl?: string; url?: string; rid?: string };
type Res = { status(n: number): Res; setHeader(k: string, v: string): unknown; json(b: unknown): unknown };

/** Kept for tests and tools; the app uses PaidOffGuard (after authentication and roles) since the security verify. */
export function paidOffMiddleware() {
  return (req: Req, res: Res, next: () => void) => {
    if (!paidOff() || !refusedWhenPaidOff(req.method, req.originalUrl ?? req.url)) return next();
    res.status(503).json(paidOffBody(req.rid));
  };
}

/** The 503 body of a refused source (unchanged; the web app matches `provider_not_configured`). */
export function paidOffBody(rid: string | null | undefined) {
  return {
    statusCode: 503,
    error: 'Service Unavailable',
    message: 'This source is switched off on this instance (no provider key, no scrapers).',
    code: 'provider_not_configured',
    rid: rid ?? null,
  };
}

/**
 * The paid-off refusal as the LAST global guard (app.module.ts, after CsrfGuard, JwtAuthGuard, RolesGuard and the gateway
 * limit): an unauthenticated caller gets 401 and an expert on an admin route gets 403 (with its audit row) exactly as on any
 * other instance; only a caller who may use the route learns that the source is off (security verify finding 'Demo paid-off
 * refusal answers before authentication and role checks'). It writes the same 503 body the middleware wrote, then stops the
 * request (the exception filter sees the answer is sent and only ends the connection).
 */
@Injectable()
export class PaidOffGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http' || !paidOff()) return true;
    const req = context.switchToHttp().getRequest<Req>();
    if (!refusedWhenPaidOff(req.method, req.originalUrl ?? req.url)) return true;
    const res = context.switchToHttp().getResponse<Res & { headersSent?: boolean }>();
    if (!res.headersSent) res.status(503).json(paidOffBody(req.rid));
    return false;
  }
}

import { Logger, ValidationError, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { apiError, ErrorDetail } from './api-error';
import { bodyParserMiddleware, type CallerCheck } from './body-limits';
import { ServiceTokenService } from '../auth/service-token.service';
import { requestIdMiddleware } from './request-id';
import { pageCsp } from './web-static';
import { readSessionConfig } from '../auth/session';

/** The value express wants for `trust proxy` from the TRUST_PROXY string: "2" is two hops, "true"/"false", or a subnet list. */
export function parseTrustProxy(raw: string | undefined): boolean | number | string | undefined {
  const v = (raw ?? '').trim();
  if (!v) return undefined;
  if (v.toLowerCase() === 'true') return true;
  if (v.toLowerCase() === 'false') return false;
  if (/^\d+$/.test(v)) return Number(v);
  return v;
}

/** FRONTEND_ORIGIN as an exact list of origins (comma separated). "*" is refused: credentials are on and the CSRF header relies on the allow-list. */
export function parseOrigins(raw: string): string[] {
  const list = raw.split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
  if (list.some((o) => o === '*' || o === 'null')) {
    throw new Error('FRONTEND_ORIGIN must be an exact list of origins, never "*": the session cookie and the X-VC-Csrf header depend on it.');
  }
  return list;
}

/** `camelCase` -> `snake_case`, for the `issue` of a validation detail (class-validator names constraints isEmail, minLength, ...). */
function snake(s: string): string {
  return s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
}

/** class-validator errors -> one `details` entry per wrong field, recursing into nested objects. */
export function validationDetails(errors: ValidationError[], parent = ''): ErrorDetail[] {
  const out: ErrorDetail[] = [];
  for (const e of errors) {
    const field = parent ? `${parent}.${e.property}` : e.property;
    for (const [issue, message] of Object.entries(e.constraints ?? {})) {
      out.push({ field, issue: snake(issue), message });
    }
    if (e.children?.length) out.push(...validationDetails(e.children, field));
  }
  return out;
}

/** The ValidationPipe of the API: the old options, answering 422 `validation_failed` with the list in `details` (error-and-states.md section 2). */
export function platformValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    transformOptions: { enableImplicitConversion: true },
    exceptionFactory: (errors: ValidationError[]) => {
      const details = validationDetails(errors);
      const message = details.map((d) => d.message ?? `${d.field}: ${d.issue}`).join('; ') || 'The request is not valid.';
      return apiError(422, 'validation_failed', message, { details });
    },
  });
}

/**
 * The check behind the 50 MB limit of the worker complete route: the caller presents a valid scoped service token (or, while WORKER_TOKEN_LEGACY=true, the old shared
 * one). The guards of the route decide the scope afterwards; this only decides how much body may be read from a caller that is who it says.
 */
export function workerCallerCheck(app: NestExpressApplication): CallerCheck | undefined {
  // Looked up WITHOUT app.get: Nest wraps app.get in its exceptions zone, which (abortOnError, the default) EXITS the process when the provider is absent,
  // as in a test module that wires no token service. The container walk below just finds nothing.
  let tokens: ServiceTokenService | undefined;
  try {
    const container = (app as unknown as { container?: { getModules(): Map<string, { providers: Map<unknown, { instance?: unknown }> }> } }).container;
    for (const m of container?.getModules().values() ?? []) {
      const inst = m.providers.get(ServiceTokenService)?.instance as ServiceTokenService | undefined;
      if (inst && typeof inst.authenticate === 'function') { tokens = inst; break; }
    }
  } catch {
    tokens = undefined;
  }
  if (!tokens) return undefined;
  const svc = tokens;
  const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);
  return async (req) => {
    const presented = one(req.headers['x-service-token']);
    if (presented !== undefined) return (await svc.authenticate(presented)) !== null;
    const legacy = one(req.headers['x-worker-token']);
    return legacy !== undefined && svc.legacyClient(legacy) !== null;
  };
}

/**
 * Everything main.ts does to the app, in one function so a test can boot the
 * same wiring as production. Create the app with { bodyParser: false }.
 *
 * Order matters (express runs middleware in registration order):
 *   1 request id      every answer, even a CORS or body-parser failure, carries X-Request-Id
 *   2 CORS            exact origins, credentials on, X-VC-Csrf allowed; preflights end here
 *   3 cookie-parser   the session cookie (JwtStrategy, CsrfGuard read req.cookies)
 *   4 body parsers    1 MB, 50 MB on the worker complete route; failures answered here with the error body
 */
export function configureApp(app: NestExpressApplication): void {
  const config = app.get(ConfigService);
  const server = app.getHttpAdapter().getInstance();
  server.disable('x-powered-by');

  // Client address for the login throttle: only trust X-Forwarded-For when told how many proxies sit in front.
  const trust = parseTrustProxy(config.get<string>('TRUST_PROXY'));
  if (trust !== undefined) {
    server.set('trust proxy', trust);
    // "true" trusts EVERY X-Forwarded-For hop, so any client can name its own address and walk around the per-address login throttle. Prefer the proxy count
    // ("2": ingress + nginx) or the exact list of proxy addresses/subnets ("10.0.0.0/8,127.0.0.1").
    if (trust === true) Logger.warn('TRUST_PROXY=true trusts any X-Forwarded-For: a client can choose its own address. Set the number of proxies or their address list instead.', 'ConfigureApp');
  } else if (String(config.get<string>('NODE_ENV') ?? process.env.NODE_ENV ?? '').toLowerCase() === 'production' && String(config.get<string>('VIN_STAGE') ?? process.env.VIN_STAGE ?? '') !== '1') {
    // Behind an ingress and nginx every request arrives from the proxy's address: the login throttle's address counter would see one client, a stranger could lock
    // everybody out, and every audit row would carry the proxy's address. The number of proxies in front is a deployment fact only DevOps knows.
    Logger.warn('TRUST_PROXY is not set in a production environment: req.ip is the proxy address (login throttle and audit rows see one client). Set TRUST_PROXY to the number of proxies in front of the API.', 'ConfigureApp');
  }

  app.setGlobalPrefix('api');
  app.use(requestIdMiddleware);
  // Every answer (API, gateway, web app) says "do not guess the content type": a JSON or text body can never be run as a script. Set before the handlers, so a
  // handler that wants another policy for itself (the rewritten ops pages carry their own CSP) can still add its own headers.
  // The same baseline on every answer: no framing by another site, no referrer leak of a VIN in a URL to other origins, and
  // HSTS only when the deployment is HTTPS (COOKIE_SECURE=true; HSTS on plain http would be ignored at best and lock a later http test out at worst).
  // The web app's pages (index.html, also when it is the SPA fallback of a deep link) get the full page policy; API answers get frame-ancestors only, and a
  // handler that sends its own CSP (the rewritten ops pages proxied from Python) replaces it.
  const hsts = readSessionConfig(config).secure;
  const hstsValue = 'max-age=31536000; includeSubDomains';
  app.use((req: { originalUrl?: string; url?: string }, res: { setHeader(name: string, value: string): unknown }, next: () => void) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (hsts) res.setHeader('Strict-Transport-Security', hstsValue);
    const p = (req.originalUrl ?? req.url ?? '').split('?')[0];
    const api = p === '/api' || p.startsWith('/api/');
    res.setHeader('Content-Security-Policy', api ? "frame-ancestors 'self'" : pageCsp());
    // Re-probe finding: API answers carry signed-in users' data, so no cache (browser, proxy, CDN) may keep them unless a handler says
    // otherwise for itself (the gateway keeps a Python policy, made private; health/metrics/ops already say no-store). The web app's
    // static files are not under /api and keep their own caching (web-static.ts).
    if (api) res.setHeader('Cache-Control', 'no-store');
    next();
  });
  // DEMO_PAID_OFF=true refuses scraping and paid collection with 503 provider_not_configured: since the security verify this is
  // PaidOffGuard, the last global guard (app.module.ts), so 401/403 come first for a caller who may not use the route at all.
  app.enableCors({
    origin: parseOrigins(config.get<string>('FRONTEND_ORIGIN', 'http://localhost:5173')),
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-VC-Csrf'],
    exposedHeaders: ['X-Request-Id', 'Retry-After', 'X-Served-From'],
    maxAge: 600,
  });
  app.use(cookieParser());
  app.use(bodyParserMiddleware(workerCallerCheck(app)));
  // Graceful shutdown for Kubernetes rolling deploys.
  app.enableShutdownHooks();
  app.useGlobalPipes(platformValidationPipe());
}

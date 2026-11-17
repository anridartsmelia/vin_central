import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger, NotFoundException, Optional, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { DEFAULT_COOKIE_NAME } from '../auth/session';
import { jwtIssuer } from '../auth/jwt.strategy';
import type { Request, Response } from 'express';
import {
  ERROR_CODES,
  ErrorCode,
  ErrorDetail,
  ErrorEnvelope,
  reasonPhrase,
} from './api-error';
import { getRequestId, RidRequest } from './request-id';

/** The `code` an exception without its own code gets, by status. */
export function defaultCodeForStatus(status: number): ErrorCode {
  switch (status) {
    case 401: return 'auth_required';
    case 403: return 'forbidden_role';
    case 404: return 'not_found';
    case 413: return 'payload_too_large';
    case 422: return 'validation_failed';
    case 429: return 'rate_limited';
    case 502: return 'upstream_error';
    case 503: return 'busy';
    case 504: return 'upstream_timeout';
    default:
      // 400, 405, 406, 409, 410, 415 and the other 4xx have no code of their own in the closed set.
      return status >= 500 ? 'internal_error' : 'bad_request';
  }
}

export interface RenderedError {
  status: number;
  body: ErrorEnvelope;
  headers: Record<string, string>;
}

const KNOWN_CODES = new Set<string>(ERROR_CODES);

function cleanDetails(raw: unknown): ErrorDetail[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: ErrorDetail[] = [];
  for (const d of raw) {
    if (d && typeof d === 'object' && typeof d.field === 'string' && typeof d.issue === 'string') {
      const e: ErrorDetail = { field: d.field, issue: d.issue };
      if (typeof d.message === 'string') e.message = d.message;
      out.push(e);
    }
  }
  return out.length ? out : undefined;
}

/** Postgres and socket failures that mean "the database is not reachable", not "the code is wrong". */
export function isDbUnavailable(err: unknown): boolean {
  const e = err as { code?: unknown; errno?: unknown; name?: unknown; driverError?: { code?: unknown } } | null;
  if (!e || typeof e !== 'object') return false;
  const code = String(e.code ?? e.driverError?.code ?? '');
  if (['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'ENOTFOUND'].includes(code)) return true;
  // 08xxx connection exception, 57P01..57P03 shutdown / cannot connect now, 53300 too many connections
  if (/^08/.test(code) || ['57P01', '57P02', '57P03', '53300'].includes(code)) return true;
  const msg = err instanceof Error ? err.message : '';
  return /Connection terminated|connection timeout|Client has encountered a connection error/i.test(msg);
}

/**
 * Turns anything thrown under /api into the one error body of
 * docs/contracts/error-and-states.md section 1: a superset of the NestJS
 * default ({statusCode, error, message}) plus code, rid and, when they apply,
 * retry_after_s, params and details.
 *
 * Pure (no express objects) so the cases are unit-tested without a server.
 * `message` is English and safe to show: for an HttpException it is what the
 * code that threw wrote; for anything else it is a fixed sentence. A stack
 * trace, a SQL fragment or a path never reaches the body.
 */
export function renderError(exception: unknown, rid: string): RenderedError {
  let status = 500;
  let code: ErrorCode = 'internal_error';
  let message = 'Something went wrong on our side.';
  let params: Record<string, unknown> | undefined;
  let details: ErrorDetail[] | undefined;
  let retryAfter: number | undefined;
  let error: string | undefined;

  if (exception instanceof HttpException) {
    status = exception.getStatus();
    const r = exception.getResponse();
    code = defaultCodeForStatus(status);
    message = reasonPhrase(status);
    if (typeof r === 'string') {
      message = r || message;
    } else if (r && typeof r === 'object') {
      const o = r as Record<string, unknown>;
      if (typeof o.code === 'string' && KNOWN_CODES.has(o.code)) code = o.code as ErrorCode;
      if (Array.isArray(o.message)) message = o.message.map(String).join('; ') || message;
      else if (typeof o.message === 'string' && o.message) message = o.message;
      if (o.params && typeof o.params === 'object' && !Array.isArray(o.params)) params = o.params as Record<string, unknown>;
      details = cleanDetails(o.details);
      if (typeof o.retry_after_s === 'number' && Number.isFinite(o.retry_after_s)) retryAfter = o.retry_after_s;
      if (typeof o.error === 'string' && o.error) error = o.error;
      // A bare array message (class-validator without our pipe's factory) becomes details too.
      if (!details && Array.isArray(o.message) && o.message.length) {
        details = o.message.map((m) => ({ field: '_', issue: 'invalid', message: String(m) }));
      }
    }
  } else if (isDbUnavailable(exception)) {
    status = 503;
    code = 'db_unavailable';
    message = 'The database is not reachable right now.';
    retryAfter = 5;
  } else {
    // body-parser and other http-errors: a client error with `status` and `expose`.
    const e = exception as { status?: unknown; statusCode?: unknown; expose?: unknown; type?: unknown } | null;
    const s = Number(e?.status ?? e?.statusCode);
    if (e && e.expose === true && Number.isInteger(s) && s >= 400 && s < 500) {
      status = s;
      code = defaultCodeForStatus(s);
      message = reasonPhrase(s);
      if (e.type === 'entity.too.large') {
        code = 'payload_too_large';
        message = 'The request body is too large.';
      } else if (e.type === 'entity.parse.failed') {
        code = 'bad_request';
        message = 'The request body is not valid JSON.';
      } else if (e.type === 'encoding.unsupported' || e.type === 'charset.unsupported') {
        code = 'bad_request';
        message = 'The request body uses an unsupported encoding.';
      }
    }
  }

  // The contract: 429 always, and 503 busy, carry retry_after_s equal to the Retry-After header.
  if (retryAfter === undefined) {
    if (status === 429) retryAfter = 60;
    else if (status === 503 && code === 'busy') retryAfter = 5;
  }

  const body: ErrorEnvelope = {
    statusCode: status,
    error: error ?? reasonPhrase(status),
    message,
    code,
    rid,
  };
  if (retryAfter !== undefined) body.retry_after_s = Math.min(3600, Math.max(1, Math.ceil(retryAfter)));
  if (params) body.params = params;
  if (details) body.details = details;
  const headers: Record<string, string> = {};
  if (body.retry_after_s !== undefined) headers['Retry-After'] = String(body.retry_after_s);
  return { status, body, headers };
}

/** Writes a rendered error to an express response (also used by the body-parser wrapper, which runs outside Nest's filters). */
export function sendError(req: RidRequest, res: Response, exception: unknown): void {
  const rid = getRequestId(req, res);
  const out = renderError(exception, rid);
  if (out.status >= 500) {
    const e = exception instanceof Error ? exception : new Error(String(exception));
    // Never the query string (it can carry a VIN or a token), and never a VIN in the path: the gateway's route template when it set one
    // (res.locals.routeTemplate), else the path with VIN-shaped segments replaced (the 5xx line used to carry /api/m/vin/<VIN>).
    const tpl = (res.locals as { routeTemplate?: unknown } | undefined)?.routeTemplate;
    const raw = (req.originalUrl ?? req.url ?? '').split('?')[0];
    const path = typeof tpl === 'string' && tpl ? tpl : raw.split('/').map((s) => (/^[A-Za-z0-9]{11,17}$/.test(s) && /\d/.test(s) && /[A-Za-z]/.test(s) ? ':vin' : s)).join('/');
    new Logger('Errors').error(`${req.method} ${path} rid=${rid} -> ${out.status} ${out.body.code}: ${e.message}`, e.stack);
  }
  if (res.headersSent) {
    // A streaming answer failed half way: the status is gone, the only honest thing left is to end the connection.
    res.end();
    return;
  }
  for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v);
  res.status(out.status).json(out.body);
}

/**
 * Re-probe finding: an anonymous caller learned which /api paths exist (unknown path 404, known path 401). A request that matched no
 * route ("Cannot GET /api/...", thrown by Nest's router before any guard runs) gets the same 401 auth_required as a real route unless
 * it carries a session JWT (Bearer first, then the session cookie, as the JwtStrategy reads it) that `isValidJwt` accepts: signature,
 * algorithm, expiry and issuer. Only such a caller keeps the 404 (a signed-in user is not told to sign in again).
 *
 * Security re-check: the check used to be "a credential is PRESENT", so `Cookie: vc_session=x` or
 * `Authorization: Bearer x` turned the 401 back into a 404 and route discovery worked again. Presence no longer counts. Service and
 * worker tokens are not verified here (that needs the database): a service client on a path that does not exist gets 401 too, which
 * is what any unauthenticated caller gets. A session that verifies but was revoked or belongs to a disabled account still sees 404
 * here; it needs a token once signed by this environment's secret, so it reveals nothing to an outsider. Pure, for the unit tests.
 */
export function anonymousUnknownApiRoute(
  exception: unknown,
  req: { originalUrl?: string; url?: string; headers?: Record<string, unknown>; cookies?: Record<string, unknown> },
  cookieName: string,
  isValidJwt: (token: string) => boolean = () => false,
): boolean {
  if (!(exception instanceof NotFoundException)) return false;
  const r = exception.getResponse() as { message?: unknown } | string;
  const msg = typeof r === 'string' ? r : String(r?.message ?? '');
  if (!/^Cannot [A-Z]+ \//.test(msg)) return false;
  const p = (req.originalUrl ?? req.url ?? '').split('?')[0];
  if (p !== '/api' && !p.startsWith('/api/')) return false;
  const auth = req.headers?.['authorization'];
  const m = typeof auth === 'string' ? /^Bearer +(\S+)$/i.exec(auth.trim()) : null;
  const c = req.cookies?.[cookieName];
  const token = m ? m[1] : typeof c === 'string' && c.length > 0 ? c : null;
  if (!token) return true;
  try {
    return !isValidJwt(token);
  } catch {
    return true;
  }
}

/** The verifier the filter uses: the same secret, algorithm and issuer rules as JwtStrategy. No secret configured = nothing verifies. */
export function sessionJwtVerifier(config?: Pick<ConfigService, 'get'>): (token: string) => boolean {
  const get = (k: string): string => String((config?.get<string>(k) ?? process.env[k]) || '').trim();
  const secret = get('JWT_SECRET');
  if (!secret) return () => false;
  let issuer: string | undefined;
  try {
    issuer = jwtIssuer({ get: (k: string) => get(k) } as Pick<ConfigService, 'get'>);
  } catch {
    // An invalid JWT_ISSUER stops JwtStrategy at boot; here it only means nothing verifies.
    return () => false;
  }
  const jwt = new JwtService({});
  return (token: string) => {
    try {
      const payload = jwt.verify<{ iss?: unknown }>(token, { secret, algorithms: ['HS256'], ...(issuer ? { issuer } : {}) });
      // As JwtStrategy.validate: an instance without an issuer refuses a token that names one.
      if (!issuer && typeof payload.iss === 'string' && payload.iss) return false;
      return true;
    } catch {
      return false;
    }
  };
}

/** The one exception filter of the API: every route, old and new, answers with the same body. */
@Catch()
export class PlatformExceptionFilter implements ExceptionFilter {
  private readonly cookieName: string;
  private readonly isValidJwt: (token: string) => boolean;

  constructor(@Optional() config?: ConfigService) {
    const n = String((config?.get<string>('COOKIE_NAME') ?? process.env.COOKIE_NAME) || '').trim();
    this.cookieName = n || DEFAULT_COOKIE_NAME;
    this.isValidJwt = sessionJwtVerifier(config);
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') throw exception;
    const http = host.switchToHttp();
    const req = http.getRequest<Request>();
    const e = anonymousUnknownApiRoute(exception, req as never, this.cookieName, this.isValidJwt)
      ? new UnauthorizedException({ code: 'auth_required', message: 'Sign in to continue.' })
      : exception;
    sendError(req as RidRequest, http.getResponse<Response>(), e);
  }
}

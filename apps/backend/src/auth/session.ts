import { Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { ConfigService } from '@nestjs/config';

/** The CSRF header a cookie-authenticated, state-changing request must carry (any non-empty value; by convention "1"). */
export const CSRF_HEADER = 'x-vc-csrf';

export const DEFAULT_COOKIE_NAME = 'vc_session';

export interface SessionConfig {
  /** Per environment: vc_session_stage on stage, __Host-vc_session in Kubernetes production (docs/contracts/identity-assertion.md section 1). */
  cookieName: string;
  /** true over HTTPS; the __Host- and __Secure- prefixes require it. */
  secure: boolean;
}

/** RFC 6265 cookie-name token characters. */
const COOKIE_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

/**
 * The one place COOKIE_NAME and COOKIE_SECURE are read and checked (the signer
 * in AuthController, the extractor in JwtStrategy and the CSRF guard all call
 * it, so they cannot disagree). Fails at boot, with a message that names the
 * key and the rule, on a value the browser would silently refuse: a
 * __Host- cookie without Secure is dropped by every browser and the login
 * would "work" and then never be remembered.
 */
export function readSessionConfig(config: Pick<ConfigService, 'get'>): SessionConfig {
  const cookieName = (config.get<string>('COOKIE_NAME') ?? '').trim() || DEFAULT_COOKIE_NAME;
  if (!COOKIE_NAME.test(cookieName)) {
    throw new Error('COOKIE_NAME is not a valid cookie name (letters, digits and the characters ! # $ % & \' * + - . ^ _ ` | ~ only).');
  }
  const rawSecure = (config.get<string>('COOKIE_SECURE') ?? '').trim().toLowerCase();
  if (rawSecure && rawSecure !== 'true' && rawSecure !== 'false') {
    throw new Error('COOKIE_SECURE must be "true" or "false".');
  }
  const secure = rawSecure === 'true';
  if (/^__(Host|Secure)-/.test(cookieName) && !secure) {
    throw new Error(`COOKIE_NAME "${cookieName}" has a __Host-/__Secure- prefix, which browsers only accept with COOKIE_SECURE=true.`);
  }
  // A production deployment must DECIDE: an unset COOKIE_SECURE used to mean "false", i.e. a session cookie that is also sent over plain http. Stage (VIN_STAGE=1) and
  // development are exempt; an explicit COOKIE_SECURE=false (a plain-http deployment on purpose) is allowed and logged once.
  const env = (key: string): string => String(config.get<string>(key) ?? process.env[key] ?? '').trim();
  if (env('NODE_ENV').toLowerCase() === 'production' && env('VIN_STAGE') !== '1') {
    if (!rawSecure) {
      throw new Error('COOKIE_SECURE is not set in a production environment (NODE_ENV=production). Set COOKIE_SECURE=true behind HTTPS (and prefer COOKIE_NAME=__Host-vc_session), or false explicitly for plain http.');
    }
    if (!secure && !warnedInsecure) {
      warnedInsecure = true;
      Logger.warn('COOKIE_SECURE=false in a production environment: the session cookie is also sent over plain http.', 'Session');
    }
  }
  return { cookieName, secure };
}

let warnedInsecure = false;

/** The Bearer token of the request, or null. */
export function bearerToken(req: Pick<Request, 'headers'>): string | null {
  const h = req.headers?.authorization;
  if (typeof h !== 'string') return null;
  const m = /^Bearer +(\S+)$/i.exec(h.trim());
  return m ? m[1] : null;
}

/** The session cookie of the request, or null. Needs cookie-parser (configureApp installs it). */
export function sessionCookie(req: Request, cookieName: string): string | null {
  const v = (req as Request & { cookies?: Record<string, unknown> }).cookies?.[cookieName];
  return typeof v === 'string' && v.length > 0 ? v : null;
}

/**
 * The JWT of a request: the Bearer token if there is one, otherwise the
 * session cookie. Bearer wins when both are present
 * (identity-assertion.md section 1), so a script that sends a token is never
 * silently authenticated by a stale browser cookie.
 */
export function extractSessionJwt(cookieName: string): (req: Request) => string | null {
  return (req) => bearerToken(req) ?? sessionCookie(req, cookieName);
}

/** The attributes of the session cookie; Max-Age is the lifetime of the JWT it carries. */
function cookieOptions(cfg: SessionConfig) {
  return { httpOnly: true, sameSite: 'lax' as const, path: '/', secure: cfg.secure };
}

/** Seconds a JWT lives, read from its own iat and exp (so the cookie and the token cannot disagree whatever JWT_EXPIRES_IN looks like). */
export function jwtLifetimeSeconds(token: string): number | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { iat?: unknown; exp?: unknown };
    if (typeof payload.iat === 'number' && typeof payload.exp === 'number' && payload.exp > payload.iat) {
      return Math.floor(payload.exp - payload.iat);
    }
  } catch {
    /* fall through */
  }
  return null;
}

export function setSessionCookie(res: Response, token: string, cfg: SessionConfig): void {
  const life = jwtLifetimeSeconds(token);
  res.cookie(cfg.cookieName, token, { ...cookieOptions(cfg), ...(life ? { maxAge: life * 1000 } : {}) });
}

export function clearSessionCookie(res: Response, cfg: SessionConfig): void {
  res.clearCookie(cfg.cookieName, cookieOptions(cfg));
}

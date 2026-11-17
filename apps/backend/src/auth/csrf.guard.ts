import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { apiError } from '../common/api-error';
import { NO_CSRF } from './decorators';
import { bearerToken, CSRF_HEADER, readSessionConfig, sessionCookie } from './session';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Does this request need the CSRF header, and does it have it? Pure, so the
 * decision table is unit-tested. Returns 'ok' or 'missing'.
 *
 *   safe method (GET, HEAD, OPTIONS)            ok
 *   Bearer token present                        ok   (a browser never attaches a Bearer token by itself)
 *   no session cookie                           ok   (not cookie-authenticated; the JWT guard answers 401 or lets a public route through)
 *   cookie, header X-VC-Csrf non-empty          ok
 *   cookie, header absent or empty              missing
 */
export function csrfDecision(
  req: Request,
  cookieName: string,
): 'ok' | 'missing' {
  if (SAFE_METHODS.has((req.method || '').toUpperCase())) return 'ok';
  if (bearerToken(req)) return 'ok';
  if (!sessionCookie(req, cookieName)) return 'ok';
  const h = req.headers[CSRF_HEADER];
  const v = Array.isArray(h) ? h.join('') : h;
  return typeof v === 'string' && v.trim().length > 0 ? 'ok' : 'missing';
}

/**
 * Global guard, first in line (before the JWT guard): a state-changing
 * request authenticated by the session cookie must carry `X-VC-Csrf`.
 *
 * Why a header is enough (decision D6, identity-assertion.md section 1): a
 * custom header forces a CORS preflight, and the CORS allow-list is the exact
 * list of the platform's own origins, never "any localhost port". A foreign
 * page can therefore neither send the header nor read the answer.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  private readonly cookieName: string;

  constructor(
    private readonly reflector: Reflector,
    config: ConfigService,
  ) {
    this.cookieName = readSessionConfig(config).cookieName;
  }

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const exempt = this.reflector.getAllAndOverride<boolean>(NO_CSRF, [context.getHandler(), context.getClass()]);
    if (exempt) return true;
    const req = context.switchToHttp().getRequest<Request>();
    if (csrfDecision(req, this.cookieName) === 'ok') return true;
    throw apiError(403, 'csrf_required', 'This request needs the X-VC-Csrf header. Reload the page and try again.');
  }
}

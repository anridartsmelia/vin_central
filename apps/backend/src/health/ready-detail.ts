import { ExecutionContext, Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { Request } from 'express';
import { FORWARD_HEADERS } from './metrics.route';

/**
 * Who sees the component detail of GET /api/health/ready (db, migrations, models). Anonymous callers from outside get
 * `{status}` only (security finding 'public health endpoints show component detail'); the detail stays for
 *   - a caller on the same host: the socket is loopback AND the request carries no proxy header (curl on the host, the stage and
 *     demo scripts, tools/ci/P2.2.sh; a request that came through nginx or an ingress always carries one, so it is NOT loopback here), and
 *   - a signed-in admin or superadmin (session cookie or Bearer, verified by the normal JWT strategy).
 * The HTTP status (200 / 503) is the same for everyone, so probes (k8s httpGet, smoke.sh) are unchanged.
 */
export function isLoopbackDirect(req: Pick<Request, 'headers' | 'socket'>): boolean {
  const a = String(req.socket?.remoteAddress ?? '');
  const loop = a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1' || a.startsWith('127.');
  return loop && !FORWARD_HEADERS.some((h) => req.headers[h] !== undefined);
}

export function seesReadyDetail(req: Request & { user?: { role?: string } | null }): boolean {
  if (isLoopbackDirect(req)) return true;
  const role = req.user?.role;
  return role === 'admin' || role === 'superadmin';
}

/** On a @Public() route: authenticates when a valid session is present, never refuses (no session = anonymous). */
@Injectable()
export class OptionalJwtGuard extends AuthGuard('jwt') {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    try {
      await super.canActivate(context);
    } catch {
      /* anonymous */
    }
    return true;
  }

  handleRequest<TUser = unknown>(_err: unknown, user: TUser): TUser {
    return (user || null) as TUser;
  }
}

import {
  CanActivate,
  ExecutionContext,
  HttpException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { IS_PUBLIC, ROLES_KEY } from './decorators';
import { Role } from '../entities/user.entity';
import { apiError } from '../common/api-error';

/** Global JWT guard — every route requires a token unless marked @Public(). */
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private reflector: Reflector) {
    super();
  }

  canActivate(context: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;
    return super.canActivate(context);
  }

  /**
   * Says WHY a request is not authenticated, with the stable codes of
   * docs/contracts/error-and-states.md: no token at all and a token we cannot
   * verify are `auth_required`, a token past its life is `session_expired`
   * (the page shows "Your session has expired"), and a deactivated account is
   * `account_disabled` (thrown by JwtStrategy.validate and passed through).
   */
  handleRequest<TUser = unknown>(err: unknown, user: TUser | false, info: unknown): TUser {
    if (user && !err) return user;
    if (err instanceof HttpException) throw err;
    if (err) throw err;
    if ((info as { name?: string } | undefined)?.name === 'TokenExpiredError') {
      throw apiError(401, 'session_expired', 'Your session has expired. Sign in again.');
    }
    throw apiError(401, 'auth_required', 'Sign in to continue.');
  }
}

/**
 * Role guard.
 *  - Honours @Roles(...) when present.
 *  - Global rule: ANY DELETE request requires superadmin.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const user = req.user as { role?: Role } | undefined;

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    // Deletions are superadmin-only, everywhere.
    if ((req.method || '').toUpperCase() === 'DELETE' && user?.role !== 'superadmin') {
      throw apiError(403, 'delete_requires_superadmin', 'Only a superadmin can delete.');
    }

    const required = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    if (!user?.role || !required.includes(user.role)) {
      throw apiError(
        403,
        'forbidden_role',
        `Requires role: ${required.join(' or ')}. You are ${user?.role ?? 'unauthenticated'}.`,
        { params: { required, yourRole: user?.role ?? null } },
      );
    }
    return true;
  }
}

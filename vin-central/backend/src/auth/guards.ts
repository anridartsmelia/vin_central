import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { IS_PUBLIC, ROLES_KEY } from './decorators';
import { Role } from '../entities/user.entity';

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
      throw new ForbiddenException('Only a superadmin can delete.');
    }

    const required = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    if (!user?.role || !required.includes(user.role)) {
      throw new ForbiddenException(
        `Requires role: ${required.join(' or ')}. You are ${user?.role ?? 'unauthenticated'}.`,
      );
    }
    return true;
  }
}

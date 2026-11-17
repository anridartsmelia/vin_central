import { SetMetadata, createParamDecorator, ExecutionContext } from '@nestjs/common';
import { Role } from '../entities/user.entity';

/** Mark a route as public (skips the global JWT guard). */
export const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);

/**
 * Exempt a route from the CSRF header check. Only for routes that do not use
 * the session cookie to decide anything: login (it authenticates by
 * credentials, and a stale cookie in the jar must not make it unusable).
 */
export const NO_CSRF = 'noCsrf';
export const NoCsrf = () => SetMetadata(NO_CSRF, true);

/** The service scope a route needs; read by ServiceTokenGuard (use ServiceAuth(), not this). */
export const SERVICE_SCOPE_KEY = 'serviceScope';

/** Restrict a route to specific roles. */
export const ROLES_KEY = 'roles';
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

export interface AuthUser {
  id: number;
  email: string;
  role: Role;
  name: string | null;
}

/** Inject the authenticated user into a handler. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser =>
    ctx.switchToHttp().getRequest().user,
);

/**
 * The service client a ServiceAuth route was called by (its name, scopes,
 * granted capabilities and queues; see ServiceClientInfo). The job queue uses its
 * capabilities and queues to bound what a worker may claim.
 */
export const ServiceClient = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().serviceClient,
);

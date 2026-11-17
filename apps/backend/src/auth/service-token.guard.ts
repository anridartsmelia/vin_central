import {
  applyDecorators,
  CanActivate,
  ExecutionContext,
  Global,
  Injectable,
  Module,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { apiError } from '../common/api-error';
import { Public, SERVICE_SCOPE_KEY } from './decorators';
import { ServiceScope, ServiceTokenService } from './service-token.service';

function headerValue(req: Request, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

/**
 * Guard of the routes a service (not a person) calls: the worker API, and
 * later the internal spend and profile routes. It needs a scope: use
 * ServiceAuth('worker:claim'), which also marks the route @Public() so the
 * global JWT guard steps aside. The same route can therefore never be opened
 * by a user's JWT, and a service token never opens a browser route.
 *
 *   X-Service-Token: <secret>   hashed, looked up in ops.service_client; unknown, revoked or expired -> 401 service_token_invalid;
 *                               a valid token without the scope -> 403 service_scope
 *   X-Worker-Token: <secret>    the old shared token; accepted only while WORKER_TOKEN_LEGACY=true, with the scope worker:claim only
 *   neither                     401 service_token_invalid
 */
@Injectable()
export class ServiceTokenGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: ServiceTokenService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const scope = this.reflector.getAllAndOverride<ServiceScope>(SERVICE_SCOPE_KEY, [context.getHandler(), context.getClass()]);
    if (!scope) {
      // A route that uses this guard without a scope would be open to every valid token: refuse loudly instead.
      throw apiError(500, 'internal_error', 'Service route without a scope.');
    }
    const req = context.switchToHttp().getRequest<Request & { serviceClient?: unknown }>();

    const presented = headerValue(req, 'x-service-token');
    const legacy = headerValue(req, 'x-worker-token');
    let client = null as Awaited<ReturnType<ServiceTokenService['authenticate']>>;
    if (presented !== undefined) {
      client = await this.tokens.authenticate(presented);
    } else if (legacy !== undefined) {
      client = this.tokens.legacyClient(legacy);
    }
    if (!client) throw apiError(401, 'service_token_invalid', 'A valid service token is required.');
    if (!client.scopes.includes(scope)) {
      throw apiError(403, 'service_scope', `This service token does not carry the scope ${scope}.`, { params: { scope } });
    }
    req.serviceClient = client;
    return true;
  }
}

/** A route called by a service holding a token with `scope` (see ServiceTokenGuard). */
export const ServiceAuth = (scope: ServiceScope) =>
  applyDecorators(Public(), SetMetadata(SERVICE_SCOPE_KEY, scope), UseGuards(ServiceTokenGuard));

/**
 * Global so that a controller anywhere (the workers module today) can use
 * ServiceAuth without importing a module: the guard is instantiated in the
 * module of the controller that uses it, and finds ServiceTokenService here.
 */
@Global()
@Module({
  providers: [ServiceTokenService],
  exports: [ServiceTokenService],
})
export class ServiceTokenModule {}

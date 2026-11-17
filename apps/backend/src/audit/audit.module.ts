import { Global, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { readSessionConfig } from '../auth/session';
import { auditDeniedMiddleware } from './audit-denied.middleware';
import { AuditRecorder } from './audit-recorder';
import { AuditInterceptor } from './audit.interceptor';
import { AuditService } from './audit.service';

/**
 * The audit module. Self-registering: the integrator adds ONE import to app.module.ts,
 *
 *     import { AuditModule } from './audit/audit.module';      // and AuditModule in imports: [ ... ]
 *
 * It needs TypeOrmModule.forRoot (the DataSource) and ConfigModule, both already there. No new npm dependency.
 *
 * What it adds: AuditService (global: other modules inject it to write a row of their own, for example the dealers module),
 * AuditRecorder (global: a handler that STREAMS its answer, the gateway, calls it before the first byte because the interceptor
 * runs when the handler returns), a global AuditInterceptor (the rows of route-policy.json's vin, dealer, login and admin_write
 * classes), and an end-of-response middleware for the refusals a guard answers before any interceptor runs.
 */
@Global()
@Module({
  providers: [AuditService, AuditRecorder, { provide: APP_INTERCEPTOR, useClass: AuditInterceptor }],
  exports: [AuditService, AuditRecorder],
})
export class AuditModule implements NestModule {
  constructor(
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(auditDeniedMiddleware(this.audit, readSessionConfig(this.config).cookieName)).forRoutes('*');
  }
}

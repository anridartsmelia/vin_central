import { Global, Module } from '@nestjs/common';
import { GatewayConfigService } from './gateway.config';
import { GatewayController } from './gateway.controller';
import { GatewayService } from './gateway.service';

/**
 * The gateway: /api/m/** -> role check -> route table -> old service or merged Python app.
 *
 * Self-registering: the integrator adds ONE import to AppModule and nothing else.
 *
 *     import { GatewayModule } from './gateway/gateway.module';     // ... and GatewayModule in `imports`
 *
 * Needs from the application (all already there): ConfigModule (global), the global guards (CsrfGuard, JwtAuthGuard, RolesGuard,
 * GatewayRateLimitGuard) and PlatformExceptionFilter of AppModule. It uses no database. Optional: a provider of GATEWAY_AUDIT_SINK
 * (audit.port.ts), which the audit module supplies. GatewayService is exported: the health module reads status() for /api/health/* and /metrics.
 */
// INTEGRATION: @Global so that HealthService can inject GatewayService (optionally) for /api/health/platform.
@Global()
@Module({
  controllers: [GatewayController],
  providers: [GatewayConfigService, GatewayService],
  exports: [GatewayService, GatewayConfigService],
})
export class GatewayModule {}

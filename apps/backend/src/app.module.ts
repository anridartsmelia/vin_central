import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { PaidOffGuard } from './common/demo-paid-off';

import { ENTITIES } from './entities';


import { IntegrationsModule } from './integrations/integrations.module';
import { ProvenanceModule } from './provenance/provenance.module';
import { RunsModule } from './runs/runs.module';
import { VehiclesModule } from './vehicles/vehicles.module';
import { CollectionModule } from './collection/collection.module';
import { ImportModule } from './import/import.module';
import { ScrapersModule } from './scrapers/scrapers.module';
import { CarfaxModule } from './carfax/carfax.module';
import { AutohelperbotModule } from './autohelperbot/autohelperbot.module';
import { AuthModule } from './auth/auth.module';
import { MyautoModule } from './myauto/myauto.module';
import { GatheringModule } from './gathering/gathering.module';
import { AdminModule } from './admin/admin.module';
import { WorkersModule } from './workers/workers.module';
import { SettingsModule } from './settings/settings.module';
import { DiscoveryModule } from './discovery/discovery.module';
import { StorageModule } from './storage/storage.module';
import { CommonModule } from './common/common.module';
import { AiModule } from './ai/ai.module';
import { DealersModule } from './dealers/dealers.module';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';
import { JwtAuthGuard, RolesGuard } from './auth/guards';
import { CsrfGuard } from './auth/csrf.guard';
import { ServiceTokenModule } from './auth/service-token.guard';
import { PlatformExceptionFilter } from './common/exception.filter';
import { GatewayRateLimitGuard, THROTTLER_OPTIONS } from './common/rate-limit';
import { webStaticImports } from './common/web-static';
// Platform modules
import { PlatformDbModule } from './platform-db/platform-db.module';   // migrations (DB_MIGRATE) and the ops.contract check at boot
import { AuditModule } from './audit/audit.module';                    // ops.audit_log writer (global interceptor)
import { OpsModule } from './ops/ops.module';                          // GET /api/ops/overview
import { HealthModule } from './health/health.module';                 // /api/health/*, /metrics, request log (replaces the old HealthController)
import { GatewayModule } from './gateway/gateway.module';              // /api/m/** to the Python app (or the old services)
import { SchedulerModule } from './scheduler/scheduler.module';        // leader lock, pipelines, retention, AI sweep
import { ReportsModule } from './reports/reports.module';              // the VIN report (/api/reports, ops.vin_report)
import { AssistantModule } from './assistant/assistant.module';        // the chat assistant (/api/assistant, ops.assistant_*)
import { ExpertiseModule } from './expertise/expertise.module';      // the expertise app (/api/expertise, ops.expertise_*)

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    // 120 requests per minute per user on /api/m (the gateway); every other route is skipped by the limiter.
    ThrottlerModule.forRoot(THROTTLER_OPTIONS),
    // Scoped, hashed service tokens (ops.service_client); global, used by ServiceAuth routes.
    ServiceTokenModule,
    // SERVE_WEB_DIR: the built web app with an SPA fallback outside /api; nothing when unset.
    ...webStaticImports(),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url: config.get<string>('DATABASE_URL'),
        entities: ENTITIES,
        // Opt IN, never by default. Defaulting this to true meant one env file
        // that simply omitted DB_SYNC silently let TypeORM rewrite a deployed
        // schema — it created tables with no migration recorded, after which
        // every migration failed and the service would not boot.
        synchronize: config.get('DB_SYNC', 'false') === 'true',
        migrations: [__dirname + '/migrations/*.js'],
        migrationsRun: config.get('DB_MIGRATE', 'false') === 'true',
      }),
    }),
    IntegrationsModule,
    ProvenanceModule,
    RunsModule,
    VehiclesModule,
    CollectionModule,
    ImportModule,
    ScrapersModule,
    CarfaxModule,
    AutohelperbotModule,
    AuthModule,
    MyautoModule,
    GatheringModule,
    AdminModule,
    SettingsModule,
    DiscoveryModule,
    WorkersModule,
    StorageModule,
    CommonModule,
    AiModule,
    DealersModule,
    // ---- Platform modules. The guard order below does not depend on their order here.
    PlatformDbModule,
    AuditModule,
    OpsModule,
    HealthModule,
    GatewayModule,
    SchedulerModule,
    ReportsModule,
    AssistantModule,
    ExpertiseModule,
  ],
  providers: [
    // One error body for every route (docs/contracts/error-and-states.md section 1).
    { provide: APP_FILTER, useClass: PlatformExceptionFilter },
    // Guard order is the order of this list; do not reorder.
    // 1. A state-changing request authenticated by the session cookie must carry X-VC-Csrf.
    { provide: APP_GUARD, useClass: CsrfGuard },
    // 2. Every route requires a valid JWT (Bearer or session cookie) unless marked @Public().
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    // 3. Role checks + "DELETE is superadmin-only" everywhere.
    { provide: APP_GUARD, useClass: RolesGuard },
    // 4. 120 per minute per user on /api/m (after the JWT guard, so the key is the user).
    { provide: APP_GUARD, useClass: GatewayRateLimitGuard },
    // 5. DEMO_PAID_OFF=true: scraping and unkeyed paid routes answer 503 provider_not_configured, only to a caller who passed 1-3.
    { provide: APP_GUARD, useClass: PaidOffGuard },
  ],
})
export class AppModule {}

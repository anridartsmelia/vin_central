import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { APP_GUARD } from '@nestjs/core';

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
import { HealthController } from './health/health.controller';
import { SettingsModule } from './settings/settings.module';
import { DiscoveryModule } from './discovery/discovery.module';
import { StorageModule } from './storage/storage.module';
import { CommonModule } from './common/common.module';
import { AiModule } from './ai/ai.module';
import { ScheduleModule } from '@nestjs/schedule';
import { JwtAuthGuard, RolesGuard } from './auth/guards';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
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
  ],
  controllers: [HealthController],
  providers: [
    // Every route requires a valid JWT unless marked @Public().
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    // Role checks + "DELETE is superadmin-only" everywhere.
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}

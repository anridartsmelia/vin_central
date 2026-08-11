import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { APP_GUARD } from '@nestjs/core';

import { User } from './entities/user.entity';
import { Vehicle } from './entities/vehicle.entity';
import { VehicleAttribute } from './entities/vehicle-attribute.entity';
import { CopartLot } from './entities/copart-lot.entity';
import { IaaiLot } from './entities/iaai-lot.entity';
import { ApiAuctionsRecord } from './entities/apiauctions-record.entity';
import { NhtsaDecode } from './entities/nhtsa-decode.entity';
import { CarfaxReport } from './entities/carfax-report.entity';
import { AutohelperbotRecord } from './entities/autohelperbot-record.entity';
import { CollectionRun } from './entities/collection-run.entity';
import { MyautoListing } from './entities/myauto-listing.entity';
import { GatheringJob } from './entities/gathering-job.entity';
import { VinLookup } from './entities/vin-lookup.entity';
import { AppSetting } from './entities/app-setting.entity';
import { SpendEvent } from './entities/spend-event.entity';
import { DiscoveryCandidate } from './entities/discovery-candidate.entity';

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
import { SettingsModule } from './settings/settings.module';
import { DiscoveryModule } from './discovery/discovery.module';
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
        entities: [
          User,
          Vehicle,
          VehicleAttribute,
          CopartLot,
          IaaiLot,
          ApiAuctionsRecord,
          NhtsaDecode,
          CarfaxReport,
          AutohelperbotRecord,
          CollectionRun,
          MyautoListing,
          GatheringJob,
          VinLookup,
          AppSetting,
          SpendEvent,
          DiscoveryCandidate,
        ],
        synchronize: true,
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
  ],
  providers: [
    // Every route requires a valid JWT unless marked @Public().
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    // Role checks + "DELETE is superadmin-only" everywhere.
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}

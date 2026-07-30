import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Vehicle } from './entities/vehicle.entity';
import { VehicleAttribute } from './entities/vehicle-attribute.entity';
import { CopartLot } from './entities/copart-lot.entity';
import { IaaiLot } from './entities/iaai-lot.entity';
import { ApiAuctionsRecord } from './entities/apiauctions-record.entity';
import { NhtsaDecode } from './entities/nhtsa-decode.entity';
import { CarfaxReport } from './entities/carfax-report.entity';
import { AutohelperbotRecord } from './entities/autohelperbot-record.entity';
import { CollectionRun } from './entities/collection-run.entity';

import { IntegrationsModule } from './integrations/integrations.module';
import { ProvenanceModule } from './provenance/provenance.module';
import { RunsModule } from './runs/runs.module';
import { VehiclesModule } from './vehicles/vehicles.module';
import { CollectionModule } from './collection/collection.module';
import { ImportModule } from './import/import.module';
import { ScrapersModule } from './scrapers/scrapers.module';
import { CarfaxModule } from './carfax/carfax.module';
import { AutohelperbotModule } from './autohelperbot/autohelperbot.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url: config.get<string>('DATABASE_URL'),
        entities: [
          Vehicle,
          VehicleAttribute,
          CopartLot,
          IaaiLot,
          ApiAuctionsRecord,
          NhtsaDecode,
          CarfaxReport,
          AutohelperbotRecord,
          CollectionRun,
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
  ],
})
export class AppModule {}

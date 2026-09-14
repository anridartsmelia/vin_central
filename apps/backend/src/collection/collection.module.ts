import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Vehicle } from '../entities/vehicle.entity';
import { ApiAuctionsRecord } from '../entities/apiauctions-record.entity';
import { NhtsaDecode } from '../entities/nhtsa-decode.entity';
import { CarfaxReport } from '../entities/carfax-report.entity';
import { AutohelperbotRecord } from '../entities/autohelperbot-record.entity';
import { ScrapeJob } from '../entities/scrape-job.entity';
import { IntegrationsModule } from '../integrations/integrations.module';
import { RunsModule } from '../runs/runs.module';
import { VehiclesModule } from '../vehicles/vehicles.module';
import { ProvenanceModule } from '../provenance/provenance.module';
import { GatheringModule } from '../gathering/gathering.module';
import { SettingsModule } from '../settings/settings.module';
import { CarfaxModule } from '../carfax/carfax.module';
import { AutohelperbotModule } from '../autohelperbot/autohelperbot.module';
import { CollectionService } from './collection.service';
import { CollectionController } from './collection.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Vehicle, ApiAuctionsRecord, NhtsaDecode, CarfaxReport, AutohelperbotRecord, ScrapeJob,
    ]),
    IntegrationsModule,
    RunsModule,
    VehiclesModule,
    ProvenanceModule,
    GatheringModule,
    SettingsModule,
    CarfaxModule,
    AutohelperbotModule,
  ],
  providers: [CollectionService],
  controllers: [CollectionController],
  exports: [CollectionService],
})
export class CollectionModule {}

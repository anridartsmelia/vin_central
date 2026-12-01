import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ApiAuctionsRecord } from '../entities/apiauctions-record.entity';
import { AutohelperbotRecord } from '../entities/autohelperbot-record.entity';
import { CarfaxReport } from '../entities/carfax-report.entity';
import { CopartLot } from '../entities/copart-lot.entity';
import { GatheringJob } from '../entities/gathering-job.entity';
import { IaaiLot } from '../entities/iaai-lot.entity';
import { NhtsaDecode } from '../entities/nhtsa-decode.entity';
import { ScrapeJob } from '../entities/scrape-job.entity';
import { Vehicle } from '../entities/vehicle.entity';
import { VehicleAttribute } from '../entities/vehicle-attribute.entity';
import { ClaudeService } from '../ai/claude.service';
import { AiMediaService } from '../ai/media.service';
import { AiProfileService } from '../ai/profile.service';
import { AiReadinessService } from '../ai/readiness.service';
import { CarfaxModule } from '../carfax/carfax.module';
import { CollectionModule } from '../collection/collection.module';
import { GatheringModule } from '../gathering/gathering.module';
import { SettingsModule } from '../settings/settings.module';
import { VehiclesModule } from '../vehicles/vehicles.module';
import { ExpertiseController } from './expertise.controller';
import { ExpertiseService } from './expertise.service';
import { ExpertiseStore } from './expertise.store';

/**
 * The expertise app's API (/api/expertise), table ops.expertise_* (platform-db/sql/ops/0400_expertise.sql).
 *
 * Self-registering: one import and one entry in app.module.ts. Additive: the AI module's services it needs and does not
 * export (the Claude client, photo fetching, the vehicle profile, readiness) are provided here again from their own
 * classes, unchanged, as ReportsModule does with DealersService.
 *
 * Settings (names only): EXPERTISE_AI_MODEL (default AI_MODEL), EXPERTISE_AI_FAKE=true (canned answers, no Claude call and
 * no spend, for tests and a demo). The Claude key and the photo limits are the platform's own (ANTHROPIC_API_KEY,
 * AI_EFFORT, AI_MAX_IMAGES).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Vehicle, CopartLot, IaaiLot, ApiAuctionsRecord, AutohelperbotRecord, CarfaxReport, VehicleAttribute,
      NhtsaDecode, ScrapeJob, GatheringJob,
    ]),
    CarfaxModule,
    CollectionModule,
    GatheringModule,
    SettingsModule,
    VehiclesModule,
  ],
  controllers: [ExpertiseController],
  providers: [ExpertiseStore, ExpertiseService, ClaudeService, AiMediaService, AiProfileService, AiReadinessService],
})
export class ExpertiseModule {}

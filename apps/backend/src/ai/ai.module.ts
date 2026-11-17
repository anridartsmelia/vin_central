import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiAssessment } from '../entities/ai-assessment.entity';
import { AiTranslation } from '../entities/ai-translation.entity';
import { AssessmentFeedback } from '../entities/assessment-feedback.entity';
import { AssessmentReview } from '../entities/assessment-review.entity';
import { ApiAuctionsRecord } from '../entities/apiauctions-record.entity';
import { AutohelperbotRecord } from '../entities/autohelperbot-record.entity';
import { CarfaxReport } from '../entities/carfax-report.entity';
import { CopartLot } from '../entities/copart-lot.entity';
import { IaaiLot } from '../entities/iaai-lot.entity';
import { GatheringJob } from '../entities/gathering-job.entity';
import { NhtsaDecode } from '../entities/nhtsa-decode.entity';
import { ScrapeJob } from '../entities/scrape-job.entity';
import { Vehicle } from '../entities/vehicle.entity';
import { VehicleAttribute } from '../entities/vehicle-attribute.entity';
import { SettingsModule } from '../settings/settings.module';
import { CarfaxModule } from '../carfax/carfax.module';
import { AiController } from './ai.controller';
import { AiAssessmentService } from './assessment.service';
import { AssessmentRecoveryService } from './assessment-recovery.service';
import { AiFeedbackService } from './feedback.service';
import { AiReadinessService } from './readiness.service';
import { AiTranslationService } from './translation.service';
import { ClaudeService } from './claude.service';
import { AiMediaService } from './media.service';
import { AiProfileService } from './profile.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      AiAssessment, AiTranslation, AssessmentFeedback, AssessmentReview,
      Vehicle, CopartLot, IaaiLot,
      ApiAuctionsRecord, AutohelperbotRecord, CarfaxReport, VehicleAttribute,
      NhtsaDecode, ScrapeJob, GatheringJob,
    ]),
    SettingsModule,
    CarfaxModule,
  ],
  providers: [
    AiAssessmentService,
    AssessmentRecoveryService,
    AiProfileService,
    ClaudeService,
    AiMediaService,
    AiTranslationService,
    AiFeedbackService,
    AiReadinessService,
  ],
  controllers: [AiController],
  exports: [AiAssessmentService, AiTranslationService, AssessmentRecoveryService],
})
export class AiModule {}

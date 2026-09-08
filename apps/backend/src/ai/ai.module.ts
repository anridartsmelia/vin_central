import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiAssessment } from '../entities/ai-assessment.entity';
import { ApiAuctionsRecord } from '../entities/apiauctions-record.entity';
import { AutohelperbotRecord } from '../entities/autohelperbot-record.entity';
import { CarfaxReport } from '../entities/carfax-report.entity';
import { CopartLot } from '../entities/copart-lot.entity';
import { IaaiLot } from '../entities/iaai-lot.entity';
import { Vehicle } from '../entities/vehicle.entity';
import { VehicleAttribute } from '../entities/vehicle-attribute.entity';
import { SettingsModule } from '../settings/settings.module';
import { CarfaxModule } from '../carfax/carfax.module';
import { AiController } from './ai.controller';
import { AiAssessmentService } from './assessment.service';
import { ClaudeService } from './claude.service';
import { AiMediaService } from './media.service';
import { AiProfileService } from './profile.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      AiAssessment, Vehicle, CopartLot, IaaiLot,
      ApiAuctionsRecord, AutohelperbotRecord, CarfaxReport, VehicleAttribute,
    ]),
    SettingsModule,
    CarfaxModule,
  ],
  providers: [AiAssessmentService, AiProfileService, ClaudeService, AiMediaService],
  controllers: [AiController],
  exports: [AiAssessmentService],
})
export class AiModule {}

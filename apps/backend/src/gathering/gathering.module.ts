import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Vehicle } from '../entities/vehicle.entity';
import { GatheringJob } from '../entities/gathering-job.entity';
import { VinLookup } from '../entities/vin-lookup.entity';
import { GatheringService } from './gathering.service';
import { JobQueueService } from './job-queue.service';
import { GatheringController } from './gathering.controller';

@Module({
  imports: [TypeOrmModule.forFeature([Vehicle, GatheringJob, VinLookup])],
  providers: [GatheringService, JobQueueService],
  controllers: [GatheringController],
  exports: [GatheringService, JobQueueService],
})
export class GatheringModule {}

import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Vehicle } from '../entities/vehicle.entity';
import { VinLookup } from '../entities/vin-lookup.entity';
import { GatheringJob } from '../entities/gathering-job.entity';
import { CollectionRun } from '../entities/collection-run.entity';
import { User } from '../entities/user.entity';
import { ApiAuctionsRecord } from '../entities/apiauctions-record.entity';
import { NhtsaDecode } from '../entities/nhtsa-decode.entity';
import { CarfaxReport } from '../entities/carfax-report.entity';
import { AutohelperbotRecord } from '../entities/autohelperbot-record.entity';
import { CopartLot } from '../entities/copart-lot.entity';
import { IaaiLot } from '../entities/iaai-lot.entity';
import { MyautoListing } from '../entities/myauto-listing.entity';
import { AdminService } from './admin.service';
import { AdminController } from './admin.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Vehicle, VinLookup, GatheringJob, CollectionRun, User,
      ApiAuctionsRecord, NhtsaDecode, CarfaxReport, AutohelperbotRecord,
      CopartLot, IaaiLot, MyautoListing,
    ]),
  ],
  providers: [AdminService],
  controllers: [AdminController],
})
export class AdminModule {}

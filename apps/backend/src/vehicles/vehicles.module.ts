import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Vehicle } from '../entities/vehicle.entity';
import { CopartLot } from '../entities/copart-lot.entity';
import { IaaiLot } from '../entities/iaai-lot.entity';
import { ApiAuctionsRecord } from '../entities/apiauctions-record.entity';
import { NhtsaDecode } from '../entities/nhtsa-decode.entity';
import { CarfaxReport } from '../entities/carfax-report.entity';
import { AutohelperbotRecord } from '../entities/autohelperbot-record.entity';
import { ProvenanceModule } from '../provenance/provenance.module';
import { VehiclesService } from './vehicles.service';
import { VehiclesController } from './vehicles.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Vehicle, CopartLot, IaaiLot, ApiAuctionsRecord, NhtsaDecode, CarfaxReport, AutohelperbotRecord,
    ]),
    ProvenanceModule,
  ],
  providers: [VehiclesService],
  controllers: [VehiclesController],
  exports: [VehiclesService],
})
export class VehiclesModule {}

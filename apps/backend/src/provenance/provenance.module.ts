import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Vehicle } from '../entities/vehicle.entity';
import { VehicleAttribute } from '../entities/vehicle-attribute.entity';
import { ProvenanceService } from './provenance.service';

@Module({
  imports: [TypeOrmModule.forFeature([Vehicle, VehicleAttribute])],
  providers: [ProvenanceService],
  exports: [ProvenanceService],
})
export class ProvenanceModule {}

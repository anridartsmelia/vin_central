import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CarfaxReport } from '../entities/carfax-report.entity';
import { RunsModule } from '../runs/runs.module';
import { ProvenanceModule } from '../provenance/provenance.module';
import { CarfaxService } from './carfax.service';
import { CarfaxController } from './carfax.controller';

@Module({
  imports: [TypeOrmModule.forFeature([CarfaxReport]), RunsModule, ProvenanceModule],
  providers: [CarfaxService],
  controllers: [CarfaxController],
  exports: [CarfaxService],
})
export class CarfaxModule {}

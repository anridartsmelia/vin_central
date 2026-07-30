import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CopartLot } from '../entities/copart-lot.entity';
import { IaaiLot } from '../entities/iaai-lot.entity';
import { RunsModule } from '../runs/runs.module';
import { ProvenanceModule } from '../provenance/provenance.module';
import { ImportService } from './import.service';
import { ImportController } from './import.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([CopartLot, IaaiLot]),
    RunsModule,
    ProvenanceModule,
  ],
  providers: [ImportService],
  controllers: [ImportController],
  exports: [ImportService],
})
export class ImportModule {}

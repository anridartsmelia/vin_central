import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AutohelperbotRecord } from '../entities/autohelperbot-record.entity';
import { RunsModule } from '../runs/runs.module';
import { ProvenanceModule } from '../provenance/provenance.module';
import { WorkersModule } from '../workers/workers.module';
import { AutohelperbotService } from './autohelperbot.service';
import { AutohelperbotController } from './autohelperbot.controller';

@Module({
  imports: [TypeOrmModule.forFeature([AutohelperbotRecord]), RunsModule, ProvenanceModule, WorkersModule],
  providers: [AutohelperbotService],
  controllers: [AutohelperbotController],
  exports: [AutohelperbotService],
})
export class AutohelperbotModule {}

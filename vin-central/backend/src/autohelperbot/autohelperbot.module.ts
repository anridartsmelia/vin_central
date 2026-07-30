import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AutohelperbotRecord } from '../entities/autohelperbot-record.entity';
import { RunsModule } from '../runs/runs.module';
import { ProvenanceModule } from '../provenance/provenance.module';
import { AutohelperbotService } from './autohelperbot.service';
import { AutohelperbotController } from './autohelperbot.controller';

@Module({
  imports: [TypeOrmModule.forFeature([AutohelperbotRecord]), RunsModule, ProvenanceModule],
  providers: [AutohelperbotService],
  controllers: [AutohelperbotController],
})
export class AutohelperbotModule {}

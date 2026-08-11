import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CopartLot } from '../entities/copart-lot.entity';
import { IaaiLot } from '../entities/iaai-lot.entity';
import { DiscoveryCandidate } from '../entities/discovery-candidate.entity';
import { RunsModule } from '../runs/runs.module';
import { SettingsModule } from '../settings/settings.module';
import { DiscoveryService } from './discovery.service';
import { DiscoveryController } from './discovery.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([CopartLot, IaaiLot, DiscoveryCandidate]),
    RunsModule, SettingsModule,
  ],
  providers: [DiscoveryService],
  controllers: [DiscoveryController],
  exports: [DiscoveryService],
})
export class DiscoveryModule {}

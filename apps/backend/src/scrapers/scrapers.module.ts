import { Module } from '@nestjs/common';
import { RunsModule } from '../runs/runs.module';
import { WorkersModule } from '../workers/workers.module';
import { ScrapersService } from './scrapers.service';
import { ScrapersController } from './scrapers.controller';

@Module({
  imports: [RunsModule, WorkersModule],
  providers: [ScrapersService],
  controllers: [ScrapersController],
})
export class ScrapersModule {}

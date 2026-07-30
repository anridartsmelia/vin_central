import { Module } from '@nestjs/common';
import { RunsModule } from '../runs/runs.module';
import { ImportModule } from '../import/import.module';
import { ScrapersService } from './scrapers.service';
import { ScrapersController } from './scrapers.controller';

@Module({
  imports: [RunsModule, ImportModule],
  providers: [ScrapersService],
  controllers: [ScrapersController],
})
export class ScrapersModule {}

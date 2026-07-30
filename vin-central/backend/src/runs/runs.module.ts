import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CollectionRun } from '../entities/collection-run.entity';
import { RunsService } from './runs.service';
import { RunsController } from './runs.controller';

@Module({
  imports: [TypeOrmModule.forFeature([CollectionRun])],
  providers: [RunsService],
  controllers: [RunsController],
  exports: [RunsService],
})
export class RunsModule {}

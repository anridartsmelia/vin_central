import { forwardRef, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScrapeJob } from '../entities/scrape-job.entity';
import { AutohelperbotRecord } from '../entities/autohelperbot-record.entity';
import { SettingsModule } from '../settings/settings.module';
import { MyautoModule } from '../myauto/myauto.module';
import { ImportModule } from '../import/import.module';
import { ProvenanceModule } from '../provenance/provenance.module';
import { RunsModule } from '../runs/runs.module';
import { WorkerJobsService } from './worker-jobs.service';
import { WorkerJobsController, WorkerApiController } from './worker-jobs.controller';
import { IngestService } from './ingest.service';
import { JobsApiService } from './jobs-api.service';
import { JobsController } from './jobs.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([ScrapeJob, AutohelperbotRecord]),
    SettingsModule,
    forwardRef(() => MyautoModule),
    ImportModule,
    ProvenanceModule,
    RunsModule,
  ],
  providers: [WorkerJobsService, IngestService, JobsApiService],
  controllers: [WorkerJobsController, WorkerApiController, JobsController],
  exports: [WorkerJobsService, JobsApiService],
})
export class WorkersModule {}

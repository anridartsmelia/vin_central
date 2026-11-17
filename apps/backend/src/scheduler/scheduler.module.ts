import { Injectable, Module, OnApplicationBootstrap, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiModule } from '../ai/ai.module';
import { ContractService } from '../platform-db/contract.service';
import { SettingsModule } from '../settings/settings.module';
import { DemoHoldService } from './demo-hold.service';
import { LeaderLockService } from './leader-lock.service';
import { PipelineRunnerService } from './pipeline-runner.service';
import { RetentionService } from './retention.service';
import { SchedulerService } from './scheduler.service';

/** The contract version of ops.contract 'jobs' (sql/ops/0100_jobs_scheduler.sql) this build needs. */
export const REQUIRED_JOBS_CONTRACT = 1;

/**
 * "Services assert the contract version they need in ops.contract at boot": refuses to start (or, with
 * CONTRACT_ENFORCE=false, logs) when the scrape queue columns, the ops.scrape_* functions or the pipeline tables are missing.
 * Skipped when PlatformDbModule is not registered (no ContractService to ask).
 */
@Injectable()
export class JobsContractCheck implements OnApplicationBootstrap {
  constructor(
    private readonly config: ConfigService,
    @Optional() private readonly contract?: ContractService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.contract) return;
    try {
      await this.contract.assert({ jobs: REQUIRED_JOBS_CONTRACT });
    } catch (e) {
      if (this.config.get<string>('CONTRACT_ENFORCE', 'true') === 'false') return;
      throw e;
    }
  }
}

/**
 * Self-registering module. The integrator of app.module.ts adds ONE import and ONE entry:
 *
 *     import { SchedulerModule } from './scheduler/scheduler.module';     // ... and SchedulerModule in imports: [ ... ]
 *
 * It needs the TypeORM DataSource, ConfigModule, CommonModule (LeaderService) and SettingsModule, all present. It adds no npm
 * dependency (it uses `pg`, which the backend already has).
 *
 * What it brings: the leader lock (one scheduler among N replicas), the scheduler tick (ops.job lease reaper, pipelines, retention,
 * AI assessment sweep), the DAG runner, the demo hold. The job status API (GET /api/jobs) and the claim path of the scraper
 * workers belong to WorkersModule, which is already registered.
 */
@Module({
  imports: [SettingsModule, AiModule],
  providers: [LeaderLockService, SchedulerService, PipelineRunnerService, RetentionService, DemoHoldService, JobsContractCheck],
  exports: [LeaderLockService, PipelineRunnerService, RetentionService, DemoHoldService],
})
export class SchedulerModule {}

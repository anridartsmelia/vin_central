import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Decides whether *this* process runs the scheduled work (interval dispatch,
 * stale-job reaping, discovery scans, restart recovery).
 *
 * Every replica of the API would otherwise fire the same @Cron every minute:
 * duplicate scrape jobs (the one-live-job-per-source check is not locked, so
 * two replicas can pass it simultaneously) and double discovery scans.
 *
 * Deployment model: run the API with SCHEDULER_ENABLED=false on N replicas,
 * plus one single-replica scheduler pod with SCHEDULER_ENABLED=true. Left
 * unset it defaults to true, so single-instance and local dev are unchanged.
 */
@Injectable()
export class LeaderService {
  private readonly logger = new Logger(LeaderService.name);
  readonly isScheduler: boolean;

  constructor(config: ConfigService) {
    this.isScheduler = config.get<string>('SCHEDULER_ENABLED', 'true') !== 'false';
    this.logger.log(
      this.isScheduler
        ? 'Scheduled jobs ENABLED in this instance'
        : 'Scheduled jobs disabled in this instance (SCHEDULER_ENABLED=false)',
    );
  }
}

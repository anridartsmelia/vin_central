import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { hostname } from 'os';
import { DataSource } from 'typeorm';
import { AssessmentRecoveryService } from '../ai/assessment-recovery.service';
import { latestSlot, parseCron, isValidTimeZone } from './cron';
import { LeaderLockService } from './leader-lock.service';
import { PipelineRunnerService, TickReport } from './pipeline-runner.service';
import { RetentionService } from './retention.service';

export interface SchedulerTickReport {
  at: string;
  reaped: number;
  pipelines: TickReport | null;
  retention: string | null;
  aiSweep: number | null;
  errors: string[];
}

/**
 * The scheduler's tick. Only the instance that holds the leader lock (LeaderLockService) does anything; on every other
 * replica the timer fires and returns at once.
 *
 *   each tick (SCHEDULER_TICK_MS, default 60 s)
 *     1  ops.reap_expired(): an ops.job whose lease ran out is requeued (attempts left) or finished (none left)
 *     2  pipelines: start the runs that are due (cron slot, demo hold, overlap), advance the running ones
 *     3  retention, once per slot of RETENTION_CRON (default 04:00 Asia/Tbilisi)
 *     4  AI assessment sweep, every AI_SWEEP_MINUTES (default 5)
 *     5  a row ops.scheduler_state 'leader' that says who leads and when it last ticked
 *   a finished job (NOTIFY ops_job_done on the leader's connection) triggers an extra advance of the pipelines at once, so the
 *   steps of a DAG follow each other without waiting for the next tick.
 *
 * The scrape side (interval dispatch of workerSchedules and the scrape lease reaper) stays in WorkerJobsService with their
 * @Cron decorators; they ask the same leader flag (LeaderService.isScheduler, now answered by the lock).
 */
@Injectable()
export class SchedulerService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Scheduler');
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private advancing = false;
  private advanceAgain = false;
  private unsubscribe: (() => void) | null = null;
  private ticks = 0;
  readonly tickMs: number;

  constructor(
    private readonly config: ConfigService,
    private readonly dataSource: DataSource,
    private readonly lock: LeaderLockService,
    private readonly pipelines: PipelineRunnerService,
    private readonly retention: RetentionService,
    private readonly ai: AssessmentRecoveryService,
  ) {
    this.tickMs = Math.max(1000, Number(config.get('SCHEDULER_TICK_MS', 60_000)) || 60_000);
  }

  onApplicationBootstrap(): void {
    if (!this.lock.enabled) return;
    this.unsubscribe = this.lock.onChange((event) => {
      if (event === 'acquired') void this.tick();
      else if (event === 'done') void this.advanceSoon();
    });
    this.timer = setInterval(() => void this.tick(), this.tickMs);
    this.timer.unref();
    // the lock may already have been taken before this provider started listening
    setTimeout(() => void this.tick(), 500).unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  /** A job finished: move the running pipelines on now (coalesced: at most one pass in flight, one more queued). */
  private async advanceSoon(): Promise<void> {
    if (!this.lock.isLeader) return;
    if (this.advancing) {
      this.advanceAgain = true;
      return;
    }
    this.advancing = true;
    try {
      do {
        this.advanceAgain = false;
        await this.pipelines.advanceAll(new Date());
      } while (this.advanceAgain && this.lock.isLeader);
    } catch (e) {
      this.logger.error(`advance after a finished job failed: ${(e as Error).message}`);
    } finally {
      this.advancing = false;
    }
  }

  /** One tick. Returns what it did, or null when this instance is not the leader (or a tick is already running). */
  async tick(now: Date = new Date()): Promise<SchedulerTickReport | null> {
    if (!this.lock.isLeader || this.ticking) return null;
    this.ticking = true;
    const report: SchedulerTickReport = { at: now.toISOString(), reaped: 0, pipelines: null, retention: null, aiSweep: null, errors: [] };
    try {
      this.ticks++;
      const guard = async (label: string, fn: () => Promise<void>): Promise<void> => {
        try {
          await fn();
        } catch (e) {
          const msg = `${label}: ${(e as Error).message}`;
          report.errors.push(msg);
          this.logger.error(msg);
        }
      };
      await guard('lease reaper', async () => {
        const rows: Array<{ n: number }> = await this.dataSource.query('SELECT ops.reap_expired()::int AS n');
        report.reaped = Number(rows[0]?.n ?? 0);
        if (report.reaped) this.logger.warn(`reaper: ${report.reaped} job(s) with an expired lease requeued or finished`);
      });
      await guard('pipelines', async () => {
        report.pipelines = await this.pipelines.tick(now);
      });
      await guard('retention', async () => {
        report.retention = await this.maybeRetention(now);
      });
      await guard('ai sweep', async () => {
        report.aiSweep = await this.maybeAiSweep(now);
      });
      await guard('state', async () => {
        await this.dataSource.query(
          `INSERT INTO ops.scheduler_state AS s (name, instance, host, pid, started_at, last_run_at, detail)
           VALUES ('leader', $1, $2, $3, $4, now(), $5::jsonb)
           ON CONFLICT (name) DO UPDATE
              SET instance = EXCLUDED.instance, host = EXCLUDED.host, pid = EXCLUDED.pid, started_at = EXCLUDED.started_at,
                  last_run_at = now(), detail = EXCLUDED.detail`,
          [
            this.lock.instanceId, hostname(), process.pid, this.lock.leaderSince ?? now,
            JSON.stringify({ ticks: this.ticks, tickMs: this.tickMs, reaped: report.reaped, pipelines: report.pipelines
              ? { seen: report.pipelines.pipelinesSeen, started: report.pipelines.runsStarted.length, skipped: report.pipelines.runsSkipped.length, advanced: report.pipelines.runsAdvanced, enqueued: report.pipelines.stepsEnqueued, errors: report.pipelines.definitionErrors }
              : null, errors: report.errors }),
          ],
        );
      });
      return report;
    } finally {
      this.ticking = false;
    }
  }

  private async state(name: string): Promise<{ last_run_at: Date; detail: Record<string, any> } | null> {
    const rows: Array<{ last_run_at: Date; detail: Record<string, any> }> = await this.dataSource.query(
      'SELECT last_run_at, detail FROM ops.scheduler_state WHERE name = $1', [name]);
    return rows[0] ?? null;
  }

  private async saveState(name: string, detail: Record<string, unknown>): Promise<void> {
    await this.dataSource.query(
      `INSERT INTO ops.scheduler_state (name, instance, last_run_at, detail) VALUES ($1, $2, now(), $3::jsonb)
       ON CONFLICT (name) DO UPDATE SET instance = EXCLUDED.instance, last_run_at = now(), detail = EXCLUDED.detail`,
      [name, this.lock.instanceId, JSON.stringify(detail)],
    );
  }

  /** Retention runs once per slot of RETENTION_CRON (a slot missed by less than 6 hours still runs). */
  private async maybeRetention(now: Date): Promise<string | null> {
    if (this.config.get<string>('RETENTION_ENABLED', 'true') === 'false') return null;
    const cron = this.config.get<string>('RETENTION_CRON', '0 4 * * *');
    const tz = this.config.get<string>('RETENTION_TZ', 'Asia/Tbilisi');
    if (!isValidTimeZone(tz)) throw new Error(`RETENTION_TZ "${tz}" is not a time zone`);
    const slot = latestSlot(parseCron(cron), tz, now, 360);
    if (!slot) return null;
    const last = await this.state('retention');
    if (last?.detail?.slot === slot.key) return null;
    const results = await this.retention.run();
    await this.saveState('retention', { slot: slot.key, results });
    return slot.key;
  }

  private async maybeAiSweep(now: Date): Promise<number | null> {
    const everyMin = Math.max(1, Number(this.config.get('AI_SWEEP_MINUTES', 5)) || 5);
    const last = await this.state('ai_sweep');
    if (last && now.getTime() - new Date(last.last_run_at).getTime() < everyMin * 60_000 - 1000) return null;
    const recovered = await this.ai.sweep();
    await this.saveState('ai_sweep', { recovered: recovered.map((r) => r.id) });
    return recovered.length;
  }
}

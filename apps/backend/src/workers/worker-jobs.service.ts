import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { SCRAPE_SOURCES, ScrapeJob, ScrapeSource } from '../entities/scrape-job.entity';
import { SettingsService } from '../settings/settings.service';
import { LeaderService } from '../common/leader.service';
import {
  ClaimedJob,
  clampLeaseSeconds,
  DEFAULT_LEASE_SECONDS,
  mapScrapeRow,
  SCRAPE_QUEUE,
} from './scrape-queue';

/** Per-source interval schedule, admin-editable (stored in app_settings). */
export interface WorkerSchedule {
  enabled: boolean;
  intervalMinutes: number;
  /** Default args for scheduled runs, e.g. { maxPages: 40 }. */
  args?: Record<string, unknown>;
  lastEnqueuedAt?: string | null;
}
export type WorkerSchedules = Record<string, WorkerSchedule>;

export const DEFAULT_SCHEDULES: WorkerSchedules = {
  myauto: { enabled: false, intervalMinutes: 360, args: { maxPages: 40 } },
  autohelperbot: { enabled: false, intervalMinutes: 1440, args: {} },
  copart: { enabled: false, intervalMinutes: 1440, args: {} },
  iaai: { enabled: false, intervalMinutes: 1440, args: {} },
};

/**
 * A job claimed by a worker that predates leases (no heartbeat, lease of DEFAULT_LEASE_SECONDS) is presumed dead
 * when its lease runs out. A row from before the lease columns existed has no lease at all: it is judged by this age.
 */
const LEGACY_STALE_MINUTES = DEFAULT_LEASE_SECONDS / 60;

export interface HeartbeatResult {
  /** false: the lease is lost (another token, or the job is no longer claimed or running). */
  held: boolean;
  cancelRequested: boolean;
  leaseExpiresAt: string | null;
}

export interface ReapedJob {
  jobId: number;
  source: string;
  outcome: 'requeued' | 'failed' | 'cancelled';
  attempts: number;
  maxAttempts: number;
  worker: string | null;
}

@Injectable()
export class WorkerJobsService {
  private readonly logger = new Logger(WorkerJobsService.name);

  constructor(
    @InjectRepository(ScrapeJob) private jobs: Repository<ScrapeJob>,
    private readonly dataSource: DataSource,
    private readonly settings: SettingsService,
    private readonly leader: LeaderService,
  ) {}

  // ------------------------------------------------------------- enqueue

  /**
   * Queue a scrape. One live job per source at a time; for AutoHelperBot one live job per VIN (so several VINs
   * can be collected side by side). Both rules are enforced by the database (ops.scrape_enqueue and a partial
   * unique index), not by a read followed by a write, so two replicas cannot both pass.
   */
  async enqueue(
    source: ScrapeSource,
    args: Record<string, unknown> = {},
    triggerType: 'manual' | 'schedule' = 'manual',
    requestedBy?: string,
  ) {
    if (!SCRAPE_SOURCES.includes(source)) {
      throw new NotFoundException(`Unknown scraper source '${source}'.`);
    }
    const rows: Array<{ job_id: number; created: boolean; status: string }> = await this.dataSource.query(
      'SELECT job_id, created, status FROM ops.scrape_enqueue($1, $2::jsonb, $3, $4)',
      [source, JSON.stringify(args ?? {}), triggerType, requestedBy ?? null],
    );
    const { job_id: id, created } = rows[0];
    const job = await this.jobs.findOneBy({ id });
    if (!job) throw new NotFoundException(`Job #${id} disappeared right after it was queued.`);
    if (!created) {
      return { enqueued: false, job, message: `A ${source} job is already ${job.status}.` };
    }
    this.logger.log(`Enqueued ${source} job #${job.id} (${triggerType})`);
    return { enqueued: true, job };
  }

  list(limit = 50) {
    return this.jobs.find({ order: { id: 'DESC' }, take: limit });
  }

  /** A pending job is cancelled at once; a claimed or running one is asked to stop at its next heartbeat. */
  async cancel(id: number) {
    const rows: Array<{ outcome: string | null }> = await this.dataSource.query(
      'SELECT ops.scrape_cancel($1, $2) AS outcome', [id, 'cancelled']);
    if (rows[0]?.outcome === null || rows[0]?.outcome === undefined) throw new NotFoundException(`No job #${id}`);
    const job = await this.jobs.findOneBy({ id });
    if (!job) throw new NotFoundException(`No job #${id}`);
    return job;
  }

  // ------------------------------------------------- worker-facing (HTTP)

  /**
   * Claim the oldest pending job this worker may do: the worker's capabilities must contain every capability the job
   * needs (an AutoHelperBot job needs office-vpn). FOR UPDATE SKIP LOCKED, so workers never grab the same row.
   * The claim grants a lease. With no job, the call still records the worker as alive (its idle heartbeat).
   * `capabilities` is what the claim may use: the caller has already cut it down to what the worker's token may say.
   */
  async claim(
    workerId: string,
    capabilities: string[],
    leaseSeconds?: unknown,
    queue: string = SCRAPE_QUEUE,
  ): Promise<ClaimedJob | null> {
    const lease = leaseSeconds === undefined || leaseSeconds === null ? DEFAULT_LEASE_SECONDS : clampLeaseSeconds(leaseSeconds);
    const rows: Array<Record<string, any>> = await this.dataSource.query(
      'SELECT * FROM ops.scrape_claim($1, $2::text[], $3, $4)',
      [workerId, capabilities, lease, queue],
    );
    if (!rows.length) return null;
    const job = mapScrapeRow(rows[0], true, lease);
    this.logger.log(`Job #${job.id} (${job.source}) claimed by ${workerId}, attempt ${job.attempts} of ${job.maxAttempts}, lease ${lease}s`);
    return job;
  }

  /** claimed -> running. null when the lease is lost or the job is not this worker's. */
  async markRunning(id: number, workerId: string, leaseToken: string | null): Promise<ClaimedJob | null> {
    const rows: Array<Record<string, any>> = await this.dataSource.query(
      'SELECT * FROM ops.scrape_running($1, $2, $3::uuid)', [id, workerId, leaseToken]);
    return rows.length ? mapScrapeRow(rows[0]) : null;
  }

  /** Does this worker (and token) still hold the job? Read only; asked before ingesting a payload. */
  async holdsLease(id: number, workerId: string, leaseToken: string | null): Promise<boolean> {
    const rows: Array<{ held: boolean }> = await this.dataSource.query(
      'SELECT ops.scrape_holds($1, $2, $3::uuid) AS held', [id, workerId, leaseToken]);
    return rows[0]?.held === true;
  }

  async heartbeat(id: number, workerId: string, leaseToken: string, extendSeconds: unknown): Promise<HeartbeatResult> {
    const extend = clampLeaseSeconds(extendSeconds);
    const rows: Array<{ held: boolean; cancel_requested: boolean; lease_expires_at: Date | null }> = await this.dataSource.query(
      'SELECT held, cancel_requested, lease_expires_at FROM ops.scrape_heartbeat($1, $2, $3::uuid, $4)',
      [id, workerId, leaseToken, extend],
    );
    const r = rows[0];
    return {
      held: r?.held === true,
      cancelRequested: r?.cancel_requested === true,
      leaseExpiresAt: r?.lease_expires_at ? new Date(r.lease_expires_at).toISOString() : null,
    };
  }

  /** Give the job back without losing an attempt. false when it was not held. */
  async release(id: number, workerId: string, leaseToken: string | null, reason?: string): Promise<boolean> {
    const rows: Array<{ released: boolean }> = await this.dataSource.query(
      'SELECT ops.scrape_release($1, $2, $3::uuid, $4) AS released', [id, workerId, leaseToken, reason ?? null]);
    const released = rows[0]?.released === true;
    if (released) this.logger.warn(`Job #${id} released by ${workerId}: ${reason ?? 'no reason given'}`);
    return released;
  }

  /**
   * Record the worker's report. null when the lease is not held any more (the job was requeued, finished or cancelled)
   * so the caller answers 409 and the worker discards its result instead of overwriting another worker's.
   */
  async complete(
    id: number,
    workerId: string,
    leaseToken: string | null,
    ok: boolean,
    message: string | null,
    result: Record<string, unknown> | null,
  ): Promise<ClaimedJob | null> {
    const rows: Array<Record<string, any>> = await this.dataSource.query(
      'SELECT * FROM ops.scrape_complete($1, $2, $3::uuid, $4, $5, $6::jsonb)',
      [id, workerId, leaseToken, ok, message, result === null ? null : JSON.stringify(result)],
    );
    if (!rows.length) return null;
    const job = mapScrapeRow(rows[0]);
    this.logger.log(`Job #${id} (${job.source}) finished: ${job.status}`);
    return job;
  }

  // ------------------------------------------------------------ schedules

  async getSchedules(): Promise<WorkerSchedules> {
    const stored = (await this.settings.getRaw('workerSchedules')) as WorkerSchedules | null;
    return { ...DEFAULT_SCHEDULES, ...(stored ?? {}) };
  }

  async setSchedule(source: string, patch: Partial<WorkerSchedule>) {
    const all = await this.getSchedules();
    if (!SCRAPE_SOURCES.includes(source as ScrapeSource)) {
      throw new NotFoundException(`Unknown scraper source '${source}'.`);
    }
    all[source] = { ...all[source], ...patch };
    await this.settings.setRaw('workerSchedules', all);
    return all[source];
  }

  /**
   * The interval dispatcher: every minute, enqueue a scheduled job for any
   * source whose interval has elapsed. Manual and scheduled jobs share the
   * same queue and the same one-live-job-per-source rule. Only the scheduler
   * (the leader, when the scheduler module is registered) runs it.
   */
  @Cron('* * * * *')
  async dispatchSchedules() {
    if (!this.leader.isScheduler) return;
    const schedules = await this.getSchedules();
    const now = Date.now();
    for (const [source, sched] of Object.entries(schedules)) {
      if (!sched.enabled || !sched.intervalMinutes) continue;
      const last = sched.lastEnqueuedAt ? new Date(sched.lastEnqueuedAt).getTime() : 0;
      if (now - last < sched.intervalMinutes * 60_000) continue;
      const res = await this.enqueue(source as ScrapeSource, sched.args ?? {}, 'schedule', 'scheduler');
      if (res.enqueued) {
        await this.setSchedule(source, { lastEnqueuedAt: new Date().toISOString() });
      }
    }
  }

  /**
   * Every minute: a job whose lease ran out (its worker died or lost the network) is REQUEUED with an attempt
   * counted, and finishes as an error only after its last attempt. This replaces the old rule that errored every
   * job claimed for more than 45 minutes. Cancelled and finished jobs are never touched.
   */
  @Cron('* * * * *')
  async reapStaleJobs() {
    if (!this.leader.isScheduler) return;
    try {
      const reaped = await this.reap();
      for (const r of reaped) {
        this.logger.warn(`Reaped job #${r.jobId} (${r.source}): ${r.outcome} after attempt ${r.attempts} of ${r.maxAttempts}, worker ${r.worker ?? '?'}`);
      }
    } catch (e) {
      this.logger.error(`Lease reaper failed: ${(e as Error).message}`);
    }
  }

  /** One pass of the reaper (also called by the tests). */
  async reap(): Promise<ReapedJob[]> {
    const rows: Array<{ job_id: number; source: string; outcome: ReapedJob['outcome']; attempts: number; max_attempts: number; worker: string | null }> =
      await this.dataSource.query('SELECT job_id, source, outcome, attempts, max_attempts, worker FROM ops.scrape_reap($1)', [LEGACY_STALE_MINUTES]);
    return rows.map((r) => ({
      jobId: Number(r.job_id),
      source: r.source,
      outcome: r.outcome,
      attempts: Number(r.attempts),
      maxAttempts: Number(r.max_attempts),
      worker: r.worker,
    }));
  }

  async stats() {
    const rows = await this.jobs.query(
      `SELECT status, COUNT(*)::int AS count FROM scrape_jobs GROUP BY 1`,
    );
    const lastPerSource = await this.jobs.query(
      `SELECT DISTINCT ON (source) source, status, finished_at, created_at
       FROM scrape_jobs ORDER BY source, id DESC`,
    );
    return { byStatus: rows, lastPerSource };
  }
}

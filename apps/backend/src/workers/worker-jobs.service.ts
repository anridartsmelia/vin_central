import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { SCRAPE_SOURCES, ScrapeJob, ScrapeSource } from '../entities/scrape-job.entity';
import { SettingsService } from '../settings/settings.service';
import { LeaderService } from '../common/leader.service';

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

/** A job stuck in claimed/running longer than this is presumed dead. */
const STALE_JOB_MINUTES = 45;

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

  async enqueue(
    source: ScrapeSource,
    args: Record<string, unknown> = {},
    triggerType: 'manual' | 'schedule' = 'manual',
    requestedBy?: string,
  ) {
    if (!SCRAPE_SOURCES.includes(source)) {
      throw new NotFoundException(`Unknown scraper source '${source}'.`);
    }
    // Coalesce: one live job per source at a time.
    const live = await this.jobs.findOne({
      where: { source, status: In(['pending', 'claimed', 'running']) },
      order: { id: 'DESC' },
    });
    if (live) return { enqueued: false, job: live, message: `A ${source} job is already ${live.status}.` };

    const job = await this.jobs.save(
      this.jobs.create({ source, args, triggerType, requestedBy: requestedBy ?? null }),
    );
    this.logger.log(`Enqueued ${source} job #${job.id} (${triggerType})`);
    return { enqueued: true, job };
  }

  list(limit = 50) {
    return this.jobs.find({ order: { id: 'DESC' }, take: limit });
  }

  async cancel(id: number) {
    const job = await this.jobs.findOneBy({ id });
    if (!job) throw new NotFoundException(`No job #${id}`);
    if (job.status === 'pending') {
      job.status = 'cancelled';
      job.finishedAt = new Date();
      await this.jobs.save(job);
    }
    return job;
  }

  // ------------------------------------------------- worker-facing (HTTP)

  /**
   * Atomically claim the oldest pending job. Uses FOR UPDATE SKIP LOCKED so
   * multiple workers never grab the same row.
   */
  async claim(workerId: string): Promise<ScrapeJob | null> {
    return this.dataSource.transaction(async (em) => {
      const row = await em
        .getRepository(ScrapeJob)
        .createQueryBuilder('j')
        .setLock('pessimistic_write')
        .setOnLocked('skip_locked')
        .where("j.status = 'pending'")
        .orderBy('j.id', 'ASC')
        .getOne();
      if (!row) return null;
      row.status = 'claimed';
      row.workerId = workerId;
      row.claimedAt = new Date();
      await em.save(row);
      return row;
    });
  }

  async markRunning(id: number, workerId: string) {
    await this.jobs.update({ id, workerId }, { status: 'running' });
    return this.jobs.findOneBy({ id });
  }

  async complete(
    id: number,
    workerId: string,
    ok: boolean,
    message: string | null,
    result: Record<string, unknown> | null,
  ) {
    const job = await this.jobs.findOneBy({ id });
    if (!job || job.workerId !== workerId) {
      throw new NotFoundException(`Job #${id} not found for this worker.`);
    }
    job.status = ok ? 'success' : 'error';
    job.message = message;
    job.result = result;
    job.finishedAt = new Date();
    await this.jobs.save(job);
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
   * same queue and the same one-live-job-per-source rule.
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

  /** Requeue jobs whose worker died mid-run. */
  @Cron('*/5 * * * *')
  async reapStaleJobs() {
    if (!this.leader.isScheduler) return;
    const cutoff = new Date(Date.now() - STALE_JOB_MINUTES * 60_000);
    const stale = await this.jobs
      .createQueryBuilder('j')
      .where("j.status IN ('claimed','running')")
      .andWhere('j.claimed_at < :cutoff', { cutoff })
      .getMany();
    for (const j of stale) {
      j.status = 'error';
      j.message = `Worker ${j.workerId ?? '?'} did not report back within ${STALE_JOB_MINUTES} min — presumed dead.`;
      j.finishedAt = new Date();
      await this.jobs.save(j);
      this.logger.warn(`Reaped stale job #${j.id} (${j.source})`);
    }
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

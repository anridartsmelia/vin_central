import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Vehicle } from '../entities/vehicle.entity';
import { GatheringJob } from '../entities/gathering-job.entity';
import { VinLookup } from '../entities/vin-lookup.entity';
import { LeaderService } from '../common/leader.service';
import {
  JOB_STATUS, JobStatus, VIN_STATUS, VinStatus, deriveVinStatus, isTerminal,
} from './status';

/** A unit of work the orchestrator can run for a VIN. */
/** A task may return SKIPPED to say "already had it, nothing fetched". */
export const SKIPPED = Symbol('skipped');

export interface SourceTask {
  source: string;
  run: () => Promise<unknown>;
  /** Transient failures are retried; permanent ones fail fast. */
  retries?: number;
}

const DEFAULT_RETRIES = 2;         // 1 initial attempt + 2 retries
const BACKOFF_MS = [1000, 4000];   // waits before retry 1 and retry 2

@Injectable()
export class GatheringService implements OnModuleInit {
  private readonly logger = new Logger(GatheringService.name);

  constructor(
    @InjectRepository(Vehicle) private vehicles: Repository<Vehicle>,
    @InjectRepository(GatheringJob) private jobs: Repository<GatheringJob>,
    @InjectRepository(VinLookup) private lookups: Repository<VinLookup>,
    private readonly leader: LeaderService,
  ) {}

  /**
   * Recovery on boot: the in-process queue doesn't survive a restart, so any
   * job still marked running/pending was orphaned. Dead-letter it with a clear
   * reason and re-derive the VIN status, rather than leaving VINs stuck
   * "gathering" forever.
   */
  async onModuleInit() {
    // Only the scheduler instance recovers, or every replica would race to
    // dead-letter the same orphaned rows on a rolling restart.
    if (!this.leader.isScheduler) return;
    const orphans = await this.jobs.find({
      where: [{ status: JOB_STATUS.RUNNING }, { status: JOB_STATUS.PENDING }],
    });
    if (!orphans.length) return;
    for (const j of orphans) {
      j.status = JOB_STATUS.DEAD_LETTER;
      j.lastError = 'Interrupted by a server restart — requeue to retry.';
      j.finishedAt = new Date();
      await this.jobs.save(j);
    }
    const vins = [...new Set(orphans.map((j) => j.vin))];
    for (const vin of vins) await this.refreshVinStatus(vin);
    this.logger.warn(
      `Recovered ${orphans.length} orphaned job(s) across ${vins.length} VIN(s) after restart.`,
    );
  }

  // ---------------------------------------------------------------- lookups

  /** Record that a user looked this VIN up (KIR-9 per-user history). */
  async recordLookup(userId: number | null | undefined, vin: string) {
    if (!userId) return;
    const existing = await this.lookups.findOneBy({ userId, vin });
    if (existing) {
      existing.lookupCount += 1;
      existing.lastLookedUpAt = new Date();
      await this.lookups.save(existing);
    } else {
      await this.lookups.save(this.lookups.create({ userId, vin, lookupCount: 1 }));
    }
  }

  /** A user's own lookup history, newest first, with live gathering status. */
  async myLookups(userId: number, limit = 50) {
    const rows = await this.lookups.find({
      where: { userId },
      order: { lastLookedUpAt: 'DESC' },
      take: limit,
    });
    return Promise.all(
      rows.map(async (l) => {
        const v = await this.vehicles.findOneBy({ vin: l.vin });
        const jobs = await this.jobs.find({ where: { vin: l.vin }, order: { id: 'ASC' } });
        return {
          vin: l.vin,
          lookupCount: l.lookupCount,
          firstLookedUpAt: l.firstLookedUpAt,
          lastLookedUpAt: l.lastLookedUpAt,
          year: v?.year ?? null,
          make: v?.make ?? null,
          model: v?.model ?? null,
          status: (v?.gatheringStatus ?? VIN_STATUS.PENDING) as VinStatus,
          statusUpdatedAt: v?.gatheringUpdatedAt ?? null,
          sources: jobs.map((j) => ({
            source: j.source, status: j.status, attempts: j.attempts, error: j.lastError,
          })),
        };
      }),
    );
  }

  // ---------------------------------------------------------------- status

  /** Live status for one VIN + its per-source jobs. */
  async statusFor(vin: string) {
    const v = await this.vehicles.findOneBy({ vin });
    const jobs = await this.jobs.find({ where: { vin }, order: { id: 'ASC' } });
    const status = (v?.gatheringStatus ?? deriveVinStatus(jobs)) as VinStatus;
    return {
      vin,
      status,
      terminal: isTerminal(status),
      updatedAt: v?.gatheringUpdatedAt ?? null,
      sources: jobs.map((j) => ({
        source: j.source,
        status: j.status,
        attempts: j.attempts,
        error: j.lastError,
        finishedAt: j.finishedAt,
      })),
    };
  }

  /** Recompute and persist a VIN's status from its jobs. */
  private async refreshVinStatus(vin: string): Promise<VinStatus> {
    const jobs = await this.jobs.find({ where: { vin } });
    const status = deriveVinStatus(jobs);
    await this.vehicles.update({ vin }, { gatheringStatus: status, gatheringUpdatedAt: new Date() });
    return status;
  }

  /** Jobs that exhausted their retries — the dead-letter queue. */
  deadLetters(limit = 50) {
    return this.jobs.find({
      where: { status: JOB_STATUS.DEAD_LETTER },
      order: { updatedAt: 'DESC' },
      take: limit,
    });
  }

  /** Requeue a dead-lettered job so the next run retries that source. */
  async retryDeadLetter(id: number) {
    const job = await this.jobs.findOneBy({ id });
    if (!job) return { requeued: false, reason: 'not found' };
    job.status = JOB_STATUS.PENDING;
    job.attempts = 0;
    job.lastError = null;
    job.finishedAt = null;
    await this.jobs.save(job);
    await this.refreshVinStatus(job.vin);
    return { requeued: true, id, vin: job.vin, source: job.source };
  }

  // ---------------------------------------------------------- orchestration

  /**
   * Run all source tasks for a VIN, tracking each as a job:
   *   pending → running → succeeded | failed → dead_letter (after retries)
   * then derive and persist the VIN's canonical status.
   */
  async orchestrate(vin: string, tasks: SourceTask[], runId?: number) {
    // Fresh job rows for this run.
    await this.jobs.delete({ vin });
    const jobRows = await this.jobs.save(
      tasks.map((t) =>
        this.jobs.create({ vin, source: t.source, status: JOB_STATUS.PENDING, runId: runId ?? null }),
      ),
    );
    await this.vehicles.update(
      { vin },
      { gatheringStatus: VIN_STATUS.PENDING, gatheringUpdatedAt: new Date() },
    );

    const outcomes: Record<string, { status: JobStatus; attempts: number; error?: string }> = {};

    for (const task of tasks) {
      const job = jobRows.find((j) => j.source === task.source)!;
      const maxRetries = task.retries ?? DEFAULT_RETRIES;

      job.status = JOB_STATUS.RUNNING;
      await this.jobs.save(job);
      await this.refreshVinStatus(vin);

      let lastErr: unknown = null;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        job.attempts = attempt + 1;
        try {
          const res = await task.run();
          // A source that was already cached reports SKIPPED — no fetch happened.
          job.status = res === SKIPPED ? JOB_STATUS.SKIPPED : JOB_STATUS.SUCCEEDED;
          job.lastError = null;
          lastErr = null;
          break;
        } catch (err: any) {
          lastErr = err;
          job.lastError = String(err?.message ?? err).slice(0, 500);
          // Permanent conditions (spend cap, auth) won't fix themselves — don't
          // burn retries on them.
          if (err?.status === 403 || /spend cap|unauthor/i.test(job.lastError)) {
            this.logger.warn(`${vin}/${task.source}: permanent failure, no retry`);
            break;
          }
          this.logger.warn(
            `${vin}/${task.source} attempt ${attempt + 1} failed: ${job.lastError}`,
          );
          if (attempt < maxRetries) {
            await new Promise((r) => setTimeout(r, BACKOFF_MS[attempt] ?? 4000));
          }
        }
      }

      if (lastErr) {
        // Retries exhausted → dead-letter for later inspection/requeue.
        job.status = JOB_STATUS.DEAD_LETTER;
      }
      job.finishedAt = new Date();
      await this.jobs.save(job);
      await this.refreshVinStatus(vin);

      outcomes[task.source] = {
        status: job.status,
        attempts: job.attempts,
        ...(job.lastError ? { error: job.lastError } : {}),
      };
    }

    const status = await this.refreshVinStatus(vin);
    this.logger.log(`${vin}: gathering finished → ${status}`);
    return { vin, status, sources: outcomes };
  }
}

import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AutohelperbotRecord } from '../entities/autohelperbot-record.entity';
import { RunsService } from '../runs/runs.service';
import { ProvenanceService } from '../provenance/provenance.service';
import { WorkerJobsService } from '../workers/worker-jobs.service';

@Injectable()
export class AutohelperbotService {
  private readonly logger = new Logger(AutohelperbotService.name);

  constructor(
    private readonly runs: RunsService,
    private readonly provenance: ProvenanceService,
    private readonly workerJobs: WorkerJobsService,
    @InjectRepository(AutohelperbotRecord) private repo: Repository<AutohelperbotRecord>,
  ) {}

  /**
   * Collect autohelperbot data for a VIN. The scrape runs on the vinworker
   * fleet: this checks the cache, then enqueues an `autohelperbot` job; the
   * worker scrapes (it needs the office VPN) and posts the payload back,
   * where IngestService stores the record + provenance and logs the run.
   * DEDUP: returns the cached record if one exists for the VIN, unless force.
   */
  async collect(vinRaw: string, force = false, requestedBy?: string) {
    const vin = vinRaw.trim().toUpperCase();

    const existing = await this.repo.findOneBy({ vin });
    if (existing && !force) {
      const run = await this.runs.start('collect_autohelperbot', vin);
      await this.runs.finish(run, 'skipped', 'cached record reused');
      return { vin, cached: true };
    }

    await this.provenance.ensureVehicle(vin);
    const res = await this.workerJobs.enqueue('autohelperbot', { vin }, 'manual', requestedBy);
    if (!res.enqueued) {
      return { vin, cached: false, queued: false, jobId: res.job.id, message: res.message };
    }
    this.logger.log(`Queued autohelperbot job #${res.job.id} for ${vin}`);
    return {
      vin,
      cached: false,
      queued: true,
      jobId: res.job.id,
      message: 'Queued — a worker is scraping AutoHelperBot (needs the office VPN).',
    };
  }
}

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { RunsService } from '../runs/runs.service';
import { WorkerJobsService } from '../workers/worker-jobs.service';
import { ScrapeSource } from '../entities/scrape-job.entity';

/** Sources that run on the vinworker fleet (queue → worker → ingest). */
const WORKER_SOURCES: ScrapeSource[] = ['copart', 'iaai'];

@Injectable()
export class ScrapersService {
  private readonly logger = new Logger(ScrapersService.name);
  private readonly radDir: string;

  constructor(
    private readonly config: ConfigService,
    private readonly runs: RunsService,
    private readonly workerJobs: WorkerJobsService,
  ) {
    this.radDir = this.config.get<string>('RAD_DIR', '');
  }

  /**
   * Trigger a scraper.
   *
   * copart/iaai — enqueued as a worker job: a vinworker pod claims it, runs
   * the export scraper, and the CSV rows are ingested by the backend when the
   * job completes. No local browser, no RAD_DIR needed.
   *
   * autoastat — still a local-dev spawn (per-VIN manual tool with no worker
   * handler; needs RAD_DIR + a visible browser on the operator machine).
   */
  async trigger(sourceKey: string, vin?: string, requestedBy?: string) {
    if (WORKER_SOURCES.includes(sourceKey as ScrapeSource)) {
      const res = await this.workerJobs.enqueue(sourceKey as ScrapeSource, {}, 'manual', requestedBy);
      if (!res.enqueued) {
        return { queued: false, jobId: res.job.id, status: res.job.status, message: res.message };
      }
      return {
        queued: true,
        jobId: res.job.id,
        status: 'queued',
        message:
          'Queued — a worker will run the scraper and add the fresh listings automatically. ' +
          'Watch progress under Admin → Workers.',
      };
    }

    if (sourceKey !== 'autoastat') {
      throw new Error(`Unknown scraper '${sourceKey}' (use copart|iaai|autoastat).`);
    }
    if (!vin) throw new Error(`Scraper 'autoastat' requires a vin.`);
    return this.spawnLocal(vin);
  }

  /** Legacy operator-machine path for autoastat (real, visible browser). */
  private async spawnLocal(vin: string) {
    if (!this.radDir || !fs.existsSync(this.radDir)) {
      throw new Error(`RAD_DIR is not set or does not exist: ${this.radDir}`);
    }
    const python = path.join(this.radDir, '.venv', 'bin', 'python');
    const script = path.join(this.radDir, 'autoastat_scraper.py');
    if (!fs.existsSync(python)) throw new Error(`Python venv not found at ${python}`);
    if (!fs.existsSync(script)) throw new Error(`Scraper script not found at ${script}`);

    const run = await this.runs.start('scrape_autoastat', vin);
    const logPath = path.join(this.radDir, 'data', `scrape_autoastat_${run.id}.log`);
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    const logStream = fs.createWriteStream(logPath, { flags: 'a' });

    this.logger.log(`Spawning autoastat scraper for ${vin}`);
    const child = spawn(python, [script, vin], { cwd: this.radDir, env: { ...process.env } });
    child.stdout.pipe(logStream);
    child.stderr.pipe(logStream);

    child.on('close', async (code) => {
      logStream.end();
      const tail = this.tailLog(logPath, 800);
      if (code !== 0) {
        await this.runs.finish(run, 'error', `exit ${code}`, { logPath, tail });
      } else {
        await this.runs.finish(run, 'success', `exit ${code}`, {
          logPath,
          tail,
          note: 'autoastat saves JSON; no DB table to import into',
        });
      }
    });
    child.on('error', async (err) => {
      logStream.end();
      await this.runs.finish(run, 'error', err.message, { logPath });
    });

    return {
      runId: run.id,
      source: 'scrape_autoastat',
      status: 'running',
      message:
        'Scraper launched locally. It opens a real browser window; complete any login / ' +
        'Cloudflare check there. Watch progress under Run history.',
      logPath,
    };
  }

  private tailLog(file: string, chars: number): string {
    try {
      const s = fs.readFileSync(file, 'utf8');
      return s.slice(-chars);
    } catch {
      return '';
    }
  }
}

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
    // A child process of the API is a developer-machine feature. It is off unless the operator turns it on, so a deployed API never spawns one,
    // and the VIN is checked before it becomes an argument.
    if (this.config.get<string>('ALLOW_LOCAL_SPAWN', '').trim().toLowerCase() !== 'true') {
      throw new Error(`Scraper 'autoastat' runs a local browser on an operator machine; it is disabled here (set ALLOW_LOCAL_SPAWN=true on that machine).`);
    }
    if (!/^[A-HJ-NPR-Z0-9]{17}$/i.test(vin)) throw new Error(`'${String(vin).slice(0, 20)}' is not a VIN (17 letters and digits).`);
    return this.spawnLocal(vin.toUpperCase());
  }

  /** The environment a spawned scraper gets: the API's own, without anything that looks like a secret or a database address. */
  private childEnv(): NodeJS.ProcessEnv {
    const out: NodeJS.ProcessEnv = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (/SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE|CREDENTIAL|API_KEY|DATABASE_URL|^PG[A-Z]*$|ASSERTION|KEY$/i.test(k)) continue;
      out[k] = v;
    }
    return out;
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
    const child = spawn(python, [script, vin], { cwd: this.radDir, env: this.childEnv() });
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

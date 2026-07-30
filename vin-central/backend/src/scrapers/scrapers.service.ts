import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { RunsService } from '../runs/runs.service';
import { RunSource } from '../entities/collection-run.entity';
import { ImportService } from '../import/import.service';

const SCRIPTS: Record<string, { file: string; source: RunSource; needsVin: boolean }> = {
  copart: { file: 'scraper.py', source: 'scrape_copart', needsVin: false },
  iaai: { file: 'iaai_scraper.py', source: 'scrape_iaai', needsVin: false },
  autoastat: { file: 'autoastat_scraper.py', source: 'scrape_autoastat', needsVin: true },
};

@Injectable()
export class ScrapersService {
  private readonly logger = new Logger(ScrapersService.name);
  private readonly radDir: string;

  constructor(
    private readonly config: ConfigService,
    private readonly runs: RunsService,
    private readonly importer: ImportService,
  ) {
    this.radDir = this.config.get<string>('RAD_DIR', '');
  }

  /**
   * Launch a Python scraper (copart|iaai|autoastat). These open a REAL browser
   * window and may require manual login / Cloudflare interaction, so we start
   * the process, return the run immediately, and finalize the run row when the
   * process exits. Progress/output is tee'd to rad/data/scrape_<source>_<id>.log.
   */
  async trigger(sourceKey: string, vin?: string) {
    const cfg = SCRIPTS[sourceKey];
    if (!cfg) {
      throw new Error(`Unknown scraper '${sourceKey}' (use copart|iaai|autoastat).`);
    }
    if (!this.radDir || !fs.existsSync(this.radDir)) {
      throw new Error(`RAD_DIR is not set or does not exist: ${this.radDir}`);
    }
    if (cfg.needsVin && !vin) {
      throw new Error(`Scraper '${sourceKey}' requires a vin.`);
    }

    const python = path.join(this.radDir, '.venv', 'bin', 'python');
    const script = path.join(this.radDir, cfg.file);
    if (!fs.existsSync(python)) throw new Error(`Python venv not found at ${python}`);
    if (!fs.existsSync(script)) throw new Error(`Scraper script not found at ${script}`);

    const run = await this.runs.start(cfg.source, vin ?? null);
    const args = [script];
    if (cfg.needsVin && vin) args.push(vin);

    const logPath = path.join(this.radDir, 'data', `scrape_${sourceKey}_${run.id}.log`);
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    const logStream = fs.createWriteStream(logPath, { flags: 'a' });

    this.logger.log(`Spawning scraper: ${python} ${args.join(' ')}`);
    const child = spawn(python, args, {
      cwd: this.radDir,
      env: { ...process.env },
      detached: false,
    });
    child.stdout.pipe(logStream);
    child.stderr.pipe(logStream);

    child.on('close', async (code) => {
      logStream.end();
      const tail = this.tailLog(logPath, 800);
      if (code !== 0) {
        await this.runs.finish(run, 'error', `exit ${code}`, { logPath, tail });
        return;
      }

      // Scrape succeeded → auto-import the fresh CSV into the DB so the data
      // is centralized without a separate manual "Import CSV" click.
      let autoImport: unknown = null;
      try {
        if (sourceKey === 'copart') {
          autoImport = await this.importer.importCopart();
        } else if (sourceKey === 'iaai') {
          autoImport = await this.importer.importIaai();
        } else {
          autoImport = { note: 'autoastat saves JSON; no DB table to import into' };
        }
      } catch (e: any) {
        this.logger.error(`Auto-import after ${sourceKey} scrape failed: ${e.message}`);
        autoImport = { error: e.message };
      }

      const msg =
        sourceKey === 'copart' || sourceKey === 'iaai'
          ? `exit ${code}; auto-imported CSV to DB`
          : `exit ${code}`;
      await this.runs.finish(run, 'success', msg, { logPath, tail, autoImport });
    });
    child.on('error', async (err) => {
      logStream.end();
      await this.runs.finish(run, 'error', err.message, { logPath });
    });

    return {
      runId: run.id,
      source: cfg.source,
      status: 'running',
      message:
        'Scraper launched. It opens a real browser window; complete any login / ' +
        'Cloudflare check there. On success the fresh CSV is auto-imported to the ' +
        'DB. Watch progress under Run history.',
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

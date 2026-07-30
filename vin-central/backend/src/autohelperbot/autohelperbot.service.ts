import {
  BadGatewayException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { AutohelperbotRecord } from '../entities/autohelperbot-record.entity';
import { RunsService } from '../runs/runs.service';
import { ProvenanceService } from '../provenance/provenance.service';
import { mapAutohelperbot } from '../provenance/mappers';

@Injectable()
export class AutohelperbotService {
  private readonly logger = new Logger(AutohelperbotService.name);
  private readonly radDir: string;

  constructor(
    private readonly config: ConfigService,
    private readonly runs: RunsService,
    private readonly provenance: ProvenanceService,
    @InjectRepository(AutohelperbotRecord) private repo: Repository<AutohelperbotRecord>,
  ) {
    this.radDir = this.config.get<string>('RAD_DIR', '');
  }

  /**
   * Collect autohelperbot data for a VIN: run the Python scraper (headless),
   * read its JSON output, store the raw record and ingest attributes.
   * DEDUP: skips if a record already exists for the VIN, unless force.
   */
  async collect(vinRaw: string, force = false) {
    const vin = vinRaw.trim().toUpperCase();
    const run = await this.runs.start('collect_autohelperbot', vin);
    try {
      const existing = await this.repo.findOneBy({ vin });
      if (existing && !force) {
        await this.runs.finish(run, 'skipped', 'cached record reused');
        return { vin, cached: true };
      }

      await this.provenance.ensureVehicle(vin);
      const before = this.latestJsonFor(vin);
      await this.runScraper(vin);
      const jsonPath = this.latestJsonFor(vin, before);
      if (!jsonPath) throw new Error('Scraper produced no JSON output.');

      const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
      const rec = await this.repo.save(
        this.repo.create({
          vin,
          url: data.url ?? null,
          photoCount: Array.isArray(data.photos) ? data.photos.length : 0,
          raw: data,
        }),
      );
      await this.provenance.ingest(vin, 'autohelperbot', rec.id, mapAutohelperbot(data));

      await this.runs.finish(run, 'success', `scraped (${rec.photoCount} photos)`);
      return { vin, cached: false, photoCount: rec.photoCount };
    } catch (err: any) {
      const msg = err?.message ?? String(err);
      await this.runs.finish(run, 'error', msg);
      // Site unreachable — autohelperbot.com requires the work VPN.
      if (/ERR_NAME_NOT_RESOLVED|ERR_CONNECTION|ERR_INTERNET|ERR_TIMED_OUT|net::|ENOTFOUND|ETIMEDOUT/i.test(msg)) {
        throw new BadGatewayException(
          'AutoHelperBot is unreachable — is the work VPN connected?',
        );
      }
      // A VIN that has no AutoHelperBot listing is a normal "not found", not a 500.
      if (/did not reach a car detail|no json output|not reach a car/i.test(msg)) {
        throw new NotFoundException(`AutoHelperBot has no listing for VIN ${vin}.`);
      }
      throw new BadGatewayException(`AutoHelperBot failed: ${msg.slice(0, 200)}`);
    }
  }

  private latestJsonFor(vin: string, exclude?: string | null): string | null {
    const dir = path.join(this.radDir, 'data');
    if (!fs.existsSync(dir)) return null;
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.startsWith(`autohelperbot_${vin}_`) && f.endsWith('.json'))
      .map((f) => path.join(dir, f))
      .sort();
    const latest = files[files.length - 1] ?? null;
    return latest === exclude ? null : latest;
  }

  private runScraper(vin: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const python = path.join(this.radDir, '.venv', 'bin', 'python');
      const script = path.join(this.radDir, 'autohelperbot_scraper.py');
      if (!fs.existsSync(python)) return reject(new Error(`Python venv not found at ${python}`));
      if (!fs.existsSync(script)) return reject(new Error(`Scraper not found at ${script}`));
      this.logger.log(`Running autohelperbot scraper for ${vin}...`);
      const child = spawn(python, [script, vin], {
        cwd: this.radDir,
        env: { ...process.env, HEADLESS: 'true' },
      });
      let out = '';
      child.stdout.on('data', (d) => (out += d.toString()));
      child.stderr.on('data', (d) => (out += d.toString()));
      child.on('close', (code) => {
        if (code === 0) return resolve();
        // Surface the scraper's own reason (it prints "ERROR: ..." to stdout).
        const m = out.match(/ERROR:\s*(.+)/);
        reject(new Error(m ? m[1].trim() : `scraper exited ${code}`));
      });
      child.on('error', reject);
    });
  }
}

import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as fs from 'fs';
import * as path from 'path';
import { CarfaxReport } from '../entities/carfax-report.entity';
import { RunsService } from '../runs/runs.service';
import { ProvenanceService } from '../provenance/provenance.service';
import { mapCarfax } from '../provenance/mappers';
import { SettingsService } from '../settings/settings.service';

@Injectable()
export class CarfaxService {
  private readonly logger = new Logger(CarfaxService.name);
  private readonly baseUrl: string;
  private readonly user: string;
  private readonly password: string;
  private readonly storageDir: string;
  private readonly pollIntervalMs: number;
  private readonly maxPolls: number;

  constructor(
    private readonly config: ConfigService,
    private readonly runs: RunsService,
    private readonly provenance: ProvenanceService,
    private readonly settings: SettingsService,
    @InjectRepository(CarfaxReport) private reports: Repository<CarfaxReport>,
  ) {
    this.baseUrl = this.config
      .get<string>('CARFAX_BASE_URL', 'https://carfax.studio/api')
      .replace(/\/+$/, '');
    this.user = this.config.get<string>('CARFAX_USER', '');
    this.password = this.config.get<string>('CARFAX_PASSWORD', '');
    this.storageDir = this.config.get<string>(
      'CARFAX_STORAGE_DIR',
      path.join(process.cwd(), 'storage', 'carfax'),
    );
    this.pollIntervalMs = Number(this.config.get('CARFAX_POLL_INTERVAL_MS', 5000));
    this.maxPolls = Number(this.config.get('CARFAX_MAX_POLLS', 40));
  }

  private async post(endpoint: string, body: unknown, token?: string) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    return fetch(`${this.baseUrl}/${endpoint}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
  }

  private async login(): Promise<string> {
    if (!this.user || !this.password) {
      throw new Error('CARFAX_USER / CARFAX_PASSWORD are not configured.');
    }
    const res = await this.post('auth', { username: this.user, password: this.password });
    if (!res.ok) throw new Error(`CarFax login failed (${res.status}).`);
    const { token } = (await res.json()) as { token: string };
    if (!token) throw new Error('CarFax login returned no token.');
    return token;
  }

  /**
   * Collect a CarFax report for a VIN: login → request → poll → download PDF.
   * DEDUP: if a successful report already exists on disk we return it without
   * re-requesting, unless force=true.
   */
  async collect(vinRaw: string, force = false) {
    const vin = vinRaw.trim().toUpperCase();
    const run = await this.runs.start('collect_carfax', vin);
    try {
      const existing = await this.reports.findOne({
        where: { vin, status: 'Success' },
        order: { fetchedAt: 'DESC' },
      });
      if (existing && existing.filePath && fs.existsSync(existing.filePath) && !force) {
        await this.runs.finish(run, 'skipped', 'cached report reused');
        return { vin, status: 'Success', cached: true };
      }

      await this.settings.assertWithinCap('carfax');
      await this.provenance.ensureVehicle(vin);
      const token = await this.login();

      const reqRes = await this.post('requestCarFax', { vin }, token);
      if (!reqRes.ok) throw new Error(`requestCarFax failed: ${await reqRes.text()}`);

      // Poll for readiness.
      let ready = false;
      for (let i = 0; i < this.maxPolls; i++) {
        await new Promise((r) => setTimeout(r, this.pollIntervalMs));
        const stRes = await this.post('getCarFaxStatus', { vin }, token);
        if (!stRes.ok) continue;
        const { status } = (await stRes.json()) as { status: string };
        if (status === 'Success') {
          ready = true;
          break;
        }
        if (status === 'Failed') throw new Error('CarFax reported status: Failed');
      }
      if (!ready) throw new Error(`Timed out waiting for CarFax report (${vin}).`);

      // Download the PDF.
      const pdfRes = await this.post('getCarFax', { vin }, token);
      if (!pdfRes.ok) throw new Error(`getCarFax download failed: ${await pdfRes.text()}`);
      const buffer = Buffer.from(await pdfRes.arrayBuffer());

      fs.mkdirSync(this.storageDir, { recursive: true });
      const filePath = path.join(this.storageDir, `CarFax_${vin}.pdf`);
      fs.writeFileSync(filePath, buffer);

      const rec = await this.reports.save(
        this.reports.create({ vin, status: 'Success', filePath }),
      );
      await this.provenance.ingest(vin, 'carfax', rec.id, mapCarfax('Success'));
      await this.settings.recordSpend('carfax', vin);
      await this.runs.finish(run, 'success', `report saved (${buffer.length} bytes)`);
      return { vin, status: 'Success', cached: false, bytes: buffer.length };
    } catch (err: any) {
      await this.runs.finish(run, 'error', err?.message ?? String(err));
      throw err;
    }
  }

  /** Absolute path to a stored PDF, or throws 404. */
  async filePathFor(vinRaw: string): Promise<string> {
    const vin = vinRaw.trim().toUpperCase();
    const row = await this.reports.findOne({ where: { vin }, order: { fetchedAt: 'DESC' } });
    if (!row?.filePath || !fs.existsSync(row.filePath)) {
      throw new NotFoundException(`No CarFax PDF stored for VIN ${vin}`);
    }
    return row.filePath;
  }
}

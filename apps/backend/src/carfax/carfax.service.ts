import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { apiError } from '../common/api-error';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Readable } from 'stream';
import { CarfaxReport } from '../entities/carfax-report.entity';
import { RunsService } from '../runs/runs.service';
import { ProvenanceService } from '../provenance/provenance.service';
import { mapCarfax } from '../provenance/mappers';
import { SettingsService } from '../settings/settings.service';
import { StorageService } from '../storage/storage.service';
import { extractPdfText, normalise } from './pdf-text';

@Injectable()
export class CarfaxService {
  private readonly logger = new Logger(CarfaxService.name);
  private readonly baseUrl: string;
  private readonly user: string;
  private readonly password: string;
  private readonly pollIntervalMs: number;
  private readonly maxPolls: number;

  constructor(
    private readonly config: ConfigService,
    private readonly runs: RunsService,
    private readonly provenance: ProvenanceService,
    private readonly settings: SettingsService,
    private readonly storage: StorageService,
    @InjectRepository(CarfaxReport) private reports: Repository<CarfaxReport>,
  ) {
    this.baseUrl = this.config
      .get<string>('CARFAX_BASE_URL', 'https://carfax.studio/api')
      .replace(/\/+$/, '');
    this.user = this.config.get<string>('CARFAX_USER', '');
    this.password = this.config.get<string>('CARFAX_PASSWORD', '');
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
      // 503 provider_not_configured, not a bare Error (a 500): the web app shows "not configured". The message is unchanged, so the
      // attempt is still recorded as NotConfigured by collect() below.
      throw apiError(503, 'provider_not_configured', 'CARFAX_USER / CARFAX_PASSWORD are not configured.');
    }
    const res = await this.post('auth', { username: this.user, password: this.password });
    if (!res.ok) throw new Error(`CarFax login failed (${res.status}).`);
    const { token } = (await res.json()) as { token: string };
    if (!token) throw new Error('CarFax login returned no token.');
    return token;
  }

  /**
   * Collect a CarFax report for a VIN: login → request → poll → download PDF.
   * DEDUP: if a successful report is already in storage we return it without
   * re-requesting, unless force=true.
   */
  async collect(vinRaw: string, force = false, userEmail?: string | null) {
    const vin = vinRaw.trim().toUpperCase();
    const run = await this.runs.start('collect_carfax', vin);
    try {
      const existing = await this.reports.findOne({
        where: { vin, status: 'Success' },
        order: { fetchedAt: 'DESC' },
      });
      if (
        existing?.filePath &&
        !force &&
        (await this.storage.exists(existing.filePath))
      ) {
        await this.runs.finish(run, 'skipped', 'cached report reused');
        return { vin, status: 'Success', cached: true };
      }

      await this.settings.assertWithinCap('carfax', userEmail);
      await this.provenance.ensureVehicle(vin);
      const token = await this.login();

      const reqRes = await this.post('requestCarFax', { vin }, token);
      if (!reqRes.ok) throw new Error(`requestCarFax failed: ${await reqRes.text()}`);

      // Poll for readiness.
      //
      // Every non-OK response used to be swallowed by a bare `continue`, so a
      // run of 401s or 500s reported as "timed out" — indistinguishable from
      // CarFax simply being slow, and the first thing it sent us hunting was
      // object storage, which this code has not touched yet. Whatever the last
      // poll actually saw now travels into the error.
      let ready = false;
      let lastSeen = 'no reply';
      let httpFailures = 0;
      for (let i = 0; i < this.maxPolls; i++) {
        await new Promise((r) => setTimeout(r, this.pollIntervalMs));
        const stRes = await this.post('getCarFaxStatus', { vin }, token);
        if (!stRes.ok) {
          httpFailures++;
          lastSeen = `HTTP ${stRes.status}: ${(await stRes.text()).slice(0, 120)}`;
          if (httpFailures === 1 || httpFailures % 10 === 0) {
            this.logger.warn(`CarFax ${vin}: status poll ${httpFailures} failed — ${lastSeen}`);
          }
          continue;
        }
        const { status } = (await stRes.json()) as { status: string };
        lastSeen = status;
        if (status === 'Success') {
          ready = true;
          break;
        }
        if (status === 'Failed') throw new Error('CarFax reported status: Failed');
      }
      if (!ready) {
        const waited = Math.round((this.maxPolls * this.pollIntervalMs) / 1000);
        throw new Error(
          `Timed out waiting for CarFax report (${vin}) after ${waited}s. ` +
            `Last status: ${lastSeen}` +
            (httpFailures
              ? ` — ${httpFailures} of ${this.maxPolls} status polls returned an HTTP error, ` +
                `so this is CarFax refusing us rather than being slow.`
              : ` — CarFax kept replying but never reached Success; raise CARFAX_MAX_POLLS ` +
                `if their reports routinely take longer than ${waited}s.`),
        );
      }

      // Download the PDF.
      const pdfRes = await this.post('getCarFax', { vin }, token);
      if (!pdfRes.ok) throw new Error(`getCarFax download failed: ${await pdfRes.text()}`);
      const buffer = Buffer.from(await pdfRes.arrayBuffer());

      // Ref is driver-prefixed ("s3:<bucket>/<key>" / "local:<path>") so the row
      // stays resolvable even if the storage driver changes later.
      const ref = await this.storage.put(`CarFax_${vin}.pdf`, buffer, 'application/pdf');

      const rec = await this.reports.save(
        this.reports.create({ vin, status: 'Success', filePath: ref }),
      );
      await this.provenance.ingest(vin, 'carfax', rec.id, mapCarfax('Success'));
      await this.settings.recordSpend('carfax', vin, undefined, userEmail);
      await this.runs.finish(run, 'success', `report saved (${buffer.length} bytes)`);
      return { vin, status: 'Success', cached: false, bytes: buffer.length };
    } catch (err: any) {
      const message = err?.message ?? String(err);
      // Record the attempt. Without a row there is no way to tell a VIN CarFax
      // has nothing for from a VIN nobody has looked up — and the AI gate has
      // to be able to tell those apart, or it blocks on data that will never
      // exist. `status` is deliberately not 'Success', so every reader that
      // wants an actual report still ignores this row.
      await this.reports.save(
        this.reports.create({ vin, status: classify(message), message, filePath: null }),
      );
      await this.runs.finish(run, 'error', message);
      throw err;
    }
  }

  /** True once CarFax has been asked about this VIN, whatever the answer. */
  async attempted(vinRaw: string): Promise<CarfaxReport | null> {
    return this.reports.findOne({
      where: { vin: vinRaw.trim().toUpperCase() },
      order: { fetchedAt: 'DESC' },
    });
  }

  /**
   * The report as plain text, extracted on first use and cached on the row.
   * Returns null when there is no report, or when the PDF cannot be read —
   * a bad PDF must degrade the assessment, not fail it.
   */
  async textFor(vinRaw: string): Promise<string | null> {
    const vin = vinRaw.trim().toUpperCase();
    const row = await this.reports.findOne({
      where: { vin, status: 'Success' },
      order: { fetchedAt: 'DESC' },
    });
    if (!row?.filePath) return null;
    if (row.text) return row.text;

    try {
      const buf = await this.readAll(await this.storage.getStream(row.filePath));
      const text = normalise(await extractPdfText(buf));
      if (!text) {
        this.logger.warn(`CarFax ${vin}: PDF produced no text (scanned image?)`);
        return null;
      }
      await this.reports.update({ id: row.id }, { text });
      this.logger.log(`CarFax ${vin}: extracted ${text.length} chars from the PDF`);
      return text;
    } catch (e) {
      this.logger.warn(
        `CarFax ${vin}: text extraction failed — ${e instanceof Error ? e.message : String(e)}`,
      );
      return null;
    }
  }

  private async readAll(stream: Readable): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const c of stream) chunks.push(Buffer.from(c));
    return Buffer.concat(chunks);
  }

  /**
   * Open the stored PDF for streaming, or throw 404.
   *
   * Filters on Success rather than taking the newest row: failed attempts are
   * now persisted too, and a later failure must not hide a report we hold.
   */
  async pdfStream(vinRaw: string): Promise<Readable> {
    const vin = vinRaw.trim().toUpperCase();
    const row = await this.reports.findOne({
      where: { vin, status: 'Success' },
      order: { fetchedAt: 'DESC' },
    });
    if (!row?.filePath) {
      throw new NotFoundException(`No CarFax PDF stored for VIN ${vin}`);
    }
    return this.storage.getStream(row.filePath);
  }
}

/**
 * A short status for a failed attempt. 'NotFound' is the one worth separating:
 * CarFax genuinely holds nothing for plenty of VINs, and that is an answer, not
 * an outage — the assessment can proceed and say so.
 */
function classify(message: string): string {
  if (/status: Failed/i.test(message)) return 'NotFound';
  if (/Timed out/i.test(message)) return 'Timeout';
  if (/not configured|login failed/i.test(message)) return 'NotConfigured';
  if (/spend cap/i.test(message)) return 'CapReached';
  return 'Error';
}

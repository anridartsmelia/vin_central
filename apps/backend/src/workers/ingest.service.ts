import { BadRequestException, forwardRef, Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { MyautoService } from '../myauto/myauto.service';
import { AutohelperbotRecord } from '../entities/autohelperbot-record.entity';
import { ProvenanceService } from '../provenance/provenance.service';
import { mapAutohelperbot } from '../provenance/mappers';
import { ImportService } from '../import/import.service';
import { RunsService } from '../runs/runs.service';

/**
 * Ingests scraped payloads delivered by workers over HTTP.
 * This replaces the old model where the backend read scraper output files
 * from a shared local directory (impossible across containers).
 */
@Injectable()
export class IngestService {
  private readonly logger = new Logger(IngestService.name);

  constructor(
    @Inject(forwardRef(() => MyautoService))
    private readonly myauto: MyautoService,
    private readonly provenance: ProvenanceService,
    private readonly importer: ImportService,
    private readonly runs: RunsService,
    @InjectRepository(AutohelperbotRecord) private ahbRepo: Repository<AutohelperbotRecord>,
  ) {}

  async ingest(source: string, payload: unknown): Promise<Record<string, unknown>> {
    switch (source) {
      case 'myauto':
        return this.ingestMyauto(payload as { items?: unknown[] });
      case 'autohelperbot':
        return this.ingestAutohelperbot(payload as Record<string, unknown>);
      case 'copart':
        return this.ingestCsvRows('copart', payload as { rows?: Record<string, string>[] });
      case 'iaai':
        return this.ingestCsvRows('iaai', payload as { rows?: Record<string, string>[] });
      default:
        throw new BadRequestException(`No ingest route for source '${source}'.`);
    }
  }

  private async ingestMyauto(payload: { items?: unknown[] }) {
    const items = Array.isArray(payload?.items) ? payload.items : [];
    const created = await this.myauto.saveItemsPublic(items);
    this.logger.log(`Ingested myauto payload: ${created} new / ${items.length} items`);
    return { seen: items.length, created };
  }

  private async ingestAutohelperbot(data: Record<string, unknown>) {
    const vin = String(data?.vin ?? '').toUpperCase();
    if (!vin) throw new BadRequestException('autohelperbot payload missing vin');
    // Log a per-VIN collection run so the vehicle drawer's Check history
    // shows worker-scraped AHB data the same way the old in-process path did.
    const run = await this.runs.start('collect_autohelperbot', vin);
    try {
      await this.provenance.ensureVehicle(vin);
      const rec = await this.ahbRepo.save(
        this.ahbRepo.create({
          vin,
          url: (data.url as string) ?? null,
          photoCount: Array.isArray(data.photos) ? (data.photos as unknown[]).length : 0,
          raw: data,
        }),
      );
      await this.provenance.ingest(vin, 'autohelperbot', rec.id, mapAutohelperbot(data));
      await this.runs.finish(run, 'success', `scraped by worker (${rec.photoCount} photos)`);
      return { vin, photoCount: rec.photoCount };
    } catch (err: any) {
      await this.runs.finish(run, 'error', err?.message ?? String(err));
      throw err;
    }
  }

  private async ingestCsvRows(source: 'copart' | 'iaai', payload: { rows?: Record<string, string>[] }) {
    const rows = Array.isArray(payload?.rows) ? payload.rows : [];
    if (!rows.length) return { seen: 0, imported: 0 };
    const imported =
      source === 'copart'
        ? await this.importer.importCopartRows(rows)
        : await this.importer.importIaaiRows(rows);
    return { seen: rows.length, imported };
  }
}

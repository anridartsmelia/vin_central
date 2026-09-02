import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { parse } from 'csv-parse/sync';
import * as fs from 'fs';
import * as path from 'path';
import { CopartLot } from '../entities/copart-lot.entity';
import { IaaiLot } from '../entities/iaai-lot.entity';
import { RunsService } from '../runs/runs.service';
import { ProvenanceService } from '../provenance/provenance.service';
import { mapCopart, mapIaai } from '../provenance/mappers';

function toInt(v: unknown): number | null {
  const n = parseInt(String(v ?? '').replace(/[^\d]/g, ''), 10);
  return Number.isFinite(n) ? n : null;
}

@Injectable()
export class ImportService {
  private readonly logger = new Logger(ImportService.name);
  private readonly dataDir: string;

  constructor(
    private readonly config: ConfigService,
    private readonly runs: RunsService,
    private readonly provenance: ProvenanceService,
    @InjectRepository(CopartLot) private copart: Repository<CopartLot>,
    @InjectRepository(IaaiLot) private iaai: Repository<IaaiLot>,
  ) {
    const radDir = this.config.get<string>('RAD_DIR', '');
    this.dataDir = radDir ? path.join(radDir, 'data') : '';
  }

  private latestFiles(prefix: string): string[] {
    if (!this.dataDir || !fs.existsSync(this.dataDir)) return [];
    return fs
      .readdirSync(this.dataDir)
      .filter((f) => f.startsWith(prefix) && f.endsWith('.csv'))
      .sort()
      .map((f) => path.join(this.dataDir, f));
  }

  private parseCsv(file: string): Record<string, string>[] {
    const content = fs.readFileSync(file, 'utf8');
    return parse(content, { columns: true, skip_empty_lines: true, bom: true });
  }

  /** Upsert Copart rows (from a CSV file or a worker's HTTP payload). */
  async importCopartRows(rowsIn: Record<string, string>[]): Promise<number> {
    let rows = 0;
    for (const row of rowsIn) {
      const vin = (row['VIN'] || '').trim().toUpperCase();
      if (!vin) continue;
      const year = toInt(row['Year']);
      const lotNumber = (row['Lot/Inv #'] || '').trim() || null;
      let lot = await this.copart.findOneBy({
        vin,
        lotNumber: lotNumber ?? IsNull(),
      });
      if (!lot) lot = this.copart.create({ vin, lotNumber });
      lot.year = year;
      lot.make = row['Make'] || null;
      lot.model = row['Model'] || null;
      lot.titleCode = row['Title code'] || null;
      lot.damage = row['Damage description'] || null;
      lot.odometer = row['Odometer'] || null;
      lot.currentBid = row['Current bid'] || null;
      lot.estRetailValue = row['Est. Retail value'] || null;
      lot.saleDate = row['Sale date'] || null;
      lot.saleName = row['Sale name'] || null;
      lot.lotUrl = row['Lot URL'] || null;
      lot.raw = row;
      lot = await this.copart.save(lot);
      await this.provenance.ingest(vin, 'copart', lot.id, mapCopart(row));
      rows++;
    }
    return rows;
  }

  /** Import all copart_inventory_*.csv currently in apps/scrapers/data/ (local-dev path). */
  async importCopart() {
    const run = await this.runs.start('import_copart');
    const files = this.latestFiles('copart_inventory_');
    let rows = 0;
    try {
      for (const file of files) {
        rows += await this.importCopartRows(this.parseCsv(file));
      }
      const details = { files: files.map((f) => path.basename(f)), rows };
      await this.runs.finish(run, 'success', `Imported ${rows} Copart rows`, details);
      return details;
    } catch (err: any) {
      await this.runs.finish(run, 'error', err?.message ?? String(err), { rows });
      throw err;
    }
  }

  /** Upsert IAAI rows (from a CSV file or a worker's HTTP payload). */
  async importIaaiRows(rowsIn: Record<string, string>[]): Promise<number> {
    let rows = 0;
    for (const row of rowsIn) {
      const vin = (row['Vin#'] || '').trim().toUpperCase();
      if (!vin) continue;
      const year = toInt(row['Year']);
      const stockNumber = (row['Stock Number'] || '').trim() || null;
      let lot = await this.iaai.findOneBy({
        vin,
        stockNumber: stockNumber ?? IsNull(),
      });
      if (!lot) lot = this.iaai.create({ vin, stockNumber });
      lot.year = year;
      lot.make = row['Make'] || null;
      lot.model = row['Model'] || null;
      lot.series = row['Series Name'] || null;
      lot.branch = row['Branch Name'] || null;
      lot.titleDocument = row['Title/Sale Document'] || null;
      lot.primaryDamage = row['Primary Damage'] || null;
      lot.secondaryDamage = row['Secondary Damage'] || null;
      lot.odometer = row['Odometer'] || null;
      lot.auctionDate = row['Auction Date'] || null;
      lot.raw = row;
      lot = await this.iaai.save(lot);
      await this.provenance.ingest(vin, 'iaai', lot.id, mapIaai(row));
      rows++;
    }
    return rows;
  }

  /** Import all iaai_search_*.csv currently in apps/scrapers/data/ (local-dev path). */
  async importIaai() {
    const run = await this.runs.start('import_iaai');
    const files = this.latestFiles('iaai_search_');
    let rows = 0;
    try {
      for (const file of files) {
        rows += await this.importIaaiRows(this.parseCsv(file));
      }
      const details = { files: files.map((f) => path.basename(f)), rows };
      await this.runs.finish(run, 'success', `Imported ${rows} IAAI rows`, details);
      return details;
    } catch (err: any) {
      await this.runs.finish(run, 'error', err?.message ?? String(err), { rows });
      throw err;
    }
  }
}

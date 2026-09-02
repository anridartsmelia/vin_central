import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Vehicle } from '../entities/vehicle.entity';
import { VehicleAttribute } from '../entities/vehicle-attribute.entity';
import { AttrIn } from './mappers';
import { CANONICAL_FIELDS, sourceRank } from './attribute-priority';

@Injectable()
export class ProvenanceService {
  constructor(
    @InjectRepository(Vehicle) private vehicles: Repository<Vehicle>,
    @InjectRepository(VehicleAttribute) private attrs: Repository<VehicleAttribute>,
  ) {}

  /** Ensure a vehicles hub row exists for a VIN. */
  async ensureVehicle(vin: string): Promise<Vehicle> {
    let v = await this.vehicles.findOneBy({ vin });
    if (!v) v = await this.vehicles.save(this.vehicles.create({ vin }));
    return v;
  }

  /**
   * Record a source's parameters as provenance, then refresh the canonical
   * headline fields on the vehicle. Attributes are upserted per (vin,name,source)
   * so this holds each source's current value; full history is in the raw tables.
   */
  async ingest(
    vin: string,
    source: string,
    sourceRowId: number | null,
    incoming: AttrIn[],
  ): Promise<void> {
    await this.ensureVehicle(vin);
    for (const a of incoming) {
      const existing = await this.attrs.findOneBy({ vin, name: a.name, source });
      const row = existing ?? this.attrs.create({ vin, name: a.name, source });
      row.value = a.value;
      row.unit = a.unit ?? null;
      row.fieldKind = a.fieldKind;
      row.sourceRowId = sourceRowId;
      await this.attrs.save(row);
    }
    await this.recomputeCanonical(vin);
  }

  /** Choose canonical headline values by source priority and write them. */
  async recomputeCanonical(vin: string): Promise<void> {
    const v = await this.vehicles.findOneBy({ vin });
    if (!v) return;
    const all = await this.attrs.findBy({ vin });
    for (const f of CANONICAL_FIELDS) {
      const candidates = all
        .filter((a) => a.name === f.attr && a.value)
        .sort((a, b) => sourceRank(f.kind, a.source) - sourceRank(f.kind, b.source));
      const best = candidates[0];
      if (!best) continue;
      if (f.column === 'year') {
        const n = parseInt(String(best.value).replace(/[^\d]/g, ''), 10);
        v.year = Number.isFinite(n) ? n : v.year;
      } else {
        (v as any)[f.column] = best.value;
      }
    }
    await this.vehicles.save(v);
  }

  /** Provenance view for a VIN: every parameter with all its source values. */
  async attributesGrouped(vin: string) {
    const rows = await this.attrs.find({ where: { vin }, order: { name: 'ASC' } });
    const byName: Record<string, { value: string | null; unit: string | null; source: string; fieldKind: string; observedAt: Date }[]> = {};
    for (const r of rows) {
      (byName[r.name] ??= []).push({
        value: r.value, unit: r.unit, source: r.source, fieldKind: r.fieldKind, observedAt: r.observedAt,
      });
    }
    // sort each parameter's sources by trust for its kind
    for (const name of Object.keys(byName)) {
      const kind = byName[name][0].fieldKind as any;
      byName[name].sort((a, b) => sourceRank(kind, a.source) - sourceRank(kind, b.source));
    }
    return byName;
  }
}

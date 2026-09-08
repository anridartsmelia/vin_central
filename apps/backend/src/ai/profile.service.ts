import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ApiAuctionsRecord } from '../entities/apiauctions-record.entity';
import { AutohelperbotRecord } from '../entities/autohelperbot-record.entity';
import { CarfaxReport } from '../entities/carfax-report.entity';
import { CarfaxService } from '../carfax/carfax.service';
import { CopartLot } from '../entities/copart-lot.entity';
import { IaaiLot } from '../entities/iaai-lot.entity';
import { Vehicle } from '../entities/vehicle.entity';
import { VehicleAttribute } from '../entities/vehicle-attribute.entity';

export interface VehicleProfile {
  vin: string;
  name: string;
  year: number | null;
  make: string | null;
  model: string | null;
  odometerRaw: string | null;
  odometerMiles: number | null;
  damageRaw: string[];
  titleCodes: string[];
  lots: Record<string, unknown>[];
  saleHistory: Record<string, unknown>[];
  attributes: Record<string, unknown>;
  photoUrls: string[];
  carfaxRef: string | null;
  carfaxText: string | null;
  coverage: string;
  hasAnySource: boolean;
}

/** '70,123 mi' → 70123; kilometres converted to miles. */
function toMiles(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const digits = String(raw).replace(/\D/g, '');
  if (!digits) return null;
  const n = Number(digits);
  return /km/i.test(String(raw)) ? Math.round(n / 1.609) : n;
}

const uniq = (xs: (string | null | undefined)[]) =>
  [...new Set(xs.filter((x): x is string => !!x))];

/**
 * Gathers every source for a VIN into one compact profile. This is the ONLY
 * thing the model sees — normalised structured data, never raw payloads, which
 * keeps the prompt small and every fact in the report traceable.
 */
@Injectable()
export class AiProfileService {
  constructor(
    @InjectRepository(Vehicle) private vehicles: Repository<Vehicle>,
    @InjectRepository(CopartLot) private copart: Repository<CopartLot>,
    @InjectRepository(IaaiLot) private iaai: Repository<IaaiLot>,
    @InjectRepository(ApiAuctionsRecord) private apia: Repository<ApiAuctionsRecord>,
    @InjectRepository(AutohelperbotRecord) private ahb: Repository<AutohelperbotRecord>,
    @InjectRepository(CarfaxReport) private carfax: Repository<CarfaxReport>,
    @InjectRepository(VehicleAttribute) private attrs: Repository<VehicleAttribute>,
    private readonly carfaxFiles: CarfaxService,
  ) {}

  async gather(vinRaw: string): Promise<VehicleProfile> {
    const vin = vinRaw.trim().toUpperCase();
    const damage: string[] = [];
    const titles: string[] = [];
    const lots: Record<string, unknown>[] = [];
    const saleHistory: Record<string, unknown>[] = [];
    const photoUrls: string[] = [];
    const attributes: Record<string, unknown> = {};
    const parts: string[] = [];

    const v = await this.vehicles.findOneBy({ vin });
    let odometerRaw = v?.mileage ?? null;
    if (v?.primaryDamage) damage.push(v.primaryDamage);

    const copartLots = await this.copart.findBy({ vin });
    for (const l of copartLots) {
      lots.push({
        source: 'copart', lotNumber: l.lotNumber, damage: l.damage,
        odometer: l.odometer, titleCode: l.titleCode, currentBid: l.currentBid,
        estRetailValue: l.estRetailValue, saleDate: l.saleDate, saleName: l.saleName,
      });
      if (l.damage) damage.push(l.damage);
      if (l.titleCode) titles.push(l.titleCode);
      odometerRaw = odometerRaw ?? l.odometer;
    }
    parts.push(`copart ${copartLots.length} lot(s)`);

    const iaaiLots = await this.iaai.findBy({ vin });
    for (const l of iaaiLots) {
      lots.push({
        source: 'iaai', stockNumber: l.stockNumber, primaryDamage: l.primaryDamage,
        secondaryDamage: l.secondaryDamage, odometer: l.odometer,
        titleDocument: l.titleDocument, branch: l.branch, auctionDate: l.auctionDate,
      });
      if (l.primaryDamage) damage.push(l.primaryDamage);
      if (l.secondaryDamage) damage.push(l.secondaryDamage);
      if (l.titleDocument) titles.push(l.titleDocument);
      odometerRaw = odometerRaw ?? l.odometer;
    }
    parts.push(`iaai ${iaaiLots.length} lot(s)`);

    const apiaRows = await this.apia.find({ where: { vin }, order: { id: 'DESC' } });
    for (const row of apiaRows) {
      const raw = (row.raw as unknown[]) ?? [];
      for (const rec of raw.slice(0, 5)) {
        if (!rec || typeof rec !== 'object') continue;
        const r = rec as Record<string, unknown>;
        const sale: Record<string, unknown> = {};
        for (const k of ['sale_date', 'price', 'final_bid', 'odometer',
                         'damage_pr', 'damage_sec', 'status', 'site']) {
          if (r[k] != null) sale[k] = r[k];
        }
        if (Object.keys(sale).length) saleHistory.push(sale);
        const photos = ((r.car_photo as Record<string, unknown>)?.photo as string[]) ?? [];
        photoUrls.push(...photos.filter((u) => typeof u === 'string'));
      }
    }
    parts.push(`apiauctions ${saleHistory.length} sale(s), ${photoUrls.length} photo(s)`);

    const ahbRows = await this.ahb.find({ where: { vin }, order: { id: 'DESC' } });
    let ahbPhotos = 0;
    for (const row of ahbRows) {
      const ps = ((row.raw as Record<string, unknown>)?.photos as string[]) ?? [];
      const valid = ps.filter((u) => typeof u === 'string');
      ahbPhotos += valid.length;
      photoUrls.push(...valid);
    }
    parts.push(`autohelperbot ${ahbPhotos} photo(s)`);

    const cf = await this.carfax.findOne({
      where: { vin, status: 'Success' },
      order: { fetchedAt: 'DESC' },
    });
    // Extracted once and cached on the row, so this is a read after the first
    // assessment of a VIN.
    const carfaxText = cf ? await this.carfaxFiles.textFor(vin) : null;
    parts.push(
      cf
        ? carfaxText
          ? `carfax report read (${carfaxText.length.toLocaleString()} chars)`
          : 'carfax report on file, text unreadable'
        : 'carfax ✗',
    );

    const attrRows = await this.attrs.find({ where: { vin }, order: { name: 'ASC', id: 'ASC' } });
    for (const a of attrRows) {
      // First writer per name wins — attribute-priority already ordered them.
      if (!(a.name in attributes)) {
        attributes[a.name] = { value: a.value, unit: a.unit, source: a.source };
      }
    }
    parts.push(`attributes ${attrRows.length} field(s)`);

    const name = [v?.year, v?.make, v?.model].filter(Boolean).join(' ') || 'Unknown vehicle';
    return {
      vin,
      name,
      year: v?.year ?? null,
      make: v?.make ?? null,
      model: v?.model ?? null,
      odometerRaw,
      odometerMiles: toMiles(odometerRaw),
      damageRaw: uniq(damage),
      titleCodes: uniq(titles),
      lots,
      saleHistory,
      attributes,
      photoUrls: [...new Set(photoUrls)],
      carfaxRef: cf?.filePath ?? null,
      carfaxText,
      coverage: parts.join(' · '),
      hasAnySource:
        !!v || copartLots.length > 0 || iaaiLots.length > 0 ||
        apiaRows.length > 0 || ahbRows.length > 0,
    };
  }

  /**
   * Compact view for the prompt. Keys are emitted in sorted order so an
   * unchanged profile produces a byte-identical prefix and the cache can hit.
   */
  forModel(p: VehicleProfile): string {
    const payload = {
      attributes: p.attributes,
      auction_lots: p.lots,
      damage_codes_raw: p.damageRaw,
      make: p.make,
      model: p.model,
      odometer_miles: p.odometerMiles,
      odometer_raw: p.odometerRaw,
      photo_count: p.photoUrls.length,
      sale_history: p.saleHistory,
      title_codes: p.titleCodes,
      vehicle: p.name,
      vin: p.vin,
      year: p.year,
    };
    const sortKeys = (_k: string, v: unknown) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v as object).sort(([a], [b]) => a.localeCompare(b)))
        : v;
    return JSON.stringify(payload, sortKeys, 2);
  }
}

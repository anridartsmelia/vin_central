import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, Repository } from 'typeorm';
import { Vehicle } from '../entities/vehicle.entity';
import { CopartLot } from '../entities/copart-lot.entity';
import { IaaiLot } from '../entities/iaai-lot.entity';
import { ApiAuctionsRecord } from '../entities/apiauctions-record.entity';
import { NhtsaDecode } from '../entities/nhtsa-decode.entity';
import { CarfaxReport } from '../entities/carfax-report.entity';
import { AutohelperbotRecord } from '../entities/autohelperbot-record.entity';
import { ProvenanceService } from '../provenance/provenance.service';

const SOURCE_TABLES: Record<string, string> = {
  copart: 'copart_lots',
  iaai: 'iaai_lots',
  apiauctions: 'apiauctions_records',
  nhtsa: 'nhtsa_decodes',
  carfax: 'carfax_reports',
  autohelperbot: 'autohelperbot_records',
};

@Injectable()
export class VehiclesService {
  constructor(
    @InjectRepository(Vehicle) private vehicles: Repository<Vehicle>,
    @InjectRepository(CopartLot) private copart: Repository<CopartLot>,
    @InjectRepository(IaaiLot) private iaai: Repository<IaaiLot>,
    @InjectRepository(ApiAuctionsRecord) private apiauctions: Repository<ApiAuctionsRecord>,
    @InjectRepository(NhtsaDecode) private nhtsa: Repository<NhtsaDecode>,
    @InjectRepository(CarfaxReport) private carfax: Repository<CarfaxReport>,
    @InjectRepository(AutohelperbotRecord) private ahb: Repository<AutohelperbotRecord>,
    private readonly provenance: ProvenanceService,
  ) {}

  async list(search?: string, page = 1, pageSize = 25, source?: string) {
    const qb = this.vehicles.createQueryBuilder('v');
    if (search) {
      const term = `%${search.trim().toUpperCase()}%`;
      qb.where(
        new Brackets((w) => {
          w.where('UPPER(v.vin) LIKE :term', { term })
            .orWhere('UPPER(v.make) LIKE :term', { term })
            .orWhere('UPPER(v.model) LIKE :term', { term });
        }),
      );
    }
    const table = source ? SOURCE_TABLES[source] : undefined;
    if (table) qb.andWhere(`EXISTS (SELECT 1 FROM ${table} t WHERE t.vin = v.vin)`);

    qb.orderBy('v.last_updated', 'DESC')
      .skip((page - 1) * pageSize)
      .take(pageSize);
    const [rows, total] = await qb.getManyAndCount();

    const items = await Promise.all(
      rows.map(async (v) => {
        const apiRec = await this.apiauctions.findOne({ where: { vin: v.vin }, order: { fetchedAt: 'DESC' } });
        const ahbRec = await this.ahb.findOne({ where: { vin: v.vin }, order: { fetchedAt: 'DESC' } });
        const thumbnail =
          (apiRec?.raw as any)?.[0]?.car_photo?.photo?.[0] ??
          (ahbRec?.raw as any)?.photos?.[0] ??
          null;
        return {
          vin: v.vin,
          year: v.year,
          make: v.make,
          model: v.model,
          mileage: v.mileage,
          primaryDamage: v.primaryDamage,
          marketValue: v.marketValue,
          lastUpdated: v.lastUpdated,
          thumbnail,
          sources: {
            copart: await this.copart.countBy({ vin: v.vin }),
            iaai: await this.iaai.countBy({ vin: v.vin }),
            apiauctions: !!apiRec,
            nhtsa: (await this.nhtsa.countBy({ vin: v.vin })) > 0,
            // Success only: failed attempts are persisted now, and the list
            // flag means "we hold a report", not "we asked".
            carfax: (await this.carfax.countBy({ vin: v.vin, status: 'Success' })) > 0,
            autohelperbot: !!ahbRec,
          },
        };
      }),
    );
    return { items, total, page, pageSize };
  }

  /** Unified profile: canonical vehicle + per-parameter provenance + raw per source. */
  async getByVin(vinRaw: string) {
    const vin = vinRaw.trim().toUpperCase();
    const vehicle = await this.vehicles.findOneBy({ vin });
    if (!vehicle) return null;
    const [attributes, copartLots, iaaiLots, apiAuctions, nhtsa, carfax, autohelperbot] =
      await Promise.all([
        this.provenance.attributesGrouped(vin),
        this.copart.find({ where: { vin }, order: { importedAt: 'DESC' } }),
        this.iaai.find({ where: { vin }, order: { importedAt: 'DESC' } }),
        this.apiauctions.findOne({ where: { vin }, order: { fetchedAt: 'DESC' } }),
        this.nhtsa.findOne({ where: { vin }, order: { fetchedAt: 'DESC' } }),
        // Prefer a real report; fall back to the newest attempt so the drawer
        // can show why there isn't one.
        this.carfax
          .findOne({ where: { vin, status: 'Success' }, order: { fetchedAt: 'DESC' } })
          .then((hit) => hit ?? this.carfax.findOne({ where: { vin }, order: { fetchedAt: 'DESC' } })),
        this.ahb.findOne({ where: { vin }, order: { fetchedAt: 'DESC' } }),
      ]);
    return { vehicle, attributes, copartLots, iaaiLots, apiAuctions, nhtsa, carfax, autohelperbot };
  }
}

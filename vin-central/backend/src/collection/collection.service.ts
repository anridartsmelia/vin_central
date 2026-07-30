import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ApiAuctionsRecord } from '../entities/apiauctions-record.entity';
import { NhtsaDecode } from '../entities/nhtsa-decode.entity';
import { Vehicle } from '../entities/vehicle.entity';
import { ApiAuctionsService } from '../integrations/apiauctions.service';
import { NhtsaService } from '../integrations/nhtsa.service';
import { RunsService } from '../runs/runs.service';
import { VehiclesService } from '../vehicles/vehicles.service';
import { ProvenanceService } from '../provenance/provenance.service';
import { mapApiAuctions, mapNhtsa } from '../provenance/mappers';

type Outcome = 'fetched' | 'cached';

@Injectable()
export class CollectionService {
  private readonly logger = new Logger(CollectionService.name);

  constructor(
    @InjectRepository(ApiAuctionsRecord) private apiRepo: Repository<ApiAuctionsRecord>,
    @InjectRepository(NhtsaDecode) private nhtsaRepo: Repository<NhtsaDecode>,
    @InjectRepository(Vehicle) private vehicles: Repository<Vehicle>,
    private readonly apiAuctions: ApiAuctionsService,
    private readonly nhtsa: NhtsaService,
    private readonly runs: RunsService,
    private readonly vehiclesService: VehiclesService,
    private readonly provenance: ProvenanceService,
  ) {}

  /**
   * Collect API Auctions + NHTSA for a VIN, write provenance, refresh canonical.
   * DEDUP: skips a source if it already has a record for the VIN, unless force.
   */
  async collectVin(vinRaw: string, force = false) {
    const vin = vinRaw.trim().toUpperCase();
    const run = await this.runs.start('collect_vin', vin);
    const outcome: { apiauctions: Outcome; nhtsa: Outcome } = { apiauctions: 'cached', nhtsa: 'cached' };

    try {
      await this.provenance.ensureVehicle(vin);

      // ---- API Auctions ----
      const existingApi = await this.apiRepo.findOneBy({ vin });
      if (existingApi && !force) {
        outcome.apiauctions = 'cached';
      } else {
        const res = await this.apiAuctions.getCarByVin(vin);
        const first = res.result?.[0] ?? null;
        const bid = first?.active_bidding?.[0]?.current_bid ?? null;
        const rec = await this.apiRepo.save(
          this.apiRepo.create({
            vin,
            auctionName: first?.auction_name ?? null,
            lotNumber: first?.lot_number != null ? String(first.lot_number) : null,
            currentBid: typeof bid === 'number' ? bid : null,
            recordCount: res.result?.length ?? 0,
            photoCount: first?.car_photo?.photo?.length ?? 0,
            raw: res.result,
          }),
        );
        await this.provenance.ingest(vin, 'apiauctions', rec.id, mapApiAuctions(res.result));
        outcome.apiauctions = 'fetched';
      }

      // ---- NHTSA ----
      const existingNhtsa = await this.nhtsaRepo.findOneBy({ vin });
      if (existingNhtsa && !force) {
        outcome.nhtsa = 'cached';
      } else {
        const veh = await this.vehicles.findOneBy({ vin });
        const decode = await this.nhtsa.decodeVin(vin, veh?.year ?? undefined);
        const r = decode.result ?? {};
        const rec = await this.nhtsaRepo.save(
          this.nhtsaRepo.create({
            vin,
            errorCode: decode.errorCode,
            bodyClass: (r.BodyClass as string) ?? null,
            displacementL: (r.DisplacementL as string) ?? null,
            driveType: (r.DriveType as string) ?? null,
            fuelType: (r.FuelTypePrimary as string) ?? null,
            plantCountry: (r.PlantCountry as string) ?? null,
            raw: r,
          }),
        );
        await this.provenance.ingest(vin, 'nhtsa', rec.id, mapNhtsa(r));
        outcome.nhtsa = 'fetched';
      }

      await this.runs.finish(run, 'success', undefined, outcome);
      const unified = await this.vehiclesService.getByVin(vin);
      return { vin, outcome, ...unified };
    } catch (err: any) {
      await this.runs.finish(run, 'error', err?.message ?? String(err), outcome);
      throw err;
    }
  }
}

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
import { VIN_STATUS } from '../gathering/status';
import { SettingsService } from '../settings/settings.service';
import { GatheringService, SKIPPED } from '../gathering/gathering.service';
import { JobQueueService } from '../gathering/job-queue.service';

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
    private readonly gathering: GatheringService,
    private readonly queue: JobQueueService,
    private readonly settings: SettingsService,
  ) {}

  /**
   * Submit a VIN for gathering and return immediately.
   *
   *  - Seen before (all sources present): returns the SHARED record instantly,
   *    no queueing, no source calls.
   *  - Already being gathered: returns its live status, no duplicate work.
   *  - Otherwise: queues the work on a worker pool and returns `pending` so the
   *    caller can poll /vehicles/:vin/status (the dashboard does this already).
   */
  async submitVin(vinRaw: string, force = false, userId?: number) {
    const vin = vinRaw.trim().toUpperCase();
    await this.provenance.ensureVehicle(vin);
    await this.gathering.recordLookup(userId, vin);

    const [existingApi, existingNhtsa] = await Promise.all([
      this.apiRepo.findOneBy({ vin }),
      this.nhtsaRepo.findOneBy({ vin }),
    ]);

    // 1. Already gathered → hand back the shared record right now.
    if (existingApi && existingNhtsa && !force) {
      const status = await this.gathering.statusFor(vin);
      const stored = await this.vehiclesService.getByVin(vin);
      return {
        vin,
        accepted: false,
        existing: true,
        status: status.status,
        message: 'Already gathered — served from our database.',
        ...stored,
      };
    }

    // 2. Someone else already kicked this VIN off — don't duplicate the work.
    if (this.queue.isInFlight(vin)) {
      const status = await this.gathering.statusFor(vin);
      return {
        vin,
        accepted: false,
        existing: false,
        status: status.status,
        message: 'Already being gathered.',
      };
    }

    // 3. Queue it and return without waiting.
    const { position } = this.queue.enqueue({
      key: vin,
      pool: 'api',
      run: () => this.collectVin(vin, force, userId).catch(() => undefined),
    });

    return {
      vin,
      accepted: true,
      existing: false,
      status: VIN_STATUS.PENDING,
      queuePosition: position,
      message: 'Queued — gathering in the background.',
    };
  }

  /**
   * Collect a VIN's data.
   *  - KIR-50: every source runs through the orchestrator, so each gets a job
   *    row with retries and a dead-letter path, and the VIN ends up with a
   *    canonical status (ready / partial / error).
   *  - KIR-9: the lookup is recorded against the requesting user.
   *  - DEDUP: a source is skipped when it already has data, unless `force`.
   */
  async collectVin(vinRaw: string, force = false, userId?: number) {
    const vin = vinRaw.trim().toUpperCase();
    const run = await this.runs.start('collect_vin', vin);
    const outcome: { apiauctions: Outcome; nhtsa: Outcome } = {
      apiauctions: 'cached',
      nhtsa: 'cached',
    };

    try {
      await this.provenance.ensureVehicle(vin);
      await this.gathering.recordLookup(userId, vin);

      const existingApi = await this.apiRepo.findOneBy({ vin });
      const existingNhtsa = await this.nhtsaRepo.findOneBy({ vin });

      // FAST PATH: everything is already in our DB and no refresh was asked
      // for — serve stored data, don't touch the sources at all.
      if (existingApi && existingNhtsa && !force) {
        const status = await this.gathering.statusFor(vin);
        await this.runs.finish(run, 'skipped', 'served from database (no fetch)', outcome);
        const stored = await this.vehiclesService.getByVin(vin);
        return {
          vin,
          fromCache: true,
          outcome,
          gathering: { vin, status: status.status, sources: status.sources },
          ...stored,
        };
      }

      const result = await this.gathering.orchestrate(
        vin,
        [
          {
            source: 'apiauctions',
            run: async () => {
              if (existingApi && !force) {
                outcome.apiauctions = 'cached';
                return SKIPPED;
              }
              await this.settings.assertWithinCap('apiauctions');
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
              await this.settings.recordSpend('apiauctions', vin);
              outcome.apiauctions = 'fetched';
            },
          },
          {
            source: 'nhtsa',
            run: async () => {
              if (existingNhtsa && !force) {
                outcome.nhtsa = 'cached';
                return SKIPPED;
              }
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
            },
          },
        ],
        run.id,
      );

      await this.runs.finish(run, 'success', `status: ${result.status}`, {
        ...outcome,
        gathering: result,
      });
      const unified = await this.vehiclesService.getByVin(vin);
      return { vin, outcome, gathering: result, ...unified };
    } catch (err: any) {
      await this.runs.finish(run, 'error', err?.message ?? String(err), outcome);
      throw err;
    }
  }
}

import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ApiAuctionsRecord } from '../entities/apiauctions-record.entity';
import { AutohelperbotRecord } from '../entities/autohelperbot-record.entity';
import { CarfaxReport } from '../entities/carfax-report.entity';
import { NhtsaDecode } from '../entities/nhtsa-decode.entity';
import { ScrapeJob } from '../entities/scrape-job.entity';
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
import { CarfaxService } from '../carfax/carfax.service';
import { AutohelperbotService } from '../autohelperbot/autohelperbot.service';
import { AHB_OFF_MESSAGE, scrapersOn } from '../common/demo-paid-off';

/**
 * Every source a single VIN can be looked up in. A search collects all of them
 * — the four here are also exactly what an AI assessment requires, so a VIN
 * that has been searched is a VIN that can be assessed.
 *
 * Copart, IAAI and myauto are absent on purpose: those arrive by bulk import or
 * a scheduled scrape, not by asking about one VIN.
 */
export const VIN_SOURCES = ['apiauctions', 'nhtsa', 'carfax', 'autohelperbot'] as const;

/**
 * How long to wait for the worker fleet to finish an AutoHelperBot scrape
 * before giving up on it. The scrape needs the office VPN and runs off-cluster,
 * so "no worker online" has to fail visibly rather than hang the collection.
 */
/**
 * CarFax outcomes that are an answer rather than a hiccup. Anything else -
 * Timeout, Error, CapReached - is retried by the next collection.
 */
const CARFAX_SETTLED = new Set(['Success', 'NotFound']);

const AHB_WAIT_MS = 150_000;
const AHB_POLL_MS = 3_000;

type Outcome = 'fetched' | 'cached' | 'failed';

@Injectable()
export class CollectionService {
  constructor(
    @InjectRepository(ApiAuctionsRecord) private apiRepo: Repository<ApiAuctionsRecord>,
    @InjectRepository(NhtsaDecode) private nhtsaRepo: Repository<NhtsaDecode>,
    @InjectRepository(CarfaxReport) private carfaxRepo: Repository<CarfaxReport>,
    @InjectRepository(AutohelperbotRecord) private ahbRepo: Repository<AutohelperbotRecord>,
    @InjectRepository(ScrapeJob) private workerJobs: Repository<ScrapeJob>,
    @InjectRepository(Vehicle) private vehicles: Repository<Vehicle>,
    private readonly apiAuctions: ApiAuctionsService,
    private readonly nhtsa: NhtsaService,
    private readonly carfax: CarfaxService,
    private readonly autohelperbot: AutohelperbotService,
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
  async submitVin(
    vinRaw: string,
    force = false,
    userId?: number,
    userEmail?: string,
    /** Sources to ask again although something is held for them (the expertise app's "check again"); `force` = all. */
    forceSources: readonly string[] = [],
  ) {
    const vin = vinRaw.trim().toUpperCase();
    await this.provenance.ensureVehicle(vin);
    await this.gathering.recordLookup(userId, vin);

    const held = await this.heldSources(vin);

    // 1. Already gathered → hand back the shared record right now. "Gathered"
    //    means every per-VIN source has been asked, not just the two fast ones:
    //    a VIN that stopped after API Auctions and NHTSA is exactly the VIN an
    //    assessment must not be run on.
    if (held.all && !force && !forceSources.length) {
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
      run: () => this.collectVin(vin, force, userId, userEmail, forceSources).catch(() => undefined),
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
  async collectVin(
    vinRaw: string,
    force = false,
    userId?: number,
    userEmail?: string,
    /** Sources to ask again although something is held for them; `force` = all of them. */
    forceSources: readonly string[] = [],
  ) {
    const vin = vinRaw.trim().toUpperCase();
    const again = (source: (typeof VIN_SOURCES)[number]) => force || forceSources.includes(source);
    const run = await this.runs.start('collect_vin', vin);
    const outcome: Record<(typeof VIN_SOURCES)[number], Outcome> = {
      apiauctions: 'cached',
      nhtsa: 'cached',
      carfax: 'cached',
      autohelperbot: 'cached',
    };

    try {
      await this.provenance.ensureVehicle(vin);
      await this.gathering.recordLookup(userId, vin);

      const held = await this.heldSources(vin);
      const existingApi = held.apiauctions;
      const existingNhtsa = held.nhtsa;

      // FAST PATH: everything is already in our DB and no refresh was asked
      // for — serve stored data, don't touch the sources at all.
      if (held.all && !force && !forceSources.length) {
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
              if (existingApi && !again('apiauctions')) {
                outcome.apiauctions = 'cached';
                return SKIPPED;
              }
              await this.settings.assertWithinCap('apiauctions', userEmail);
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
              await this.settings.recordSpend('apiauctions', vin, undefined, userEmail);
              outcome.apiauctions = 'fetched';
            },
          },
          {
            source: 'nhtsa',
            run: async () => {
              if (existingNhtsa && !again('nhtsa')) {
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
          {
            source: 'carfax',
            // One attempt. CarFax bills per report and polls for up to a few
            // minutes; retrying a timeout buys the same report twice.
            retries: 0,
            run: async () => {
              if (held.carfax && !again('carfax')) {
                outcome.carfax = 'cached';
                return SKIPPED;
              }
              // Throws on no-report, timeout or a reached spend cap — and the
              // service records the attempt either way, which is what lets the
              // assessment gate tell "CarFax has nothing" from "never asked".
              await this.carfax.collect(vin, again('carfax'), userEmail);
              outcome.carfax = 'fetched';
            },
          },
          {
            source: 'autohelperbot',
            retries: 0,
            run: async () => {
              if (held.autohelperbot && !again('autohelperbot')) {
                outcome.autohelperbot = 'cached';
                return SKIPPED;
              }
              // An instance without scrapers (the demo, DEMO_PAID_OFF=true) never queues the worker-fleet job: no
              // worker would take it. The step fails at once with the reason, so the VIN ends `partial` and the AI
              // readiness gate counts AutoHelperBot as asked (degraded), instead of a scrape_jobs row left pending.
              if (!scrapersOn()) throw new Error(AHB_OFF_MESSAGE);
              await this.collectAutohelperbot(vin, again('autohelperbot'));
              outcome.autohelperbot = 'fetched';
            },
          },
        ],
        run.id,
      );

      // A source that threw never reached its `outcome.x = 'fetched'` line, so
      // it would otherwise be reported as 'cached' — which reads as "we already
      // had it" for a source that had just failed.
      for (const [source, o] of Object.entries(result.sources ?? {})) {
        if (o.status === 'failed' || o.status === 'dead_letter') {
          outcome[source as (typeof VIN_SOURCES)[number]] = 'failed';
        }
      }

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

  /**
   * Which per-VIN sources we already hold something for.
   *
   * CarFax needs a distinction the other sources do not. A `NotFound` counts as
   * held — they genuinely have no report for plenty of VINs, and re-asking on
   * every search would buy nothing at a dollar a time. A `Timeout` or `Error`
   * does not: no report was delivered and none was necessarily billed, so the
   * next collection should try again rather than treating a flaky third party
   * as a settled answer.
   */
  async heldSources(vin: string) {
    const [apiauctions, nhtsa, carfaxRows, autohelperbot] = await Promise.all([
      this.apiRepo.findOneBy({ vin }),
      this.nhtsaRepo.findOneBy({ vin }),
      this.carfaxRepo.find({ where: { vin } }),
      this.ahbRepo.findOneBy({ vin }),
    ]);
    const carfax = carfaxRows.some((r) => CARFAX_SETTLED.has(r.status));
    return {
      apiauctions: !!apiauctions,
      nhtsa: !!nhtsa,
      carfax,
      autohelperbot: !!autohelperbot,
      all: !!apiauctions && !!nhtsa && carfax && !!autohelperbot,
    };
  }

  /**
   * AutoHelperBot is scraped by the off-cluster worker fleet, so this enqueues
   * and then waits for the job to finish.
   *
   * Waiting is the point: without it the source would be marked succeeded the
   * instant the job was *queued*, and a VIN whose worker never ran would look
   * fully collected. Bounded, because the scrape needs the office VPN and "no
   * worker online" has to surface as a failed source rather than a hang.
   */
  private async collectAutohelperbot(vin: string, force: boolean) {
    const res = await this.autohelperbot.collect(vin, force, 'vin-search');
    if (res.cached) return;
    if (!res.queued || !res.jobId) {
      // enqueue() holds one job per source across all VINs, so this is usually
      // "another VIN is being scraped right now" rather than a real fault.
      throw new Error(res.message ?? 'AutoHelperBot job could not be queued.');
    }

    const deadline = Date.now() + AHB_WAIT_MS;
    for (;;) {
      await new Promise((r) => setTimeout(r, AHB_POLL_MS));
      const job = await this.workerJobs.findOneBy({ id: res.jobId });
      if (job?.status === 'success') return;
      if (job?.status === 'error' || job?.status === 'cancelled') {
        throw new Error(job.message ?? `AutoHelperBot job #${res.jobId} ${job.status}.`);
      }
      if (Date.now() > deadline) {
        throw new Error(
          `AutoHelperBot job #${res.jobId} did not finish within ` +
            `${Math.round(AHB_WAIT_MS / 1000)}s — is a worker online and on the VPN?`,
        );
      }
    }
  }
}

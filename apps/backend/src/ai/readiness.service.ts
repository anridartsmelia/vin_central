import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ApiAuctionsRecord } from '../entities/apiauctions-record.entity';
import { AutohelperbotRecord } from '../entities/autohelperbot-record.entity';
import { CarfaxReport } from '../entities/carfax-report.entity';
import { NhtsaDecode } from '../entities/nhtsa-decode.entity';
import { GatheringJob } from '../entities/gathering-job.entity';
import { ScrapeJob } from '../entities/scrape-job.entity';

/**
 * The four per-VIN sources an assessment is allowed to run on. Ordered the way
 * the UI lists them.
 */
export const REQUIRED_SOURCES = ['apiauctions', 'nhtsa', 'carfax', 'autohelperbot'] as const;
export type RequiredSource = (typeof REQUIRED_SOURCES)[number];

export const SOURCE_LABEL: Record<RequiredSource, string> = {
  apiauctions: 'API Auctions',
  nhtsa: 'NHTSA',
  carfax: 'CarFax',
  autohelperbot: 'AutoHelperBot',
};

export type SourceState =
  /** Asked, and we hold data. */
  | 'collected'
  /** Asked, and the answer was nothing. A real result — the model is told so. */
  | 'attempted'
  /** Never asked. */
  | 'missing';

export interface SourceReadiness {
  source: RequiredSource;
  label: string;
  state: SourceState;
  detail: string;
}

/** A `scrape_jobs` row as a raw `query()` returns it. */
interface RawJob {
  id: number;
  status: string;
  message: string | null;
}

export interface AssessmentReadiness {
  vin: string;
  ready: boolean;
  /** Sources nobody has run. These block the assessment. */
  missing: RequiredSource[];
  /** Sources that ran and yielded nothing. These do not block it. */
  degraded: RequiredSource[];
  sources: SourceReadiness[];
}

/**
 * Whether a VIN has been collected thoroughly enough to be worth assessing.
 *
 * An assessment is bought once per VIN and never re-run, so it has to be spent
 * on the best picture we can assemble — running it against a VIN that was only
 * half looked up permanently records a decision made on partial data, and the
 * model has no way to know what it was not shown.
 *
 * The gate is "was the source *asked*", not "did it return data". CarFax has no
 * report for plenty of VINs and AutoHelperBot fails when no worker is on the
 * VPN; both are answers the report can state honestly, and neither should block
 * a decision forever. Only a source nobody has ever run does.
 */
@Injectable()
export class AiReadinessService {
  constructor(
    @InjectRepository(ApiAuctionsRecord) private apia: Repository<ApiAuctionsRecord>,
    @InjectRepository(NhtsaDecode) private nhtsa: Repository<NhtsaDecode>,
    @InjectRepository(CarfaxReport) private carfax: Repository<CarfaxReport>,
    @InjectRepository(AutohelperbotRecord) private ahb: Repository<AutohelperbotRecord>,
    @InjectRepository(ScrapeJob) private jobs: Repository<ScrapeJob>,
    @InjectRepository(GatheringJob) private gathering: Repository<GatheringJob>,
  ) {}

  async forVin(vinRaw: string): Promise<AssessmentReadiness> {
    const vin = vinRaw.trim().toUpperCase();

    const [api, nhtsa, carfaxRows, ahb, ahbJob, ahbGathering] = await Promise.all([
      this.apia.findOneBy({ vin }),
      this.nhtsa.findOneBy({ vin }),
      this.carfax.find({ where: { vin }, order: { fetchedAt: 'DESC' } }),
      this.ahb.findOneBy({ vin }),
      this.lastAutohelperbotJob(vin),
      this.lastGatheringAttempt(vin, 'autohelperbot'),
    ]);

    const carfaxHit = carfaxRows.find((r) => r.status === 'Success') ?? null;
    const carfaxLast = carfaxRows[0] ?? null;

    const sources: SourceReadiness[] = [
      {
        source: 'apiauctions',
        label: SOURCE_LABEL.apiauctions,
        ...(api
          ? {
              state: (api.recordCount ?? 0) > 0 ? 'collected' : ('attempted' as SourceState),
              detail:
                (api.recordCount ?? 0) > 0
                  ? `${api.recordCount} record(s), ${api.photoCount ?? 0} photo(s)`
                  : 'no auction records for this VIN',
            }
          : { state: 'missing' as SourceState, detail: 'not run' }),
      },
      {
        source: 'nhtsa',
        label: SOURCE_LABEL.nhtsa,
        ...(nhtsa
          ? { state: 'collected' as SourceState, detail: nhtsa.bodyClass ?? 'decoded' }
          : { state: 'missing' as SourceState, detail: 'not run' }),
      },
      {
        source: 'carfax',
        label: SOURCE_LABEL.carfax,
        ...(carfaxHit
          ? { state: 'collected' as SourceState, detail: 'report on file' }
          : carfaxLast
            ? {
                state: 'attempted' as SourceState,
                detail: carfaxLast.message ?? `no report (${carfaxLast.status})`,
              }
            : { state: 'missing' as SourceState, detail: 'not run' }),
      },
      {
        source: 'autohelperbot',
        label: SOURCE_LABEL.autohelperbot,
        // Three ways this counts as asked, and the third one was missing.
        // A collection enqueues a worker job and waits; when no worker is
        // online the WORKER row stays `pending` forever while the GATHERING
        // row dead-letters with the reason. Reading only the worker row meant
        // a VIN that had just been collected reported "not run", the panel told
        // the user to run a full collection, and doing so could never change
        // the answer — a loop with no exit and no hint that the blocker was
        // infrastructure.
        ...(ahb
          ? { state: 'collected' as SourceState, detail: 'record on file' }
          : ahbJob
            ? {
                state: 'attempted' as SourceState,
                detail: ahbJob.message ?? `worker job ${ahbJob.status}`,
              }
            : ahbGathering
              ? {
                  state: 'attempted' as SourceState,
                  detail: ahbGathering.lastError ?? `collection ${ahbGathering.status}`,
                }
              : { state: 'missing' as SourceState, detail: 'not run' }),
      },
    ];

    const missing = sources.filter((s) => s.state === 'missing').map((s) => s.source);
    const degraded = sources.filter((s) => s.state === 'attempted').map((s) => s.source);
    return { vin, ready: missing.length === 0, missing, degraded, sources };
  }

  /** One sentence naming what is still unrun, for an error the caller can act on. */
  blockedMessage(r: AssessmentReadiness): string {
    const names = r.missing.map((m) => SOURCE_LABEL[m]).join(', ');
    return (
      `${r.vin} has not been fully collected — ${names} ` +
      `${r.missing.length === 1 ? 'has' : 'have'} not been run. ` +
      `An assessment is bought once per VIN and never re-run, so it must not be ` +
      `spent on a partial picture. Run a full collection first.`
    );
  }

  /**
   * The newest finished collection attempt for one source on this VIN.
   *
   * `gathering_jobs` is where the orchestrator records what actually happened,
   * including the failures the worker fleet never got to. It is the definitive
   * answer to "was this source asked"; the worker queue only knows whether a
   * worker picked the job up.
   */
  private async lastGatheringAttempt(vin: string, source: string) {
    return this.gathering.findOne({
      where: [
        { vin, source, status: 'dead_letter' },
        { vin, source, status: 'failed' },
      ],
      order: { id: 'DESC' },
    });
  }

  /**
   * The newest finished AutoHelperBot worker job for this VIN.
   *
   * The VIN lives inside the job's jsonb arguments rather than a column, so
   * this is a raw query — and the column is `args`, which is why the row comes
   * back snake_case and is read as such below.
   */
  private async lastAutohelperbotJob(vin: string): Promise<RawJob | null> {
    const rows: RawJob[] = await this.jobs.query(
      `SELECT id, status, message FROM scrape_jobs
        WHERE source = 'autohelperbot'
          AND args->>'vin' = $1
          AND status IN ('success', 'error', 'cancelled')
        ORDER BY id DESC LIMIT 1`,
      [vin],
    );
    return rows[0] ?? null;
  }
}

import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Vehicle } from '../entities/vehicle.entity';
import { VinLookup } from '../entities/vin-lookup.entity';
import { GatheringJob } from '../entities/gathering-job.entity';
import { CollectionRun } from '../entities/collection-run.entity';
import { User } from '../entities/user.entity';
import { ApiAuctionsRecord } from '../entities/apiauctions-record.entity';
import { NhtsaDecode } from '../entities/nhtsa-decode.entity';
import { CarfaxReport } from '../entities/carfax-report.entity';
import { AutohelperbotRecord } from '../entities/autohelperbot-record.entity';
import { CopartLot } from '../entities/copart-lot.entity';
import { IaaiLot } from '../entities/iaai-lot.entity';
import { MyautoListing } from '../entities/myauto-listing.entity';
import { JOB_STATUS } from '../gathering/status';

@Injectable()
export class AdminService {
  constructor(
    @InjectRepository(Vehicle) private vehicles: Repository<Vehicle>,
    @InjectRepository(VinLookup) private lookups: Repository<VinLookup>,
    @InjectRepository(GatheringJob) private jobs: Repository<GatheringJob>,
    @InjectRepository(CollectionRun) private runs: Repository<CollectionRun>,
    @InjectRepository(User) private users: Repository<User>,
    @InjectRepository(ApiAuctionsRecord) private apiauctions: Repository<ApiAuctionsRecord>,
    @InjectRepository(NhtsaDecode) private nhtsa: Repository<NhtsaDecode>,
    @InjectRepository(CarfaxReport) private carfax: Repository<CarfaxReport>,
    @InjectRepository(AutohelperbotRecord) private ahb: Repository<AutohelperbotRecord>,
    @InjectRepository(CopartLot) private copart: Repository<CopartLot>,
    @InjectRepository(IaaiLot) private iaai: Repository<IaaiLot>,
    @InjectRepository(MyautoListing) private myauto: Repository<MyautoListing>,
  ) {}

  /** Everything the admin overview needs, in one call. */
  async overview() {
    const [usage, coverage, health, cost] = await Promise.all([
      this.usage(),
      this.coverage(),
      this.health(),
      this.cost(),
    ]);
    return { usage, coverage, health, cost };
  }

  // ---------------------------------------------------------------- usage
  private async usage() {
    const totalLookups = await this.lookups
      .createQueryBuilder('l')
      .select('COALESCE(SUM(l.lookup_count),0)', 'n')
      .getRawOne<{ n: string }>();

    const uniqueVins = await this.lookups
      .createQueryBuilder('l')
      .select('COUNT(DISTINCT l.vin)', 'n')
      .getRawOne<{ n: string }>();

    const activeUsers = await this.lookups
      .createQueryBuilder('l')
      .select('COUNT(DISTINCT l.user_id)', 'n')
      .getRawOne<{ n: string }>();

    // Lookups per day for the last 14 days (from the run log — one row per action).
    const perDay = await this.runs.query(`
      SELECT to_char(d::date, 'YYYY-MM-DD') AS day,
             COALESCE(c.n, 0)::int AS count
      FROM generate_series(current_date - interval '13 days', current_date, interval '1 day') d
      LEFT JOIN (
        SELECT started_at::date AS day, COUNT(*) AS n
        FROM collection_runs WHERE source = 'collect_vin'
        GROUP BY 1
      ) c ON c.day = d::date
      ORDER BY d`);

    const topUsers = await this.lookups.query(`
      SELECT u.email, u.name, u.role,
             COUNT(DISTINCT l.vin)::int AS vins,
             COALESCE(SUM(l.lookup_count),0)::int AS lookups,
             MAX(l.last_looked_up_at) AS last_active
      FROM vin_lookups l JOIN users u ON u.id = l.user_id
      GROUP BY u.id, u.email, u.name, u.role
      ORDER BY lookups DESC LIMIT 8`);

    const topVins = await this.lookups.query(`
      SELECT l.vin, SUM(l.lookup_count)::int AS lookups,
             COUNT(DISTINCT l.user_id)::int AS users,
             v.year, v.make, v.model
      FROM vin_lookups l LEFT JOIN vehicles v ON v.vin = l.vin
      GROUP BY l.vin, v.year, v.make, v.model
      ORDER BY lookups DESC, users DESC LIMIT 8`);

    return {
      totalLookups: Number(totalLookups?.n ?? 0),
      uniqueVins: Number(uniqueVins?.n ?? 0),
      activeUsers: Number(activeUsers?.n ?? 0),
      totalUsers: await this.users.count(),
      perDay,
      topUsers,
      topVins,
    };
  }

  // -------------------------------------------------------------- coverage
  private async coverage() {
    const totalVehicles = await this.vehicles.count();
    const [copart, iaai, apiauctions, nhtsa, carfax, autohelperbot] = await Promise.all([
      this.copart.createQueryBuilder('c').select('COUNT(DISTINCT c.vin)', 'n').getRawOne<{ n: string }>(),
      this.iaai.createQueryBuilder('i').select('COUNT(DISTINCT i.vin)', 'n').getRawOne<{ n: string }>(),
      this.apiauctions.createQueryBuilder('a').select('COUNT(DISTINCT a.vin)', 'n').getRawOne<{ n: string }>(),
      this.nhtsa.createQueryBuilder('n').select('COUNT(DISTINCT n.vin)', 'n').getRawOne<{ n: string }>(),
      this.carfax.createQueryBuilder('c').select('COUNT(DISTINCT c.vin)', 'n').getRawOne<{ n: string }>(),
      this.ahb.createQueryBuilder('a').select('COUNT(DISTINCT a.vin)', 'n').getRawOne<{ n: string }>(),
    ]);

    const byStatus = await this.vehicles.query(`
      SELECT gathering_status AS status, COUNT(*)::int AS count
      FROM vehicles GROUP BY 1 ORDER BY 2 DESC`);

    return {
      totalVehicles,
      myautoListings: await this.myauto.count(),
      bySource: [
        { source: 'copart', vins: Number(copart?.n ?? 0) },
        { source: 'iaai', vins: Number(iaai?.n ?? 0) },
        { source: 'apiauctions', vins: Number(apiauctions?.n ?? 0) },
        { source: 'nhtsa', vins: Number(nhtsa?.n ?? 0) },
        { source: 'carfax', vins: Number(carfax?.n ?? 0) },
        { source: 'autohelperbot', vins: Number(autohelperbot?.n ?? 0) },
      ],
      byStatus,
    };
  }

  // ---------------------------------------------------------------- health
  private async health() {
    const bySource = await this.jobs.query(`
      SELECT source,
             COUNT(*) FILTER (WHERE status IN ('succeeded','skipped'))::int AS ok,
             COUNT(*) FILTER (WHERE status IN ('failed','dead_letter'))::int AS failed,
             COUNT(*)::int AS total
      FROM gathering_jobs GROUP BY source ORDER BY total DESC`);

    const deadLetters = await this.jobs.find({
      where: { status: JOB_STATUS.DEAD_LETTER },
      order: { updatedAt: 'DESC' },
      take: 10,
    });

    const recentErrors = await this.runs.find({
      where: { status: 'error' },
      order: { startedAt: 'DESC' },
      take: 8,
    });

    const runTotals = await this.runs.query(`
      SELECT status, COUNT(*)::int AS count FROM collection_runs GROUP BY 1`);

    return {
      bySource: bySource.map((r: any) => ({
        source: r.source,
        ok: r.ok,
        failed: r.failed,
        total: r.total,
        successRate: r.total ? Math.round((r.ok / r.total) * 100) : 0,
      })),
      deadLetters,
      recentErrors: recentErrors.map((r) => ({
        id: r.id, source: r.source, vin: r.vin, message: r.message, startedAt: r.startedAt,
      })),
      runTotals,
    };
  }

  // ------------------------------------------------------------------ cost
  private async cost() {
    // Each stored record = one paid call we made.
    const apiCalls = await this.apiauctions.count();
    const carfaxReports = await this.carfax.count();

    // API Auctions tells us the remaining quota on every response.
    const latest = await this.apiauctions.findOne({ where: {}, order: { fetchedAt: 'DESC' } });
    let quotaRemaining: number | null = null;
    const raw: any = latest?.raw;
    if (raw && typeof raw === 'object' && 'api_request_left' in raw) {
      quotaRemaining = Number((raw as any).api_request_left) || null;
    }

    const last30 = await this.runs.query(`
      SELECT to_char(started_at::date,'YYYY-MM-DD') AS day, COUNT(*)::int AS calls
      FROM collection_runs
      WHERE source IN ('collect_vin','collect_carfax') AND status = 'success'
        AND started_at > now() - interval '30 days'
      GROUP BY 1 ORDER BY 1`);

    return {
      apiAuctionsCalls: apiCalls,
      carfaxReports,
      quotaRemaining,
      // Free sources, listed so it's clear what costs nothing.
      freeSources: ['nhtsa', 'myauto', 'copart(csv)', 'iaai(csv)'],
      last30,
    };
  }

  // -------------------------------------------------------- search history
  /** Every user's VIN lookups (admin counterpart to "My lookups"). */
  async allLookups(search = '', limit = 100) {
    const term = `%${search.trim().toUpperCase()}%`;
    const rows = await this.lookups.query(
      `SELECT l.vin, l.lookup_count::int AS "lookupCount",
              l.first_looked_up_at AS "firstLookedUpAt",
              l.last_looked_up_at AS "lastLookedUpAt",
              u.email, u.name, u.role,
              v.year, v.make, v.model, v.gathering_status AS status
       FROM vin_lookups l
       JOIN users u ON u.id = l.user_id
       LEFT JOIN vehicles v ON v.vin = l.vin
       ${search.trim() ? `WHERE UPPER(l.vin) LIKE $2 OR UPPER(u.email) LIKE $2
                            OR UPPER(COALESCE(v.make,'')) LIKE $2
                            OR UPPER(COALESCE(v.model,'')) LIKE $2` : ''}
       ORDER BY l.last_looked_up_at DESC
       LIMIT $1`,
      search.trim() ? [limit, term] : [limit],
    );
    return rows;
  }
}

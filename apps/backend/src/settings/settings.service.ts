import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThan, Repository } from 'typeorm';
import { AppSetting } from '../entities/app-setting.entity';
import { SpendEvent } from '../entities/spend-event.entity';

/** What a paid call costs us, in cents. Rough but explicit. */
export const UNIT_COST_CENTS: Record<string, number> = {
  apiauctions: 1, // $0.01 / request
  carfax: 100,    // ~$1.00 / report (adjust to your contract)
  // Claude usage is metered per call, so these are the *estimates* used to
  // decide whether a call may start. What gets booked afterwards is the real
  // measured cost — callers pass it to recordSpend — because a flat 30c per
  // call made the cap notional: two passes on a photo-heavy lot cost more than
  // that, and a translation costs a fraction of it.
  ai_assessment: 30,
  ai_translation: 15,
};

export interface SpendCap {
  /** Monthly ceiling in whole dollars. 0 = unlimited. */
  monthlyUsd: number;
  enabled: boolean;
}

export interface SourcingCriteria {
  makes: string[];          // empty = any
  yearFrom: number | null;
  yearTo: number | null;
  priceMaxUsd: number | null;
  odometerMaxKm: number | null;
  excludeDamage: string[];  // e.g. ["BURN", "FLOOD"]
  enabled: boolean;
}

const DEFAULTS = {
  spendCap: { monthlyUsd: 100, enabled: true } as SpendCap,
  sourcingCriteria: {
    makes: [], yearFrom: 2015, yearTo: null, priceMaxUsd: 20000,
    odometerMaxKm: 200000, excludeDamage: ['BURN'], enabled: true,
  } as SourcingCriteria,
};

@Injectable()
export class SettingsService {
  private readonly logger = new Logger(SettingsService.name);

  constructor(
    @InjectRepository(AppSetting) private settings: Repository<AppSetting>,
    @InjectRepository(SpendEvent) private spend: Repository<SpendEvent>,
  ) {}

  async get<K extends keyof typeof DEFAULTS>(key: K): Promise<(typeof DEFAULTS)[K]> {
    const row = await this.settings.findOneBy({ key });
    return { ...(DEFAULTS[key] as object), ...((row?.value as object) ?? {}) } as any;
  }

  async set<K extends keyof typeof DEFAULTS>(key: K, value: Partial<(typeof DEFAULTS)[K]>) {
    const current = await this.get(key);
    const merged = { ...(current as object), ...(value as object) };
    await this.settings.save({ key, value: merged });
    return merged;
  }

  /** Generic accessors for settings outside the typed DEFAULTS (e.g. worker schedules). */
  async getRaw(key: string): Promise<unknown | null> {
    const row = await this.settings.findOneBy({ key });
    return row?.value ?? null;
  }

  async setRaw(key: string, value: unknown) {
    await this.settings.save({ key, value });
    return value;
  }

  async all() {
    return {
      spendCap: await this.get('spendCap'),
      sourcingCriteria: await this.get('sourcingCriteria'),
    };
  }

  // ------------------------------------------------------------ spend cap

  private monthStart(): Date {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  }

  /** Spend so far this month, in cents, broken down by source. */
  async spendThisMonth() {
    const rows = await this.spend
      .createQueryBuilder('s')
      .select('s.source', 'source')
      .addSelect('SUM(s.cost_cents)', 'cents')
      .addSelect('COUNT(*)', 'calls')
      .where('s.created_at >= :from', { from: this.monthStart() })
      .groupBy('s.source')
      .getRawMany();
    const bySource = rows.map((r) => ({
      source: r.source, cents: Number(r.cents), calls: Number(r.calls),
    }));
    return {
      totalCents: bySource.reduce((a, b) => a + b.cents, 0),
      bySource,
    };
  }

  /** Full picture for the admin panel. */
  async spendStatus() {
    const cap = await this.get('spendCap');
    const { totalCents, bySource } = await this.spendThisMonth();
    const capCents = cap.monthlyUsd * 100;
    return {
      cap,
      spentUsd: totalCents / 100,
      capUsd: cap.monthlyUsd,
      remainingUsd: cap.enabled && capCents ? Math.max(0, (capCents - totalCents) / 100) : null,
      percentUsed: cap.enabled && capCents ? Math.min(100, Math.round((totalCents / capCents) * 100)) : 0,
      blocked: cap.enabled && capCents > 0 && totalCents >= capCents,
      bySource: bySource.map((b) => ({ ...b, usd: b.cents / 100 })),
    };
  }

  /**
   * Throw if this paid call would exceed the monthly cap.
   * Free sources (NHTSA, myauto, CSV imports) never call this.
   */
  async assertWithinCap(source: string) {
    const cap = await this.get('spendCap');
    if (!cap.enabled || !cap.monthlyUsd) return;
    const { totalCents } = await this.spendThisMonth();
    const capCents = cap.monthlyUsd * 100;
    const next = totalCents + (UNIT_COST_CENTS[source] ?? 0);
    if (next > capCents) {
      throw new ForbiddenException(
        `Monthly spend cap reached ($${cap.monthlyUsd}). ` +
        `Raise it in Admin → Settings to keep using paid sources.`,
      );
    }
  }

  /**
   * Record a paid call after it succeeds.
   *
   * `actualCents` is what the call really cost, where the caller can measure it
   * (every Claude call can). Without it the flat unit estimate is booked, which
   * is all an unmetered source like CarFax can offer.
   */
  async recordSpend(source: string, vin?: string, actualCents?: number) {
    const costCents =
      typeof actualCents === 'number' && Number.isFinite(actualCents) && actualCents >= 0
        ? Math.round(actualCents)
        : (UNIT_COST_CENTS[source] ?? 0);
    if (!costCents) return;
    await this.spend.save(this.spend.create({ source, vin: vin ?? null, costCents }));
  }

  /** Daily spend for the last 30 days (admin chart). */
  dailySpend() {
    return this.spend.query(`
      SELECT to_char(created_at::date,'YYYY-MM-DD') AS day,
             SUM(cost_cents)::int AS cents, COUNT(*)::int AS calls
      FROM spend_events
      WHERE created_at > now() - interval '30 days'
      GROUP BY 1 ORDER BY 1`);
  }
}

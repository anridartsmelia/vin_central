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
  /** Monthly ceiling in whole dollars, across everyone. 0 = unlimited. */
  monthlyUsd: number;
  /**
   * Monthly ceiling per user, in whole dollars. 0 = no individual limit.
   *
   * The global cap alone could not stop one person consuming the entire
   * budget — and a single VIN search now costs about a dollar, so that is
   * roughly ninety searches. This bounds the blast radius of one account
   * without taking the feature away from the people who need it.
   */
  perUserMonthlyUsd: number;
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

/**
 * One interface module's overrides.
 *
 * The catalogue of modules — which exist, what they are called, what they show
 * — lives in the frontend, because that is where the labels and the markup
 * are. Only the departures from those defaults are stored here, so adding a
 * module in code makes it appear for everyone without a migration, and
 * removing one leaves a stale key that is simply ignored.
 */
export interface UiModuleConfig {
  /** Render it at all. */
  show: boolean;
  /**
   * Start open, with no way to fold it.
   *
   * Two states rather than three, deliberately. A block you cannot see all of
   * needs a way to open, and a block that starts open has no reason to fold —
   * so `open` doubles as "is this collapsible", and the default of everything
   * open means no disclosure controls anywhere until someone asks for one.
   */
  open: boolean;
  order: number;
}

export type UiModules = Record<string, UiModuleConfig>;

/** Ceilings on what an admin can store, so one bad write cannot break the app. */
const MODULE_ID = /^[a-z][a-z0-9_]{0,39}$/;
const MAX_MODULES = 200;

/**
 * Accept only what the interface can actually render.
 *
 * This value is written by an admin and then read by every client, so a
 * malformed write would break the report for the whole team rather than for
 * the person who made it. Unknown ids are kept — the frontend owns the
 * catalogue and may be ahead of or behind the backend — but everything about
 * their shape is forced.
 */
export function sanitiseUiModules(input: unknown): UiModules {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const out: UiModules = {};
  for (const [id, raw] of Object.entries(input as Record<string, unknown>)) {
    if (Object.keys(out).length >= MAX_MODULES) break;
    if (!MODULE_ID.test(id)) continue;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const v = raw as Record<string, unknown>;
    const order = Number(v.order);
    out[id] = {
      show: v.show !== false,
      open: v.open !== false,
      order: Number.isFinite(order) ? Math.min(999, Math.max(0, Math.trunc(order))) : 0,
    };
  }
  return out;
}

const DEFAULTS = {
  // 50, against a 100 global cap and observed usage under 10/month across
  // everyone: high enough that nobody meets it in normal work, low enough that
  // one account cannot drain the budget. 0 turns the individual limit off.
  spendCap: { monthlyUsd: 100, perUserMonthlyUsd: 50, enabled: true } as SpendCap,
  sourcingCriteria: {
    makes: [], yearFrom: 2015, yearTo: null, priceMaxUsd: 20000,
    odometerMaxKm: 200000, excludeDamage: ['BURN'], enabled: true,
  } as SourcingCriteria,
  /** Empty means "every module exactly as the code ships it". */
  uiModules: {} as UiModules,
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
      uiModules: await this.getUiModules(),
    };
  }

  // --------------------------------------------------------- interface layout

  async getUiModules(): Promise<UiModules> {
    return sanitiseUiModules(await this.getRaw('uiModules'));
  }

  /**
   * Replace the layout wholesale.
   *
   * Not merged with what is stored: the admin screen sends every module it
   * knows about, and merging would make a module impossible to reset — an
   * entry removed from the map would keep its old override forever instead of
   * falling back to the code default.
   */
  async setUiModules(input: unknown): Promise<UiModules> {
    const clean = sanitiseUiModules(input);
    await this.setRaw('uiModules', clean);
    return clean;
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
    const byUser = await this.spend
      .createQueryBuilder('s')
      .select('s.user_email', 'email')
      .addSelect('SUM(s.cost_cents)', 'cents')
      .where('s.created_at >= :from', { from: this.monthStart() })
      .andWhere('s.user_email IS NOT NULL')
      .groupBy('s.user_email')
      .orderBy('SUM(s.cost_cents)', 'DESC')
      .getRawMany<{ email: string; cents: string }>();

    return {
      cap,
      byUser: byUser.map((u) => ({ email: u.email, usd: Number(u.cents) / 100 })),
      spentUsd: totalCents / 100,
      capUsd: cap.monthlyUsd,
      remainingUsd: cap.enabled && capCents ? Math.max(0, (capCents - totalCents) / 100) : null,
      percentUsed: cap.enabled && capCents ? Math.min(100, Math.round((totalCents / capCents) * 100)) : 0,
      blocked: cap.enabled && capCents > 0 && totalCents >= capCents,
      bySource: bySource.map((b) => ({ ...b, usd: b.cents / 100 })),
    };
  }

  /** One user's spend so far this month, in cents. */
  async spentByUserThisMonth(userEmail: string): Promise<number> {
    const row = await this.spend
      .createQueryBuilder('s')
      .select('COALESCE(SUM(s.cost_cents), 0)', 'cents')
      .where('s.created_at >= :from', { from: this.monthStart() })
      .andWhere('s.user_email = :email', { email: userEmail })
      .getRawOne<{ cents: string }>();
    return Number(row?.cents ?? 0);
  }

  /**
   * Throw if this paid call would exceed a cap — the shared monthly one, or
   * this user's own allowance.
   *
   * Free sources (NHTSA, myauto, CSV imports) never call this. `userEmail` is
   * optional because scheduled work has no user; unattributed calls are still
   * counted against the global cap.
   */
  async assertWithinCap(source: string, userEmail?: string | null) {
    const cap = await this.get('spendCap');
    if (!cap.enabled) return;
    const unit = UNIT_COST_CENTS[source] ?? 0;

    if (cap.monthlyUsd) {
      const { totalCents } = await this.spendThisMonth();
      if (totalCents + unit > cap.monthlyUsd * 100) {
        throw new ForbiddenException(
          `Monthly spend cap reached ($${cap.monthlyUsd}). ` +
            `Raise it in Admin → Settings to keep using paid sources.`,
        );
      }
    }

    if (userEmail && cap.perUserMonthlyUsd) {
      const mine = await this.spentByUserThisMonth(userEmail);
      if (mine + unit > cap.perUserMonthlyUsd * 100) {
        throw new ForbiddenException(
          `You have used your $${cap.perUserMonthlyUsd} monthly allowance ` +
            `($${(mine / 100).toFixed(2)} so far). An admin can raise it in ` +
            `Admin → Settings.`,
        );
      }
    }
  }

  /**
   * Record a paid call after it succeeds.
   *
   * `actualCents` is what the call really cost, where the caller can measure it
   * (every Claude call can). Without it the flat unit estimate is booked, which
   * is all an unmetered source like CarFax can offer.
   */
  async recordSpend(
    source: string,
    vin?: string,
    actualCents?: number,
    userEmail?: string | null,
  ) {
    const costCents =
      typeof actualCents === 'number' && Number.isFinite(actualCents) && actualCents >= 0
        ? Math.round(actualCents)
        : (UNIT_COST_CENTS[source] ?? 0);
    if (!costCents) return;
    await this.spend.save(
      this.spend.create({ source, vin: vin ?? null, costCents, userEmail: userEmail ?? null }),
    );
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

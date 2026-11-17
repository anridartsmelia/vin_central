import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { safeSchema } from '../dealers/dealers.query';
import { isAdminUp } from './report-catalog';

/** D7: drop every manager_login key (also inside jsonb documents) for a role below admin. Same rule as dealers.controller.ts. */
export function stripManagers<T>(v: T): T {
  if (Array.isArray(v)) return v.map(stripManagers) as unknown as T;
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (k !== 'manager_login') out[k] = stripManagers(x);
    return out as T;
  }
  return v;
}

export const maskForRole = <T>(v: T, role: string): T => (isAdminUp(role) ? v : stripManagers(v));

/**
 * The two dealer reads the report needs that no route offers (vin-report.md section 2.4): DealersService.buyersForUnit and
 * lotsForVin of the design, kept in the reports module so dealers.service.ts is not edited by this work package. Same rules as
 * that service: raw parameterised SQL on the pipeline-owned tables in DEALERS_SCHEMA, rows serialised by Postgres (to_jsonb), an
 * honest {available:false, reason} when a table does not exist yet. Masking (D7) is applied by the caller at the creator's role.
 */
@Injectable()
export class ReportDealers {
  private readonly schema: string;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    config: ConfigService,
  ) {
    this.schema = safeSchema(config.get<string>('DEALERS_SCHEMA', 'public'));
  }

  private t(name: string): string {
    return `"${this.schema}"."${name}"`;
  }

  private async have(tables: string[]): Promise<Set<string>> {
    const rows: { name: string }[] = await this.db.query(
      `SELECT name FROM unnest($1::text[]) AS name WHERE to_regclass(format('%I.%I', $2::text, name)) IS NOT NULL`,
      [tables, this.schema],
    );
    return new Set(rows.map((r) => r.name));
  }

  /** Top dealers recommended this unit, best first, with their profile figures (score, rating band, buys, last buy, city). */
  async buyersForUnit(unit: string, limit = 10): Promise<Record<string, unknown>> {
    const have = await this.have(['dealer_recommendations', 'dealer_profiles']);
    if (!have.has('dealer_recommendations')) {
      return { available: false, reason: 'Not computed yet: dealer_recommendations does not exist.', unit, items: [] };
    }
    const joinProfiles = have.has('dealer_profiles');
    const lim = Math.max(1, Math.min(50, Math.floor(limit)));
    const rows: { r: Record<string, unknown> }[] = await this.db.query(
      `SELECT jsonb_build_object(
                'dealer_id', r.dealer_id, 'rank', r.rank, 'kind', r.kind, 'rec_score', r.score,
                'reason_en', r.reason_en, 'reason_ka', r.reason_ka, 'method', r.method, 'computed_at', r.computed_at
                ${joinProfiles ? `, 'name', p.name, 'city', p.city, 'status', p.status, 'segment', p.segment,
                'score', p.score, 'score_label', p.score_label, 'buys_90d', p.buys_90d, 'buys_365d', p.buys_365d,
                'last_buy', p.last_buy, 'manager_login', p.manager_login` : ''}) AS r
         FROM ${this.t('dealer_recommendations')} r
         ${joinProfiles ? `LEFT JOIN ${this.t('dealer_profiles')} p ON p.dealer_id = r.dealer_id` : ''}
        WHERE r.unit = $1
        ORDER BY r.score DESC NULLS LAST, r.rank ASC NULLS LAST ${joinProfiles ? ', p.score DESC NULLS LAST' : ''}, r.dealer_id
        LIMIT ${lim * 3}`,
      [unit],
    );
    // One line per dealer (a dealer can be recommended the same unit under two kinds): the best-ranked line wins.
    const seen = new Set<string>();
    const items: Record<string, unknown>[] = [];
    for (const { r } of rows) {
      const id = String(r.dealer_id);
      if (seen.has(id)) continue;
      seen.add(id);
      items.push(r);
      if (items.length >= lim) break;
    }
    const computed = items.map((i) => i.computed_at).filter((x): x is string => typeof x === 'string').sort().pop() ?? null;
    return { available: true, unit, computed_at: computed, items };
  }

  /** Recommended lots of this very car (D13: past-auction lots dropped, never validated). */
  async lotsForVin(vin: string): Promise<Record<string, unknown>> {
    const have = await this.have(['dealer_lot_recommendations', 'dealer_profiles']);
    if (!have.has('dealer_lot_recommendations')) {
      return { available: false, reason: 'Not computed yet: dealer_lot_recommendations does not exist.', items: [], hidden_past: 0 };
    }
    const joinProfiles = have.has('dealer_profiles');
    const rows: { r: Record<string, unknown>; past: boolean }[] = await this.db.query(
      `SELECT jsonb_build_object(
                'dealer_id', l.dealer_id, 'rank', l.rank, 'source', l.source, 'lot_ref', l.lot_ref, 'unit', l.unit,
                'sale_date', l.sale_date, 'current_bid', l.current_bid, 'expected_price', l.expected_price, 'max_bid', l.max_bid,
                'expected_profit', l.expected_profit, 'p_profit', l.p_profit, 'fit', l.fit, 'crowd_count', l.crowd_count,
                'reason_en', l.reason_en, 'reason_ka', l.reason_ka, 'computed_at', l.computed_at
                ${joinProfiles ? `, 'name', p.name, 'city', p.city, 'score', p.score, 'manager_login', p.manager_login` : ''}) AS r,
              (l.sale_date IS NOT NULL AND l.sale_date < now()) AS past
         FROM ${this.t('dealer_lot_recommendations')} l
         ${joinProfiles ? `LEFT JOIN ${this.t('dealer_profiles')} p ON p.dealer_id = l.dealer_id` : ''}
        WHERE upper(l.vin) = $1
        ORDER BY l.rank ASC NULLS LAST, l.dealer_id
        LIMIT 200`,
      [vin.toUpperCase()],
    );
    const items = rows.filter((x) => !x.past).map((x) => x.r).slice(0, 50);
    const computed = rows.map((x) => x.r.computed_at).filter((x): x is string => typeof x === 'string').sort().pop() ?? null;
    return {
      available: true,
      computed_at: computed,
      items,
      hidden_past: rows.filter((x) => x.past).length,
      deal_validation: { status: 'not_validated', rests_on: ['auction', 'resale'], unvalidated: ['auction'] },
    };
  }
}

/** Georgian national romanisation (2002), letter by letter: 'თბილისი' -> 'Tbilisi', 'გორი' -> 'Gori'. */
const KA_LATIN: Record<string, string> = {
  ა: 'a', ბ: 'b', გ: 'g', დ: 'd', ე: 'e', ვ: 'v', ზ: 'z', თ: 't', ი: 'i', კ: 'k', ლ: 'l', მ: 'm', ნ: 'n', ო: 'o', პ: 'p', ჟ: 'zh',
  რ: 'r', ს: 's', ტ: 't', უ: 'u', ფ: 'p', ქ: 'k', ღ: 'gh', ყ: 'q', შ: 'sh', ჩ: 'ch', ც: 'ts', ძ: 'dz', წ: 'ts', ჭ: 'ch', ხ: 'kh',
  ჯ: 'j', ჰ: 'h',
};
/** Customary English spellings where the letter-by-letter form differs. */
const KA_CITY_EN: Record<string, string> = { ზესტაფონი: 'Zestaponi', ფოთი: 'Poti' };

export function cityEn(city: unknown): string | null {
  if (typeof city !== 'string' || !city.trim()) return null;
  const c = city.trim();
  if (!/[\u10D0-\u10FF]/.test(c)) return c;
  if (KA_CITY_EN[c]) return KA_CITY_EN[c];
  const out = [...c].map((ch) => KA_LATIN[ch] ?? ch).join('');
  return out.replace(/(^|[\s-])([a-z])/g, (_m, a: string, b: string) => a + b.toUpperCase());
}

/**
 * The dealer "Why" is sent in BOTH languages on every row (reason_en and reason_ka, null when the recommender wrote none) and the web
 * app shows the reader's language (ReportDocument: reason_ka in Georgian mode, else a line composed from the row's numbers with the
 * English sentence marked as English). A report is stored once and read in either language, so the server never picks one.
 */
export function withReasonPair(d: Record<string, unknown>): Record<string, unknown> {
  const s = (x: unknown) => (typeof x === 'string' && x.trim() ? x : null);
  return { ...d, reason_en: s(d.reason_en), reason_ka: s(d.reason_ka) };
}

/** Adds `city_en` next to every Georgian `city` in a dealer result (the EN print view masks dealers as 'Dealer #1 (Tbilisi)'); both "Why" languages on every row. */
export function withCityEn<T>(v: T): T {
  const r = v as any;
  if (!r || !Array.isArray(r.items)) return v;
  return {
    ...r,
    items: r.items.map((d: any) => {
      if (!d || typeof d !== 'object') return d;
      const x = 'reason_en' in d || 'reason_ka' in d ? withReasonPair(d) : d;
      return 'city' in x ? { ...x, city_en: cityEn(x.city) } : x;
    }),
  } as T;
}

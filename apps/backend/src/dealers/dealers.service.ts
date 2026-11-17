import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  DealerListFilters,
  DealerTable,
  InvalidQueryError,
  QueryValue,
  buildDealerFilters,
  isSchemaError,
  parsePaging,
  parseSort,
  safeSchema,
} from './dealers.query';

/** Returned instead of data when the pipeline has not produced the tables yet. */
export interface Unavailable {
  available: false;
  reason: string;
}

export interface DealerListQuery extends DealerListFilters {
  sort?: QueryValue;
  page?: QueryValue;
  size?: QueryValue;
}

/**
 * Read side of the dealer intelligence tables.
 *
 * The tables are written by the Python pipeline (demandlab.dealers.export,
 * run as `python -m demandlab.dealers.nightly`), which owns their schema and
 * creates them with CREATE TABLE IF NOT EXISTS. They are deliberately NOT
 * TypeORM entities: synchronize must never alter them, and this module must
 * keep working, with an honest "not computed yet", before they exist at all.
 *
 * Every read is raw, parameterised SQL through the DataSource. Rows are
 * serialised by Postgres (to_jsonb) so numeric columns arrive as numbers and
 * date columns as 'YYYY-MM-DD' rather than as timezone-shifted JS Dates, and
 * columns the pipeline adds later flow through without a code change.
 */
@Injectable()
export class DealersService {
  private readonly logger = new Logger(DealersService.name);
  /** Schema holding the dealer tables. "public" unless DEALERS_SCHEMA says otherwise. */
  readonly schema: string;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    config: ConfigService,
  ) {
    const raw = config.get<string>('DEALERS_SCHEMA', 'public');
    this.schema = safeSchema(raw);
    if (raw && raw !== this.schema) {
      this.logger.warn(`DEALERS_SCHEMA "${raw}" is not a plain identifier; using "public".`);
    }
  }

  /** Fully qualified, quoted table name. Only names from DEALER_TABLES reach here. */
  private t(name: DealerTable): string {
    return `"${this.schema}"."${name}"`;
  }

  /** Which of these tables exist (one round trip). */
  private async existing(tables: DealerTable[]): Promise<Set<string>> {
    const rows: { name: string }[] = await this.db.query(
      `SELECT name FROM unnest($1::text[]) AS name
        WHERE to_regclass(format('%I.%I', $2::text, name)) IS NOT NULL`,
      [tables, this.schema],
    );
    return new Set(rows.map((r) => r.name));
  }

  private unavailable(missing: string[]): Unavailable {
    return {
      available: false,
      reason:
        `Not computed yet: ${missing.join(', ')} ${missing.length > 1 ? 'do' : 'does'} not exist. ` +
        `The dealer pipeline (python -m demandlab.dealers.nightly) creates and fills ${
          missing.length > 1 ? 'them' : 'it'
        }.`,
    };
  }

  /**
   * Run `fn` only if every required table exists; otherwise answer
   * {available:false, reason, ...empty}. A table that exists but lacks a
   * contract column answers the same way instead of a 500.
   */
  private async guarded<T extends object, E extends object>(
    required: DealerTable[],
    empty: E,
    fn: (have: Set<string>) => Promise<T>,
    optional: DealerTable[] = [],
  ): Promise<(T & { available: true }) | (Unavailable & E)> {
    const have = await this.existing([...required, ...optional]);
    const missing = required.filter((x) => !have.has(x));
    if (missing.length) return { ...this.unavailable(missing), ...empty };
    try {
      const out = await fn(have);
      return { available: true as const, ...out };
    } catch (e) {
      if (e instanceof InvalidQueryError) throw new BadRequestException(e.message);
      if (isSchemaError(e)) {
        this.logger.warn(`dealer tables not in the expected shape: ${(e as Error).message}`);
        return {
          available: false as const,
          reason: `The dealer tables do not match the expected contract yet: ${(e as Error).message}.`,
          ...empty,
        };
      }
      throw e;
    }
  }

  private async rows<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const r: { r: T }[] = await this.db.query(sql, params);
    return r.map((x) => x.r);
  }

  // ------------------------------------------------------------------ list

  /** GET /api/dealers */
  async list(q: DealerListQuery) {
    // Validate before touching the database so a bad sort is a 400 even with no tables.
    let order: ReturnType<typeof parseSort>;
    let filters: ReturnType<typeof buildDealerFilters>;
    try {
      order = parseSort(q.sort);
      filters = buildDealerFilters(q);
    } catch (e) {
      if (e instanceof InvalidQueryError) throw new BadRequestException(e.message);
      throw e;
    }
    const { page, size, offset } = parsePaging(q.page, q.size);
    return this.guarded(['dealer_profiles'], { items: [], total: 0, page, size }, async () => {
      const { where, params } = filters;
      const n = params.length;
      const [count] = await this.db.query(
        `SELECT count(*)::int AS n FROM ${this.t('dealer_profiles')} p ${where}`,
        params,
      );
      const items = await this.rows(
        `SELECT jsonb_build_object(
                  'dealer_id', p.dealer_id, 'name', p.name, 'city', p.city,
                  'status', p.status, 'segment', p.segment, 'score', p.score,
                  'score_label', p.score_label, 'last_buy', p.last_buy,
                  'buys_90d', p.buys_90d, 'buys_365d', p.buys_365d) AS r
           FROM ${this.t('dealer_profiles')} p
           ${where}
          ORDER BY ${order.sql}
          LIMIT $${n + 1} OFFSET $${n + 2}`,
        [...params, size, offset],
      );
      return { items, total: count?.n ?? 0, page, size, sort: order.keys.join(',') };
    });
  }

  // ------------------------------------------------------------------ meta

  /** GET /api/dealers/meta */
  async meta() {
    const empty = {
      computed_at: null,
      n_dealers: 0,
      status_counts: {},
      segments: [],
      cities: [],
      managers: [],
      eval_summary: null,
      lots_as_of: null,
    };
    return this.guarded(
      ['dealer_profiles'],
      empty,
      async (have) => {
        const P = this.t('dealer_profiles');
        const [head] = await this.db.query(
          `SELECT max(computed_at) AS computed_at, count(*)::int AS n FROM ${P}`,
        );
        const statusRows: { status: string | null; n: number }[] = await this.db.query(
          `SELECT status, count(*)::int AS n FROM ${P} GROUP BY status ORDER BY n DESC`,
        );
        const status_counts: Record<string, number> = {};
        for (const r of statusRows) status_counts[r.status ?? 'unknown'] = r.n;

        const segments = have.has('dealer_segments')
          ? await this.rows(
              `SELECT jsonb_build_object('segment', s.segment, 'name_en', s.name_en,
                        'name_ka', s.name_ka, 'n_dealers', s.n_dealers) AS r
                 FROM ${this.t('dealer_segments')} s
                ORDER BY s.n_dealers DESC NULLS LAST, s.segment`,
            )
          : await this.rows(
              `SELECT jsonb_build_object('segment', segment, 'name_en', NULL, 'name_ka', NULL,
                        'n_dealers', count(*)::int) AS r
                 FROM ${P} WHERE segment IS NOT NULL
                GROUP BY segment ORDER BY count(*) DESC, segment`,
            );
        const cities = await this.rows(
          `SELECT jsonb_build_object('city', city, 'n', count(*)::int) AS r
             FROM ${P} WHERE coalesce(city, '') <> ''
            GROUP BY city ORDER BY count(*) DESC, city`,
        );
        const managers = await this.rows(
          `SELECT jsonb_build_object('manager', manager_login, 'n', count(*)::int) AS r
             FROM ${P} WHERE coalesce(manager_login, '') <> ''
            GROUP BY manager_login ORDER BY count(*) DESC, manager_login`,
        );
        const eval_summary = have.has('recsys_eval') ? await this.evalLatest() : null;

        let lots_as_of: unknown = null;
        if (have.has('dealer_lot_recommendations')) {
          const [l] = await this.rows(
            `SELECT jsonb_build_object(
                      'computed_at', max(computed_at),
                      'n_lots', count(DISTINCT (source, lot_ref))::int,
                      'n_dealers', count(DISTINCT dealer_id)::int,
                      'first_sale', min(sale_date), 'last_sale', max(sale_date)) AS r
               FROM ${this.t('dealer_lot_recommendations')}`,
          );
          lots_as_of = l ?? null;
        }
        return {
          computed_at: head?.computed_at ?? null,
          n_dealers: head?.n ?? 0,
          status_counts,
          segments,
          cities,
          managers,
          eval_summary,
          lots_as_of,
        };
      },
      ['dealer_segments', 'recsys_eval', 'dealer_lot_recommendations'],
    );
  }

  /** Latest replay-test run, one entry per method. */
  private async evalLatest() {
    const methods = await this.rows(
      `WITH latest AS (
         SELECT run_id FROM ${this.t('recsys_eval')}
          ORDER BY computed_at DESC NULLS LAST LIMIT 1)
       SELECT jsonb_build_object('method', e.method, 'metrics', e.metrics,
                                 'computed_at', e.computed_at) AS r
         FROM ${this.t('recsys_eval')} e JOIN latest USING (run_id)
        ORDER BY e.method`,
    );
    if (!methods.length) return null;
    const [run] = await this.db.query(
      `SELECT run_id, max(computed_at) AS computed_at FROM ${this.t('recsys_eval')}
        GROUP BY run_id ORDER BY max(computed_at) DESC NULLS LAST LIMIT 1`,
    );
    return { run_id: run?.run_id ?? null, computed_at: run?.computed_at ?? null, methods };
  }

  // ------------------------------------------------------------------ segments / eval

  /** GET /api/dealers/segments */
  async segments() {
    return this.guarded(
      ['dealer_segments'],
      { items: [] },
      async (have) => {
        // Live counts from the profiles too, in case the two tables were written at different times.
        const live = have.has('dealer_profiles')
          ? `(SELECT jsonb_build_object('n_profiles', count(*)::int,
                       'by_status', coalesce(jsonb_object_agg(st.status, st.n)
                                       FILTER (WHERE st.status IS NOT NULL), '{}'::jsonb))
                FROM (SELECT status, count(*)::int AS n FROM ${this.t('dealer_profiles')} p
                       WHERE p.segment = s.segment GROUP BY status) st)`
          : `NULL::jsonb`;
        const items = await this.rows(
          `SELECT to_jsonb(s) || jsonb_build_object('live', ${live}) AS r
             FROM ${this.t('dealer_segments')} s
            ORDER BY s.n_dealers DESC NULLS LAST, s.segment`,
        );
        return { items };
      },
      ['dealer_profiles'],
    );
  }

  /** GET /api/dealers/eval — every replay-test row, newest first, plus the latest run grouped. */
  async evaluation() {
    return this.guarded(['recsys_eval'], { latest: null, items: [] }, async () => {
      const latest = await this.evalLatest();
      const items = await this.rows(
        `SELECT to_jsonb(e) AS r FROM ${this.t('recsys_eval')} e
          ORDER BY e.computed_at DESC NULLS LAST, e.run_id, e.method LIMIT 500`,
      );
      return { latest, items };
    });
  }

  // ------------------------------------------------------------------ one dealer

  /** The profile row, or a 404 when the dealer is not in the table. Exact id first, then case-insensitive. */
  private async profileRow(id: string): Promise<Record<string, unknown>> {
    const key = (id ?? '').trim();
    const [row] = await this.rows(
      `SELECT to_jsonb(p) AS r FROM ${this.t('dealer_profiles')} p
        WHERE p.dealer_id = $1 OR upper(p.dealer_id) = upper($1)
        ORDER BY (p.dealer_id = $1) DESC LIMIT 1`,
      [key],
    );
    if (!row) throw new NotFoundException(`No dealer profile for "${key}".`);
    return row;
  }

  /** The canonical dealer_id, 404 if the profiles table exists and does not know it. */
  private async resolveId(id: string, have: Set<string>): Promise<string> {
    if (!have.has('dealer_profiles')) return (id ?? '').trim();
    const row = await this.profileRow(id);
    return String(row.dealer_id);
  }

  /** GET /api/dealers/:id */
  async profile(id: string) {
    return this.guarded(['dealer_profiles'], {}, async () => this.profileRow(id));
  }

  /** GET /api/dealers/:id/recommendations — 'what to source', best first. */
  async recommendations(id: string) {
    return this.guarded(
      ['dealer_recommendations'],
      { dealer_id: id, computed_at: null, items: [] },
      async (have) => {
        const dealerId = await this.resolveId(id, have);
        const items = await this.rows(
          `SELECT to_jsonb(r) AS r FROM ${this.t('dealer_recommendations')} r
            WHERE r.dealer_id = $1 ORDER BY r.rank`,
          [dealerId],
        );
        return { dealer_id: dealerId, computed_at: maxOf(items, 'computed_at'), items };
      },
      ['dealer_profiles'],
    );
  }

  /** GET /api/dealers/:id/lots — fresh Copart/IAAI lots for this week, best first. */
  async lots(id: string) {
    return this.guarded(
      ['dealer_lot_recommendations'],
      { dealer_id: id, lots_as_of: null, items: [] },
      async (have) => {
        const dealerId = await this.resolveId(id, have);
        const items = await this.rows(
          `SELECT to_jsonb(l) AS r FROM ${this.t('dealer_lot_recommendations')} l
            WHERE l.dealer_id = $1 ORDER BY l.rank`,
          [dealerId],
        );
        const [asOf] = await this.db.query(
          `SELECT max(computed_at) AS computed_at FROM ${this.t('dealer_lot_recommendations')}`,
        );
        return { dealer_id: dealerId, lots_as_of: asOf?.computed_at ?? null, items };
      },
      ['dealer_profiles'],
    );
  }

  /** GET /api/dealers/:id/brief — this week's templated brief (en + ka), or brief:null. */
  async brief(id: string) {
    return this.guarded(
      ['dealer_briefs'],
      { dealer_id: id, brief: null },
      async (have) => {
        const dealerId = await this.resolveId(id, have);
        const [brief] = await this.rows(
          `SELECT to_jsonb(b) AS r FROM ${this.t('dealer_briefs')} b
            WHERE b.dealer_id = $1 ORDER BY b.week DESC NULLS LAST LIMIT 1`,
          [dealerId],
        );
        return { dealer_id: dealerId, brief: brief ?? null };
      },
      ['dealer_profiles'],
    );
  }

  // ------------------------------------------------------------------ unit page

  /**
   * GET /api/dealers/units/:unit — the unit's rating and outcomes, how many
   * dealers buy it (counts only, never names), and related units.
   */
  async unit(unitKey: string) {
    const unit = (unitKey ?? '').trim();
    const empty = { unit, rating: null, rank: null, who_buys: null, outcomes: null, related: null };
    return this.guarded(
      ['unit_ratings'],
      empty,
      async (have) => {
        const U = this.t('unit_ratings');
        const [rating] = await this.rows<Record<string, unknown>>(
          `SELECT to_jsonb(u) AS r FROM ${U} u WHERE u.unit = $1`,
          [unit],
        );
        const [rank] = rating
          ? await this.db.query(
              `SELECT (SELECT count(*)::int FROM ${U} WHERE rating > u.rating) + 1 AS position,
                      (SELECT count(*)::int FROM ${U} WHERE rating IS NOT NULL) AS of
                 FROM ${U} u WHERE u.unit = $1 AND u.rating IS NOT NULL`,
              [unit],
            )
          : [];

        const containsUnit = JSON.stringify([{ unit }]);
        let who_buys: Record<string, unknown> | null = null;
        let co_bought: unknown[] = [];
        if (have.has('dealer_profiles')) {
          const P = this.t('dealer_profiles');
          const tops = `p.profile->'taste'->'top_units' @> $1::jsonb`;
          const [tot] = await this.db.query(
            `SELECT count(*)::int AS n FROM ${P} p WHERE ${tops}`,
            [containsUnit],
          );
          const bySegment = await this.rows(
            `SELECT jsonb_build_object('segment', p.segment, 'n', count(*)::int) AS r
               FROM ${P} p WHERE ${tops} GROUP BY p.segment ORDER BY count(*) DESC`,
            [containsUnit],
          );
          const byStatus = await this.rows(
            `SELECT jsonb_build_object('status', p.status, 'n', count(*)::int) AS r
               FROM ${P} p WHERE ${tops} GROUP BY p.status ORDER BY count(*) DESC`,
            [containsUnit],
          );
          who_buys = {
            dealers_with_unit_in_top_units: tot?.n ?? 0,
            by_segment: bySegment,
            by_status: byStatus,
          };
          co_bought = await this.rows(
            `SELECT jsonb_build_object('unit', e->>'unit', 'n_dealers', count(*)::int) AS r
               FROM ${P} p
               CROSS JOIN LATERAL jsonb_array_elements(
                 CASE WHEN jsonb_typeof(p.profile->'taste'->'top_units') = 'array'
                      THEN p.profile->'taste'->'top_units' ELSE '[]'::jsonb END) e
              WHERE ${tops} AND e->>'unit' IS DISTINCT FROM $2
              GROUP BY e->>'unit' ORDER BY count(*) DESC, e->>'unit' LIMIT 10`,
            [containsUnit, unit],
          );
        }
        if (have.has('dealer_recommendations')) {
          const recs = await this.rows(
            `SELECT jsonb_build_object('kind', kind, 'n_dealers', count(DISTINCT dealer_id)::int) AS r
               FROM ${this.t('dealer_recommendations')} WHERE unit = $1 GROUP BY kind ORDER BY kind`,
            [unit],
          );
          who_buys = { ...(who_buys ?? {}), recommended_to: recs };
        }
        if (have.has('dealer_lot_recommendations')) {
          const [lots] = await this.rows(
            `SELECT jsonb_build_object('n_lots', count(DISTINCT (source, lot_ref))::int,
                                       'n_dealers', count(DISTINCT dealer_id)::int) AS r
               FROM ${this.t('dealer_lot_recommendations')} WHERE unit = $1`,
            [unit],
          );
          who_buys = { ...(who_buys ?? {}), lots_this_week: lots ?? null };
        }

        const mentioned =
          ((who_buys?.dealers_with_unit_in_top_units as number) ?? 0) > 0 ||
          ((who_buys?.recommended_to as unknown[]) ?? []).length > 0 ||
          (((who_buys?.lots_this_week as { n_lots?: number }) ?? {}).n_lots ?? 0) > 0;
        if (!rating && !mentioned) throw new NotFoundException(`No unit "${unit}".`);

        const same_model = rating
          ? await this.rows(
              `SELECT jsonb_build_object('unit', unit, 'generation', generation, 'rating', rating,
                                         'n_sales', n_sales) AS r
                 FROM ${U}
                WHERE lower(make) = lower($1) AND lower(model) = lower($2) AND unit <> $3
                ORDER BY rating DESC NULLS LAST, unit LIMIT 10`,
              [rating.make ?? '', rating.model ?? '', unit],
            )
          : [];
        const same_make = rating
          ? await this.rows(
              `SELECT jsonb_build_object('unit', unit, 'model', model, 'generation', generation,
                                         'rating', rating, 'n_sales', n_sales) AS r
                 FROM ${U}
                WHERE lower(make) = lower($1) AND lower(model) <> lower($2)
                ORDER BY rating DESC NULLS LAST, unit LIMIT 10`,
              [rating.make ?? '', rating.model ?? ''],
            )
          : [];

        const outcomes = rating
          ? {
              n_sales: rating.n_sales ?? null,
              rating: rating.rating ?? null,
              raw_margin: rating.raw_margin ?? null,
              days_to_sell: rating.days_to_sell ?? null,
              crowding: rating.crowding ?? null,
              margin_note: 'Margin is before repair: repair costs are not recorded anywhere.',
            }
          : null;
        return {
          unit,
          rating: rating ?? null,
          rank: rank ? { position: rank.position, of: rank.of } : null,
          who_buys,
          outcomes,
          related: { same_model, same_make, co_bought },
        };
      },
      ['dealer_profiles', 'dealer_recommendations', 'dealer_lot_recommendations'],
    );
  }
}

/** Largest value of a timestamp-ish field across rows (ISO strings compare correctly). */
function maxOf(rows: Record<string, unknown>[], field: string): string | null {
  let best: string | null = null;
  for (const r of rows) {
    const v = r[field];
    if (typeof v === 'string' && (best === null || v > best)) best = v;
  }
  return best;
}

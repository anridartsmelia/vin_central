/**
 * Pure helpers for the dealer routes: paging, sorting, filters.
 *
 * Kept free of Nest and of the database so they can be tested on their own
 * (test/dealers.test.js). Nothing here ever puts a request value into SQL text:
 * user input only ever becomes a bind parameter, and the only identifiers that
 * reach SQL are the ones in SORT_FIELDS below.
 */

/** Every table the dealer pipeline (demandlab.dealers.export) writes. */
export const DEALER_TABLES = [
  'dealer_profiles',
  'dealer_segments',
  'dealer_recommendations',
  'dealer_lot_recommendations',
  'dealer_briefs',
  'recsys_eval',
  'unit_ratings',
] as const;
export type DealerTable = (typeof DEALER_TABLES)[number];

export const DEALER_STATUSES = ['active', 'slowing', 'dormant', 'new'] as const;

/** Sort keys the list accepts, mapped to the SQL expression they order by. */
export const SORT_FIELDS: Record<string, string> = {
  score: 'p.score',
  name: 'lower(p.name)',
  dealer_id: 'p.dealer_id',
  city: 'lower(p.city)',
  status: 'p.status',
  segment: 'p.segment',
  last_buy: 'p.last_buy',
  first_buy: 'p.first_buy',
  registered_at: 'p.registered_at',
  buys_90d: 'p.buys_90d',
  buys_365d: 'p.buys_365d',
};
export const DEFAULT_SORT = '-score';

export const PAGE_SIZE_DEFAULT = 50;
export const PAGE_SIZE_MAX = 200;
export const SEARCH_MAX_LEN = 100;

export class InvalidQueryError extends Error {}

/** A query value that may be absent, a string, a comma list, or repeated (?a=1&a=2). */
export type QueryValue = string | string[] | undefined | null;

/** "a, b" or ["a","b"] -> ["a","b"]; blanks dropped; at most 50 values. */
export function splitList(v: QueryValue): string[] {
  if (v == null) return [];
  const parts = (Array.isArray(v) ? v : [v])
    .flatMap((s) => String(s).split(','))
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return Array.from(new Set(parts)).slice(0, 50);
}

/** Escape LIKE wildcards so a search for "50%" means the characters, not a pattern. */
export function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => '\\' + c);
}

function firstValue(v: QueryValue): string {
  if (v == null) return '';
  return String(Array.isArray(v) ? v[0] ?? '' : v);
}

/** page is 1-based; size is clamped to [1, PAGE_SIZE_MAX]. */
export function parsePaging(page: QueryValue, size: QueryValue) {
  const p = Math.floor(Number(firstValue(page)));
  const s = Math.floor(Number(firstValue(size)));
  const pageN = Number.isFinite(p) && p >= 1 ? Math.min(p, 1_000_000) : 1;
  const sizeN = Number.isFinite(s) && s >= 1 ? Math.min(s, PAGE_SIZE_MAX) : PAGE_SIZE_DEFAULT;
  return { page: pageN, size: sizeN, offset: (pageN - 1) * sizeN };
}

/**
 * "score" / "score:asc" ascending, "-score" / "score:desc" descending.
 * Nulls always last; dealer_id breaks ties so paging is stable.
 * Several keys may be comma separated: "-buys_90d,name".
 */
export function parseSort(sort: QueryValue): { sql: string; keys: string[] } {
  const raw = splitList(firstValue(sort) || DEFAULT_SORT);
  const parts: string[] = [];
  const keys: string[] = [];
  for (const token of raw.slice(0, 4)) {
    let field = token;
    let desc = false;
    if (field.startsWith('-')) {
      desc = true;
      field = field.slice(1);
    } else if (field.startsWith('+')) {
      field = field.slice(1);
    }
    const m = /^([a-z0-9_]+)(?::(asc|desc))?$/i.exec(field);
    if (!m) throw new InvalidQueryError(`Unknown sort "${token}".`);
    field = m[1].toLowerCase();
    if (m[2]) desc = m[2].toLowerCase() === 'desc';
    const expr = SORT_FIELDS[field];
    if (!expr) {
      throw new InvalidQueryError(
        `Unknown sort field "${field}". Use one of: ${Object.keys(SORT_FIELDS).join(', ')} ` +
          `(prefix with "-" or suffix ":desc" for descending).`,
      );
    }
    parts.push(`${expr} ${desc ? 'DESC' : 'ASC'} NULLS LAST`);
    keys.push((desc ? '-' : '') + field);
  }
  if (!keys.some((k) => k.replace(/^-/, '') === 'dealer_id')) parts.push('p.dealer_id ASC');
  return { sql: parts.join(', '), keys };
}

export interface DealerListFilters {
  search?: QueryValue;
  city?: QueryValue;
  status?: QueryValue;
  segment?: QueryValue;
  manager?: QueryValue;
}

/**
 * WHERE clause over dealer_profiles (aliased p) plus its bind parameters.
 * Parameters are numbered from $1; the caller appends LIMIT/OFFSET after them.
 */
export function buildDealerFilters(f: DealerListFilters): { where: string; params: unknown[] } {
  const clauses: string[] = [];
  const params: unknown[] = [];
  const bind = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };

  const search = firstValue(f.search).trim().slice(0, SEARCH_MAX_LEN);
  if (search) {
    const k = bind(`%${escapeLike(search)}%`);
    clauses.push(
      `(p.name ILIKE ${k} ESCAPE '\\' OR p.dealer_id ILIKE ${k} ESCAPE '\\' OR p.city ILIKE ${k} ESCAPE '\\')`,
    );
  }
  const cities = splitList(f.city).map((c) => c.toLowerCase());
  if (cities.length) clauses.push(`lower(p.city) = ANY(${bind(cities)}::text[])`);

  const statuses = splitList(f.status).map((s) => s.toLowerCase());
  if (statuses.length) {
    const bad = statuses.filter((s) => !(DEALER_STATUSES as readonly string[]).includes(s));
    if (bad.length) {
      throw new InvalidQueryError(
        `Unknown status "${bad[0]}". Use one of: ${DEALER_STATUSES.join(', ')}.`,
      );
    }
    clauses.push(`p.status = ANY(${bind(statuses)}::text[])`);
  }
  const segments = splitList(f.segment);
  if (segments.length) clauses.push(`p.segment = ANY(${bind(segments)}::text[])`);

  const managers = splitList(f.manager).map((m) => m.toLowerCase());
  if (managers.length) clauses.push(`lower(p.manager_login) = ANY(${bind(managers)}::text[])`);

  return { where: clauses.length ? 'WHERE ' + clauses.join(' AND ') : '', params };
}

/** Schema name from configuration, accepted only if it is a plain identifier. */
export function safeSchema(raw: string | undefined | null): string {
  const s = (raw ?? '').trim();
  return /^[a-z_][a-z0-9_]{0,62}$/.test(s) ? s : 'public';
}

/** Postgres "this relation / column does not exist" — the tables are missing or not the contract's shape. */
export function isSchemaError(e: unknown): boolean {
  const code = (e as { code?: string } | null)?.code;
  return code === '42P01' || code === '42703' || code === '3F000';
}

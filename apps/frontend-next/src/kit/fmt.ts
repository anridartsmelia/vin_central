import { EN_MONTHS_SHORT, KA_MONTHS_SHORT } from './i18n';
import type { Lang, T, TranslateVars } from './i18n';

/**
 * Every number a reader sees goes through here (spec section 8.2).
 *
 * - Money: whole dollars, thousands separators, a true minus sign: "$8,671", "−$243".
 * - Counts: separators in both languages: "18,001", never "18001".
 * - Percentages: whole numbers. Inputs are SHARES (0.13 -> "13%").
 * - Time to sell: months to one decimal with "about". Days only in tips.
 * - Ratios: one decimal and "x": "1.4x".
 * - Dates: "27 Dec 2026" / "27 დეკ 2026"; never ISO on screen.
 *
 * Separators are written by hand, not by `toLocaleString`: the runtime here resolves
 * `ka-GE` to `en-US` (see shared/i18n), and Georgian convention would otherwise switch to
 * spaces in one browser and not another.
 */

export const MINUS = '−';

export type Fmt =
  | 'usd'        // $8,671
  | 'usd_delta'  // +$120 / −$243
  | 'pct'        // 13%   (share in)
  | 'pct_delta'  // +4% / −2%
  | 'months'     // about 2.3 months
  | 'days'       // about 2.3 months (days in)
  | 'count'      // 18,001
  | 'ratio'      // 1.4x
  | 'km'         // 180,000 km
  | 'year'       // 2015
  | 'chance'     // 41 in 100
  | 'plain';     // the number as given, separators added

function group(intAbs: number): string {
  return String(intAbs).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function count(n: number): string {
  const r = Math.round(n);
  return (r < 0 ? MINUS : '') + group(Math.abs(r));
}

export function usd(n: number): string {
  const r = Math.round(n);
  return (r < 0 ? MINUS : '') + '$' + group(Math.abs(r));
}

export function usdDelta(n: number): string {
  const r = Math.round(n);
  return (r > 0 ? '+' : r < 0 ? MINUS : '') + '$' + group(Math.abs(r));
}

/** A share (0..1) as a whole percentage. */
export function pct(p: number): string {
  const r = Math.round(p * 100);
  return (r < 0 ? MINUS : '') + Math.abs(r) + '%';
}

export function pctDelta(p: number): string {
  const r = Math.round(p * 100);
  return (r > 0 ? '+' : r < 0 ? MINUS : '') + Math.abs(r) + '%';
}

/**
 * The {n} of "{n} in 100". A simulation never makes a certainty, so 100 reads "more than 99"
 * and 0 reads "less than 1": "100 in 100 chance" would claim more than the numbers can.
 */
export function chanceCount(p: number, tp: TranslateVars): string {
  const n = Math.round(p * 100);
  if (n >= 100) return tp('more than 99', {});
  if (n <= 0) return tp('less than 1', {});
  return String(n);
}

/** "41 in 100". The word (likely / too close to call / unlikely) is the caller's. */
export function chance(p: number, tp: TranslateVars): string {
  return tp('{n} in 100', { n: chanceCount(p, tp) });
}

export function ratio(x: number): string {
  return (Math.round(x * 10) / 10).toFixed(1) + 'x';
}

export function km(n: number): string {
  return group(Math.round(Math.abs(n))) + ' km';
}

export const DAYS_PER_MONTH = 30.4375;
export function daysToMonths(d: number): number {
  return d / DAYS_PER_MONTH;
}

/** One decimal, as a string ("2.3"). */
export function monthsNumber(m: number): string {
  return (Math.round(m * 10) / 10).toFixed(1);
}

/** "about 2.3 months" / its Georgian. */
export function months(m: number, tp: TranslateVars): string {
  return tp('about {n} months', { n: monthsNumber(m) });
}

/** Days as months, for the reader; the days belong in the tip. */
export function daysAsMonths(d: number, tp: TranslateVars): string {
  return months(daysToMonths(d), tp);
}

/** Parse 'YYYY-MM-DD' (or a longer ISO string) as a calendar date, with no timezone shift. */
export function parseDay(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(iso);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, m[3] ? Number(m[3]) : 1);
}

/** "27 Dec 2026" / "27 დეკ 2026". Unparseable input comes back as it was. */
export function date(iso: string | null | undefined, lang: Lang): string {
  if (!iso) return '';
  const d = parseDay(iso);
  if (!d) return iso;
  const names = lang === 'ka' ? KA_MONTHS_SHORT : EN_MONTHS_SHORT;
  return `${d.getDate()} ${names[d.getMonth()]} ${d.getFullYear()}`;
}

/** "Dec 2026" / "დეკ 2026". */
export function month(iso: string | null | undefined, lang: Lang): string {
  if (!iso) return '';
  const d = parseDay(iso);
  if (!d) return iso;
  const names = lang === 'ka' ? KA_MONTHS_SHORT : EN_MONTHS_SHORT;
  return `${names[d.getMonth()]} ${d.getFullYear()}`;
}

/** "11 Oct 2026, 09:07" from an ISO timestamp, in the reader's local time. */
export function dateTime(iso: string | null | undefined, lang: Lang): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const names = lang === 'ka' ? KA_MONTHS_SHORT : EN_MONTHS_SHORT;
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.getDate()} ${names[d.getMonth()]} ${d.getFullYear()}, ${hh}:${mm}`;
}

/**
 * Snapshot ids such as "2026-10-11T09-07Z" -> a Date. The id uses '-' for ':' because it
 * is also a folder name.
 */
export function snapshotDate(id: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2})-(\d{2}))?/.exec(id);
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0));
}

/** "8 days old" / "today" / "1 day old". */
export function age(iso: string | Date, now: Date, tp: TranslateVars): string {
  const d = typeof iso === 'string' ? (parseDay(iso) ?? snapshotDate(iso)) : iso;
  if (!d) return '';
  const days = Math.floor((now.getTime() - d.getTime()) / 86_400_000);
  if (days <= 0) return tp('today', {});
  if (days === 1) return tp('1 day old', {});
  return tp('{n} days old', { n: count(days) });
}

const ACRONYM_MAKES = new Set(['BMW', 'GMC', 'MINI', 'VW', 'RAM', 'BYD', 'MG', 'DS', 'KIA']);

function titleMake(make: string): string {
  const up = make.toUpperCase();
  if (up === 'KIA') return 'Kia';
  if (ACRONYM_MAKES.has(up)) return up;
  return up.split(/([ -])/).map((w) => (w.length > 1 ? w[0] + w.slice(1).toLowerCase() : w)).join('');
}

/**
 * A car model's reader name: "Toyota Camry (2012-2017)".
 *
 * Units arrive as "TOYOTA Camry [XV50]". The generation code is ours, not the reader's, so
 * with `years` it becomes the production years. Without them the code is kept rather than
 * dropped: two generations must never collapse into one name. The code itself belongs on
 * the "Is this the right car?" sheet.
 */
export function carName(unit: string, years?: { from: number; to?: number | null } | null): string {
  const m = /^(\S+)\s+(.*?)\s*(?:\[([^\]]+)\])?$/.exec(unit.trim());
  if (!m) return unit;
  const name = `${titleMake(m[1])} ${m[2]}`;
  if (years) return years.to ? `${name} (${years.from}-${years.to})` : `${name} (${years.from}+)`;
  return m[3] ? `${name} [${m[3]}]` : name;
}

/** The generation code of a unit ("XV50"), or null. */
export function generationCode(unit: string): string | null {
  return /\[([^\]]+)\]/.exec(unit)?.[1] ?? null;
}

/**
 * Format any value by its Fmt. `null` / non-finite never become 0: they return `missing`
 * (or "not available").
 */
export function formatValue(v: number | null | undefined, fmt: Fmt, x: T, missing?: string): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return missing ?? x.t('not available');
  switch (fmt) {
    case 'usd': return usd(v);
    case 'usd_delta': return usdDelta(v);
    case 'pct': return pct(v);
    case 'pct_delta': return pctDelta(v);
    case 'months': return months(v, x.tp);
    case 'days': return daysAsMonths(v, x.tp);
    case 'count': return count(v);
    case 'ratio': return ratio(v);
    case 'km': return km(v);
    case 'year': return String(Math.round(v));
    case 'chance': return chance(v, x.tp);
    case 'plain': return Number.isInteger(v) ? count(v) : String(Math.round(v * 100) / 100);
  }
}

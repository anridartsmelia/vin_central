import { DOLL_CRITERIA, type DollCriterion } from '../ai/prompts';
import type { FirstAnswer, PhotoAnswer, PolicyCheck } from './expertise.schemas';
import type { FailReason, SourceOutcome } from './expertise.sources';

/**
 * Pure builders of what the expertise app shows. No I/O, so the decisions (which source is in which state, what the yes/no
 * answers are, which photo a finding points at) are unit-tested on plain objects.
 *
 * Values are passed as the sources give them (an auction's "FRONT END", NHTSA's "Sedan/Saloon"); the app translates the
 * ones it knows and shows the rest as they are. Free text from the model is already Georgian.
 */

export type CheckStatus = 'collecting' | 'assessing' | 'photos' | 'done' | 'error';
export type Verdict = 'REJECTED' | 'ELIGIBLE' | 'ELIGIBLE_DOLL_RISK';

export const SOURCE_ORDER = ['nhtsa', 'apiauctions', 'carfax', 'autohelperbot'] as const;
export type SourceKey = (typeof SOURCE_ORDER)[number];

export interface Fact {
  key: string;
  value: string;
}

export interface SourceView {
  key: SourceKey;
  /** waiting: still being asked; received: data held; empty: asked, the source has nothing; failed: could not be asked. */
  state: 'waiting' | 'received' | 'empty' | 'failed';
  facts: Fact[];
  /** The source's own reason when it failed (English, as the source said it); the app shows its own sentence above it. */
  detail: string | null;
  /** When the data was fetched (ISO), or null when nothing was. */
  at: string | null;
  // ---- the two answers of the source (expertise.sources.ts); `state` above is derived from them
  /** ok: the source answered; failed: it could not be checked; waiting: still being asked. */
  check: 'ok' | 'failed' | 'waiting';
  /** found / not_found when check is ok, else null. */
  car: 'found' | 'not_found' | null;
  /** Why it could not be checked (worker_offline, auth, connection, limit, not_configured, busy, scrapers_off, other). */
  reason: FailReason | null;
  /** Asked during this check; false when an answer held from before was reused. */
  asked: boolean;
}

/** The raw rows the facts are read from (VehiclesService.getByVin). */
export interface SourceRows {
  apiAuctionsRaw: unknown;
  nhtsaRaw: unknown;
  carfax: { status: string; message: string | null } | null;
  autohelperbotRaw: unknown;
  /** When each source's data was fetched; absent for a source with nothing held. */
  fetchedAt?: Partial<Record<SourceKey, Date | string | null>>;
}

const str = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : null;
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t && !/^(n\/?a|null|undefined|-|not applicable)$/i.test(t) ? t : null;
};
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const titleCase = (s: string) =>
  s.length > 3 && s === s.toUpperCase() ? s.toLowerCase().replace(/\b\p{L}/gu, (c) => c.toUpperCase()) : s;

function push(out: Fact[], key: string, value: unknown) {
  const v = str(value);
  if (v && !out.some((f) => f.key === key)) out.push({ key, value: v });
}

export function nhtsaFacts(raw: unknown): Fact[] {
  const r = obj(raw);
  const out: Fact[] = [];
  const make = str(r.Make);
  const name = [make ? titleCase(make) : null, str(r.Model), str(r.Trim)].filter(Boolean).join(' ');
  push(out, 'make_model', name);
  push(out, 'year', r.ModelYear);
  push(out, 'body', r.BodyClass);
  const disp = Number(r.DisplacementL);
  push(out, 'displacement', Number.isFinite(disp) && disp > 0 ? disp.toFixed(1) : null);
  push(out, 'cylinders', r.EngineCylinders);
  push(out, 'fuel', r.FuelTypePrimary);
  push(out, 'transmission', r.TransmissionStyle);
  push(out, 'drive', r.DriveType);
  push(out, 'plant_country', r.PlantCountry);
  return out;
}

export function apiAuctionsFacts(raw: unknown): Fact[] {
  const records = Array.isArray(raw) ? raw.map(obj) : [];
  const c = records[0];
  if (!c) return [];
  const out: Fact[] = [];
  push(out, 'auction', c.auction_name ?? c.site);
  push(out, 'lot', c.lot_number);
  push(out, 'odometer', c.odometer);
  push(out, 'damage_primary', c.primary_damage ?? c.damage_pr);
  push(out, 'damage_secondary', c.secondary_damage ?? c.damage_sec);
  push(out, 'title', c.doc_type ?? c.title);
  push(out, 'keys', c.keys ?? c.has_keys);
  push(out, 'location', c.location);
  // The newest sale with a price; records come newest first, but a record without a price is skipped.
  const sold = records.find((x) => str(x.price ?? x.final_bid) && str(x.sale_date));
  if (sold) {
    push(out, 'sale_price', sold.price ?? sold.final_bid);
    push(out, 'sale_date', sold.sale_date);
  }
  if (records.length > 1) push(out, 'sales_count', records.length);
  const photos = obj(c.car_photo).photo;
  if (Array.isArray(photos) && photos.length) push(out, 'photos', photos.length);
  return out;
}

/** AutoHelperBot gives a label/value grid in English; these are the labels the app knows, first match wins. */
const AHB_LABELS: [RegExp, string][] = [
  [/odometer|mileage/i, 'odometer'],
  [/primary damage/i, 'damage_primary'],
  [/secondary damage/i, 'damage_secondary'],
  [/^keys?\b/i, 'keys'],
  [/title|document|doc\.? type/i, 'title'],
  [/engine/i, 'engine'],
  [/transmission/i, 'transmission'],
  [/drive/i, 'drive'],
  [/fuel/i, 'fuel'],
  [/colou?r/i, 'color'],
  [/location|branch|yard/i, 'location'],
  [/seller/i, 'seller'],
  [/sale date|auction date/i, 'sale_date'],
];

export function autohelperbotFacts(raw: unknown): Fact[] {
  const r = obj(raw);
  const out: Fact[] = [];
  push(out, 'headline', r.headline);
  for (const [label, value] of Object.entries(obj(r.characteristics))) {
    const hit = AHB_LABELS.find(([re]) => re.test(label));
    if (hit) push(out, hit[1], value);
  }
  if (Array.isArray(r.trade_history) && r.trade_history.length) push(out, 'sales_count', r.trade_history.length);
  if (Array.isArray(r.photos) && r.photos.length) push(out, 'photos', r.photos.length);
  return out;
}

function sourceFacts(key: SourceKey, rows: SourceRows, first: FirstAnswer | null): Fact[] {
  if (key === 'carfax') {
    const facts: Fact[] = [];
    if (first?.carfax_owners != null) facts.push({ key: 'owners', value: String(first.carfax_owners) });
    for (const e of first?.carfax_events ?? []) {
      const d = str(e.date);
      const t = str(e.event);
      if (d && t) facts.push({ key: `event:${d}`, value: t });
    }
    return facts;
  }
  return key === 'nhtsa'
    ? nhtsaFacts(rows.nhtsaRaw)
    : key === 'apiauctions'
      ? apiAuctionsFacts(rows.apiAuctionsRaw)
      : autohelperbotFacts(rows.autohelperbotRaw);
}

const STATE: Record<string, SourceView['state']> = { found: 'received', not_found: 'empty' };

/**
 * One block per source, in the app's order, from the source's two answers (expertise.sources.ts): checked or not (and
 * why), and the car found or not. `state` keeps the first app's four words: waiting, received (found), empty (not found),
 * failed (could not be checked).
 */
export function sourceViews(outcomes: SourceOutcome[], rows: SourceRows, first: FirstAnswer | null): SourceView[] {
  return SOURCE_ORDER.map((key): SourceView => {
    const o = outcomes.find((x) => x.source === key);
    if (!o || o.check === 'waiting') {
      return { key, state: 'waiting', facts: [], detail: null, at: null, check: 'waiting', car: null, reason: null, asked: true };
    }
    const state = o.check === 'failed' ? 'failed' : STATE[o.car ?? ''] ?? 'empty';
    const t = o.at ?? rows.fetchedAt?.[key] ?? null;
    return {
      key,
      state,
      facts: state === 'received' ? sourceFacts(key, rows, first) : [],
      detail: o.check === 'failed' ? o.detail : null,
      at: t ? new Date(t).toISOString() : null,
      check: o.check,
      car: o.car,
      reason: o.reason,
      asked: o.asked,
    };
  });
}

// ------------------------------------------------------------------------------------------------ the answer

export interface AnswerView {
  /** false: the first answer (history only), photos still being checked; true: after the photos. */
  final: boolean;
  verdict: Verdict;
  guarantee: 'yes' | 'no';
  kukla: 'no' | 'suspect';
  guaranteeNote: string;
  kuklaNote: string;
  recommendation: string;
  verdictChangedReason: string | null;
  /** sources and conflict: what each check rests on and whether those sources disagree (absent before prompt ka-2: [] and false). */
  checks: { key: PolicyCheck; result: 'pass' | 'fail' | 'unknown'; detail: string; sources: string[]; conflict: boolean }[];
  /**
   * state stays yes / no / checking (the first app reads it). known=false: the data cannot tell (the redesigned app shows
   * "unknown"); source: the main source, 'photos' for the photo answer, null when none.
   */
  dollSignals: { key: DollCriterion; state: 'yes' | 'no' | 'checking'; evidence: string; known: boolean; source: string | null }[];
  dataGaps: string[];
}

export function answerView(first: FirstAnswer | null, photo: PhotoAnswer | null, photosPending: boolean): AnswerView | null {
  if (!first) return null;
  const verdict = (photo?.final_verdict ?? first.verdict) as Verdict;
  const dollSignals = DOLL_CRITERIA.map((key): AnswerView['dollSignals'][number] => {
    const s = first.doll_signals.find((x) => x.criterion_key === key);
    const known = s?.known !== false;
    if (key === 'LOOKS_RESTORED') {
      if (photo) {
        return { key, state: photo.looks_restored.triggered ? 'yes' : 'no', evidence: photo.looks_restored.evidence, known: true, source: 'photos' };
      }
      if (photosPending) return { key, state: 'checking', evidence: s?.evidence ?? '', known: false, source: 'photos' };
    }
    return { key, state: s?.triggered ? 'yes' : 'no', evidence: s?.evidence ?? '', known, source: s?.source ?? null };
  });
  const suspect = verdict === 'ELIGIBLE_DOLL_RISK' || dollSignals.some((s) => s.state === 'yes');
  const changed = photo && photo.final_verdict !== first.verdict ? photo.verdict_changed_reason.trim() : '';
  return {
    final: !!photo || !photosPending,
    verdict,
    guarantee: verdict === 'REJECTED' ? 'no' : 'yes',
    kukla: suspect ? 'suspect' : 'no',
    guaranteeNote: photo?.guarantee_note ?? first.guarantee_note,
    kuklaNote: photo?.doll_note ?? first.doll_note,
    recommendation: photo?.recommendation ?? first.recommendation,
    verdictChangedReason: changed || null,
    checks: first.policy_checks.map((c) => ({
      key: c.check,
      result: c.result,
      detail: c.detail,
      sources: Array.isArray(c.sources) ? [...c.sources] : [],
      conflict: c.conflict === true,
    })),
    dollSignals,
    dataGaps: first.data_gaps,
  };
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A box the model gave, kept inside the photo; null when absent, empty or not a box at all. */
export function cleanBox(b: unknown): Box | null {
  if (!b || typeof b !== 'object') return null;
  const { x, y, w, h } = b as Record<string, unknown>;
  const n = [x, y, w, h].map((v) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : NaN));
  if (n.some(Number.isNaN)) return null;
  const [bx, by] = n;
  const bw = Math.min(n[2], 1 - bx);
  const bh = Math.min(n[3], 1 - by);
  if (bw < 0.02 || bh < 0.02) return null;
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return { x: r(bx), y: r(by), w: r(bw), h: r(bh) };
}

export interface DamageView {
  findings: {
    part: string;
    damage: string;
    severity: string;
    operation: string;
    evidence: string;
    /** Index into the check's photos, or null when the model named a photo the check does not hold. */
    photo: number | null;
    /** Approximate place on that photo (fractions, top-left origin), or null. */
    box: Box | null;
  }[];
  restorationSigns: { location: string; sign: string; photo: number | null; box: Box | null }[];
  viewsMissing: string[];
  overall: string;
}

export function damageView(photo: PhotoAnswer | null, photoCount: number): DamageView | null {
  if (!photo) return null;
  const at = (i: number) => (Number.isInteger(i) && i >= 0 && i < photoCount ? i : null);
  return {
    findings: photo.findings.map((f) => ({
      part: f.part,
      damage: f.damage,
      severity: f.severity,
      operation: f.operation,
      evidence: f.evidence,
      photo: at(f.photo_index),
      box: at(f.photo_index) === null ? null : cleanBox(f.box),
    })),
    restorationSigns: photo.restoration_signs.map((s) => ({
      location: s.location,
      sign: s.sign,
      photo: at(s.photo_index),
      box: at(s.photo_index) === null ? null : cleanBox(s.box),
    })),
    viewsMissing: photo.views_missing,
    overall: photo.overall_condition,
  };
}

/** The keys a user may mark wrong on a finished check: the two answers, the recommendation, each finding, each repair sign. */
export function feedbackKeys(photo: PhotoAnswer | null): string[] {
  const keys = ['guarantee', 'kukla', 'recommendation'];
  photo?.findings.forEach((_, i) => keys.push(`finding:${i}`));
  photo?.restoration_signs.forEach((_, i) => keys.push(`restoration:${i}`));
  return keys;
}

// ------------------------------------------------------------------------------------------------ facts across sources

/** One value of one fact as one source gave it. */
export interface SourceValue {
  source: string;
  value: string;
}

/**
 * One fact as the redesigned app shows it: the value of the most trusted source, and whether the other sources agree.
 *   all       two or more sources, all the same
 *   one       only one source has it
 *   conflict  sources disagree; `others` holds the values that differ
 */
export interface FactRow {
  key: string;
  value: string;
  source: string;
  agreement: 'all' | 'one' | 'conflict';
  sources: string[];
  others: SourceValue[];
}

export interface FactGroup {
  key: 'auction' | 'factory' | 'history';
  rows: FactRow[];
}

/** VehiclesService.getByVin().attributes: per fact, every source's value, most trusted first. */
export type Attributes = Record<string, { value: string | null; unit: string | null; source: string }[]>;

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Miles from "98,400 mi (Actual)", "98400", "158 000 km", "16,655 mi 26,804 km": the first number, in the unit written
 * right after it (kilometres converted), miles when no unit follows it.
 */
export function toMiles(v: string): number | null {
  const m = /(\d(?:[\d,.\s]*\d)?)\s*([A-Za-zა-ჿ]+)?/.exec(v);
  if (!m) return null;
  const n = Number(m[1].replace(/[,\s]/g, '').replace(/\.(?=\d{3}\b)/g, ''));
  if (!Number.isFinite(n)) return null;
  return /^(km|kilomet|კმ)/i.test(m[2] ?? '') ? Math.round(n / 1.609) : Math.round(n);
}

/** Families of values that are the same thing written differently (a CVT is an automatic; 4x2 is front or rear wheel drive). */
const FAMILY: Record<string, [RegExp, string][]> = {
  transmission: [
    [/manual|standard|mechanic/i, 'manual'],
    [/auto|cvt|continuously|variator|dct|dual.?clutch/i, 'automatic'],
  ],
  drive: [
    [/4x4|4wd|awd|all.?wheel|four.?wheel/i, 'all'],
    [/4x2|2wd|fwd|rwd|front.?wheel|rear.?wheel/i, 'two'],
  ],
};
const family = (key: string, v: string): string | null => FAMILY[key]?.find(([re]) => re.test(v))?.[1] ?? null;

/** "2026-07-20 13:30", "07/20/2026", "2026-07-20T00:00:00Z" → "2026-07-20"; null when not a date. */
export function toDay(v: string): string | null {
  let m = /(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(v);
  if (m) return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return null;
}

/** Do two sources say the same thing about this fact? Numbers within a tolerance, dates by day, text when one contains the other. */
export function sameValue(key: string, a: string, b: string): boolean {
  if (key === 'mileage') {
    const x = toMiles(a);
    const y = toMiles(b);
    if (x === null || y === null) return norm(a) === norm(b);
    return Math.abs(x - y) <= Math.max(50, 0.05 * Math.max(x, y));
  }
  if (key === 'market_value') {
    const x = Number(a.replace(/[^\d.]/g, ''));
    const y = Number(b.replace(/[^\d.]/g, ''));
    if (!x || !y) return norm(a) === norm(b);
    return Math.abs(x - y) <= 0.1 * Math.max(x, y);
  }
  if (key === 'year') return a.replace(/\D/g, '') === b.replace(/\D/g, '');
  if (FAMILY[key]) {
    const fa = family(key, a);
    const fb = family(key, b);
    if (fa && fb) return fa === fb;
  }
  if (key === 'sale_date') {
    const x = toDay(a);
    const y = toDay(b);
    return x && y ? x === y : norm(a) === norm(b);
  }
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return false;
  return x === y || (Math.min(x.length, y.length) >= 3 && (x.includes(y) || y.includes(x)));
}

/** One row from every source's value (first = most trusted); null when no source has the fact. */
export function factRow(key: string, values: SourceValue[]): FactRow | null {
  const seen = new Set<string>();
  const vs = values.filter((v) => {
    const t = str(v.value);
    if (!t || seen.has(v.source)) return false;
    seen.add(v.source);
    return true;
  });
  if (!vs.length) return null;
  const [first, ...rest] = vs;
  const others = rest.filter((v) => !sameValue(key, first.value, v.value));
  return {
    key,
    value: first.value,
    source: first.source,
    agreement: vs.length === 1 ? 'one' : others.length ? 'conflict' : 'all',
    sources: vs.map((v) => v.source),
    others,
  };
}

const fromAttr = (attrs: Attributes, name: string): SourceValue[] =>
  (attrs[name] ?? []).filter((a) => str(a.value)).map((a) => ({ source: a.source, value: String(a.value).trim() }));

/**
 * The redesigned app's facts table: auction, factory and history groups, each fact with its agreement across sources.
 * Built from the platform's per-source facts (the provenance table), the raw records for what it does not hold (lot number,
 * transmission, plant country, photo count) and the first answer for what only CarFax says (owners, latest odometer).
 */
export function factGroups(attrs: Attributes, rows: SourceRows, first: FirstAnswer | null): FactGroup[] {
  const api = (Array.isArray(rows.apiAuctionsRaw) ? rows.apiAuctionsRaw : []).map(obj);
  const nh = obj(rows.nhtsaRaw);
  const ahb = obj(rows.autohelperbotRaw);
  const carfaxMiles = first?.carfax_odometer;
  const one = (source: string, value: unknown): SourceValue[] => {
    const v = str(value);
    return v ? [{ source, value: v }] : [];
  };
  const makeModel = (() => {
    const bySource = new Map<string, string>();
    for (const name of ['make', 'model']) {
      for (const a of fromAttr(attrs, name)) bySource.set(a.source, `${bySource.get(a.source) ?? ''} ${a.value}`.trim());
    }
    const order = [...new Set([...fromAttr(attrs, 'make'), ...fromAttr(attrs, 'model')].map((a) => a.source))];
    return order.map((s) => ({ source: s, value: bySource.get(s) ?? '' }));
  })();
  const photos = (() => {
    const a = obj(api[0]?.car_photo).photo;
    const n = Math.max(Array.isArray(a) ? a.length : 0, Array.isArray(ahb.photos) ? ahb.photos.length : 0);
    return n ? [{ source: Array.isArray(a) && a.length >= n ? 'apiauctions' : 'autohelperbot', value: String(n) }] : [];
  })();
  const build = (key: FactGroup['key'], list: [string, SourceValue[]][]): FactGroup => ({
    key,
    rows: list.map(([k, v]) => factRow(k, v)).filter((r): r is FactRow => r !== null),
  });
  return [
    build('auction', [
      ['auction', fromAttr(attrs, 'auction')],
      ['lot', one('apiauctions', api[0]?.lot_number)],
      ['mileage', [...fromAttr(attrs, 'mileage'), ...(carfaxMiles != null ? one('carfax', carfaxMiles) : [])]],
      ['primary_damage', fromAttr(attrs, 'primary_damage')],
      ['secondary_damage', fromAttr(attrs, 'secondary_damage')],
      ['title', fromAttr(attrs, 'title')],
      ['location', fromAttr(attrs, 'location')],
      ['sale_date', fromAttr(attrs, 'sale_date')],
      ['market_value', fromAttr(attrs, 'market_value')],
      ['photos', photos],
    ]),
    build('factory', [
      ['make_model', makeModel],
      ['year', fromAttr(attrs, 'year')],
      ['body', fromAttr(attrs, 'body')],
      ['displacement', fromAttr(attrs, 'displacement')],
      ['fuel', fromAttr(attrs, 'fuel')],
      ['drive', fromAttr(attrs, 'drive')],
      ['transmission', [...one('nhtsa', nh.TransmissionStyle), ...fromAttr(attrs, 'transmission')]],
      ['color', fromAttr(attrs, 'color')],
      ['plant_country', one('nhtsa', nh.PlantCountry)],
    ]),
    build('history', [['owners', first?.carfax_owners != null ? one('carfax', first.carfax_owners) : []]]),
  ].filter((g) => g.rows.length > 0);
}

// ------------------------------------------------------------------------------------------------ CarFax timeline

export interface TimelineView {
  owners: number | null;
  events: { date: string; event: string; tone: 'bad' | 'warn' | 'info' }[];
}

/** The CarFax history the first answer read, newest first; tone defaults to info for checks made before prompt ka-2. */
export function timelineView(first: FirstAnswer | null): TimelineView | null {
  if (!first) return null;
  const events = (first.carfax_events ?? [])
    .map((e) => ({ date: str(e.date) ?? '', event: str(e.event) ?? '', tone: e.tone === 'bad' || e.tone === 'warn' ? e.tone : 'info' }) as const)
    .filter((e) => e.date && e.event);
  return { owners: first.carfax_owners ?? null, events };
}

/** Nothing anywhere: no auction record, no AutoHelperBot record, no CarFax report and no NHTSA make. Then the AI is not bought. */
export function nothingFound(rows: SourceRows): boolean {
  const api = Array.isArray(rows.apiAuctionsRaw) ? rows.apiAuctionsRaw : [];
  const nh = obj(rows.nhtsaRaw);
  return api.length === 0 && !rows.autohelperbotRaw && rows.carfax?.status !== 'Success' && !str(nh.Make);
}

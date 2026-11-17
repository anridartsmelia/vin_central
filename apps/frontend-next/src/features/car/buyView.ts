/**
 * BuyView: everything the Car answer shows about one car, in one plain object.
 *
 * CONTRACT (spec 11.3 WP3, 11.4). WP3 owns it; VIN Oracle consumes it in stage C (WP10):
 * its `adapters/fromOracle.ts` maps `/api/vin` to a BuyView. VIN Oracle's `prices.estimate`
 * is the same `demandlab.vinprice.estimate` answer as Demand Lab's /api/vinprice, so the
 * adapter can call `fromVinPrice(prices.estimate, opts)` and then set `verdict.current` /
 * `verdict.room` from the live vin-central bid. `CarAnswer` renders a BuyView and nothing
 * else, so both apps show the same figures for the same car.
 *
 * The figures since the economics change (docs/vinprice_vs_economics_spec.md, "Decisions
 * taken"); these override the spec's "resale on arrival" wherever they differ:
 *   - the ONE canonical resale is the resale at the EXPECTED SALE DATE (the car's auction +
 *     the measured median auction-to-sale gap, about 177 days): `resale.sale`. The bid and
 *     the profit use it. On arrival and today are secondary points on the path.
 *   - risk buffer (safety cushion) = central - q25 at the sale date, x the risk factor;
 *   - +$500 repair contingency on top of the repair estimate;
 *   - landed cost from Georgia-bound records;
 *   - holding cost is its own line and NOT in the bid (`bid.holding.inBid` false);
 *   - the price formula's statuses (thin_data, extrapolation_warning, ...) on every answer.
 *
 * Pure data: no React, no language. Words are English dictionary keys or {en, ka} pairs;
 * CarAnswer translates. `fromVinPrice` never invents a number: anything the answer lacks
 * is null, and the screen says "not available" or why, never $0.
 *
 * Import rule: this file imports only `shared/` (and a type from api/client, erased at
 * build time), so VIN Oracle can import it through the `@dl` alias.
 */
import type { VinPrice, VpApproach, VpBacktest, VpTarget } from '../../api/client';
import type { StatInfo } from './priceMode';
import { combine, confidence, fixed, SOLID_MIN_TESTS } from '../../kit/explain/confidence';
import type { Confidence, Level, ReasonCode } from '../../kit/explain/types';
import { damageWords, fuelKey, locationWords, sourceWords, titleWords } from '../../kit/auction';
import { cardId } from './methods';

// ---- small parts ---------------------------------------------------------------------------

/** A string in both languages. Place names and codes carry the same text in both. */
export interface Words2 { en: string; ka: string }

/** One fact about the car, and who said so (spec 4.8). */
export interface Fact {
  /** Stable id: make, model, year, mileage_km, damage, title, location, fuel, ... */
  key: string;
  /** English dictionary key for the label, e.g. 'Mileage'. */
  label: string;
  value: Words2;
  /** True for proper names (places, model names): render inside <span lang="en">. */
  latin?: boolean;
  source: Words2;
  /** Raw source tag: copart, iaai, inferred, override, ... */
  sourceTag: string;
  /** The auction's own wording, when the value was mapped to words ("FRONT END"). */
  original?: string | null;
  /** Filled in by us rather than read from a source. */
  inferred?: boolean;
  /** Where an inferred value came from (server prose, English). */
  via?: string | null;
}

/**
 * A reason in a verdict, a warning or a rough list. `code` picks an English template in
 * features/car/words.ts (filled with `vars`); an unknown code falls back to `text`, which is
 * server prose (English unless the server translated it; `textLang` says which).
 */
export interface Reason {
  code: string;
  vars?: Record<string, string | number>;
  text?: string;
  textLang?: 'en' | 'ka';
}

/** How a method did when it was tested on cars that already sold. */
export interface TestLine {
  /** Test cases. */
  n: number | null;
  /** Typical miss (MAPE), a share. */
  typicalMiss: number | null;
  /** Share of real results inside the 8-in-10 range. */
  coverage80: number | null;
  /** Overall error in dollars per car (CRPS); technical fold only. */
  crps: number | null;
  rank: number | null;
  /** The test is not valid yet (auction: bids read while the sale was running). */
  provisional: boolean;
}

/** One point of the resale path (today .. 6 months). */
export interface PathPoint {
  date: string;
  median: number;
  lo80: number; hi80: number;
  lo50: number; hi50: number;
}

/** One method's row in "Compare every method". */
export interface MethodRow {
  /** Registry card id, e.g. 'resale.blend'. */
  id: string;
  approach: string;
  family: string;
  runsHere: boolean;
  price: number | null;
  lo80: number | null;
  hi80: number | null;
  /** Resale only: this method's figure at the expected sale date (else at arrival). */
  atSale: number | null;
  test: TestLine | null;
  /** Against the chosen method: extra error per car and whether it could be told apart. */
  vsChosen: { diff: number | null; lo: number | null; hi: number | null; separated: boolean | null } | null;
  chosen: boolean;
  isLeader: boolean;
  /** Why there is no price: on the training computer / needs a listing / cannot price. */
  noPrice: 'gpu' | 'needs_listing' | 'cannot_price' | null;
}

export interface Ranges { r50: [number, number]; r80: [number, number]; r90: [number, number] }

// ---- the view -------------------------------------------------------------------------------

export type VerdictKind =
  | 'bid'             // a usable maximum bid
  | 'before_repairs'  // repair "I don't know yet": the bid before repairs
  | 'need_repair'     // no repair estimate: ask for one
  | 'no_bid'          // the costs exceed the resale: no bid makes money
  | 'unknown';        // the resale could not be priced

export interface BuyView {
  vin: string | null;
  car: {
    /** "2014 Toyota Camry". The generation code lives in the facts, never in the title. */
    title: string;
    make: string | null;
    model: string | null;
    year: number | null;
    /** Our model id ("TOYOTA Camry [XV50]"), or null when the car is not in our list. */
    unit: string | null;
    generation: string | null;
    body: string | null;
    /** The short line under the title: fuel, damage, title. */
    summary: Words2[];
    facts: Fact[];
    /** How many facts came from where (the facts sheet's first line). */
    counts: { listing: number; ours: number; you: number };
    /** The listing the facts came from: copart / iaai / null. */
    listing: string | null;
    /** Fields the reader corrected (the route's override params). */
    overrides: string[];
    /** Where the car was read: live through VIN Oracle, the saved copy, or not found. */
    resolvedBy: 'live' | 'saved_copy' | 'not_found' | null;
  };
  repair: {
    value: number | null;
    /** given: a figure; unknown: "I don't know yet"; missing: nothing entered. */
    state: 'given' | 'unknown' | 'missing';
  };
  verdict: {
    kind: VerdictKind;
    /** The maximum bid ("Bid up to"), null unless kind is 'bid'. */
    maxBid: number | null;
    /** The bid before repairs (the contingency is already off), when known. */
    beforeRepairs: number | null;
    /** The most a repair can cost before the car typically stops paying. */
    breakEvenRepair: number | null;
    level: Level;
    confidence: Confidence;
    /** At most two, composed on the client from codes (spec 8.6). */
    reasons: Reason[];
    /** Live bid on the lot (VIN Oracle sets it from vin-central). */
    current?: number | null;
    /** maxBid - current (VIN Oracle). */
    room?: number | null;
  };
  /** The bid's own lines (the "How the bid is built" trail). */
  bid: {
    usable: boolean;
    resale: number | null;
    /** Lower quartile at the sale date (the cushion is measured to it). */
    resaleLow: number | null;
    landed: number | null;
    repair: number | null;
    contingency: number;
    margin: number | null;
    cushion: number | null;
    /** The holding cost IS in the bid only when the policy says so (default: not). */
    carryInBid: boolean;
    /** What the bid subtracts for holding when carryInBid (0 by default). */
    carrying: number | null;
    holding: {
      cost: number | null;
      months: number | null;
      rate: number;
      span: string | null;
      inBid: boolean;
      /** No holding time is known: "not estimated", never $0. */
      unknown: boolean;
    } | null;
    landedInfo: {
      records: number | null;
      destination: string | null;
      placeholder: boolean;
      /** Too few Georgia-bound records: the median of every destination. */
      allDestinations: boolean;
    };
    /** Why there is no bid (server prose). */
    blocking: string[];
    /** The server's own list of assumptions (English prose; technical fold). */
    assumptions: string[];
    resaleSource: string | null;
  };
  policy: {
    /** Fractions: profit share of resale, cost of money a year, risk factor. */
    margin: number;
    capital: number;
    buffer: number;
    /** Dollars on top of the repair estimate. */
    contingency: number;
  };
  resale: {
    ok: boolean;
    warming: boolean;
    reason: string | null;
    /** CANONICAL: the resale at the expected sale date (the figure the bid uses). */
    sale: {
      date: string;
      days: number;
      median: number;
      q25: number | null;
      ranges: Ranges | null;
      auctionDate: string | null;
      /** 'auction': counted from the car's own auction; 'as_of': no auction ahead, from today. */
      anchor: 'auction' | 'as_of' | null;
      /** Cars the median auction-to-sale gap was measured on, and the window's end. */
      n: number | null;
      windowEnd: string | null;
    } | null;
    /** Secondary: on arrival in Rustavi ("information only"). */
    arrival: { date: string; days: number; median: number; lo: number; hi: number; past: boolean } | null;
    /** Secondary: if it were sold today (the path's first point). */
    today: { date: string; median: number; lo: number; hi: number } | null;
    path: PathPoint[];
    level: Level;
    confidence: Confidence;
    /** Registry card id of the method that made it, e.g. 'resale.blend'. */
    champion: string | null;
    championApproach: string | null;
    isLeader: boolean;
    nextBest: { id: string; toldApart: boolean | null; diff: number | null } | null;
    tested: TestLine | null;
    unit: string | null;
    unitSales: number | null;
    /** The price formula's own figure at 6 months (shown beside ours, not used by the bid). */
    formula: { date: string; central: number | null; low: number | null; high: number | null;
               issued: boolean; flags: string[]; nSales: number | null } | null;
    data: { rows: number | null; first: string | null; through: string | null } | null;
  };
  timeToSell: {
    /** Months to sell once on the lot (the bid's own estimate), or null. */
    months: number | null;
    /** Never sells, of 100 (not in /api/vinprice; VIN Oracle may set it). */
    neverPct: number | null;
  };
  deal: {
    ok: boolean;
    /** Typical (median) profit if bought at the expected auction price. */
    typical: number | null;
    mean: number | null;
    q10: number | null;
    q90: number | null;
    /** Chance of any profit, a share. Withheld (null) when the deal is rough. */
    chance: number | null;
    /** The chance the server computed, kept for the technical fold even when withheld. */
    chanceRaw: number | null;
    rough: Reason[];
    level: Level;
    confidence: Confidence;
    repairKnown: boolean;
    auctionPrice: number | null;
    auctionForecast: number | null;
    bidFloor: number | null;
    bidKind: 'truth' | 'live' | 'after_sale_not_truth' | 'unknown' | null;
    afterHolding: { typical: number | null; mean: number | null; chance: number | null } | null;
    holdingCost: number | null;
    verdictCode: 'needs_repair' | 'profit' | 'marginal' | 'loss' | 'unknown';
    auctionVsMax: 'above' | 'below' | null;
    draws: number | null;
  };
  newPrice: {
    ok: boolean;
    warming: boolean;
    reason: string | null;
    median: number | null;
    ranges: Ranges | null;
    /** A dealer's listing price; whether it includes 18% VAT is not stated. */
    dealer: number | null;
    year: number | null;
    basis: 'model' | 'series' | 'make' | 'market' | null;
    extrapolated: boolean;
    listings: number | null;
    newListings: number | null;
    newestYear: number | null;
    make: string | null;
    champion: string | null;
    tested: TestLine | null;
    /** The test on held-out listings at 0-100 km. */
    testedNew: TestLine | null;
    level: Level;
    confidence: Confidence;
    data: { rows: number | null; first: string | null; through: string | null } | null;
  };
  auction: {
    ok: boolean;
    warming: boolean;
    reason: string | null;
    median: number | null;
    ranges: Ranges | null;
    provisional: boolean;
    champion: string | null;
    tested: TestLine | null;
    level: Level;
    confidence: Confidence;
    variant: 'retail' | 'noretail' | null;
    retailEstimate: number | null;
    current: { value: number; kind: 'truth' | 'live' | 'after_sale_not_truth' | 'unknown' | 'final';
               reason: string | null; readAt: string | null; saleAt: string | null;
               aboveForecast: boolean } | null;
    /** D13: the lot's sale day has passed, so there is no live bid on it. */
    saleOver?: boolean;
    learnedFrom: number | null;
    scored: number | null;
  };
  methods: { resale: MethodRow[]; new: MethodRow[]; auction: MethodRow[] };
  /** The price formula's statuses for this car (Logic 8). */
  statuses: { code: string; blocking: boolean; text: string; reason: string | null }[];
  /** Is the car inside the price formula's coverage? Our methods price it either way. */
  coverage: { covered: boolean | null; code: string | null; reason: string | null } | null;
  /** Changes made before pricing (fuel inferred, blank odometer dropped). */
  notes: Reason[];
  asof: { priced: string | null; data: string | null; central: string | null };
  /** Some methods are still being fitted after a restart: ask again in a few minutes. */
  warming: boolean;
  /** The server runs price code older than the files on disk. */
  codeStale: boolean;
  /**
   * Statistical mode only (priceMode.ts): who made each figure, how it scored, and the working.
   * Absent in the default mode, so nothing that reads a BuyView changes unless the reader switches.
   */
  stat?: StatInfo;
}

// ---- adapter ---------------------------------------------------------------------------------

export interface FromVinPriceOpts {
  /** The repair state the reader chose; 'unknown' = the "I don't know yet" box. */
  repairState?: 'given' | 'unknown' | 'missing';
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : String(v));

/**
 * D13: true when the lot's sale day (the first date that parses: Copart '07/20/2026 ...' or ISO
 * '2026-07-20...') is before today (UTC). A bid seen on such a lot is the price it was last seen
 * at, never a live bid.
 */
export function saleIsOver(...texts: (string | null | undefined)[]): boolean {
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  for (const s of texts) {
    if (!s) continue;
    let m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s);
    if (m) return Date.UTC(+m[3], +m[1] - 1, +m[2]) < today;
    m = /^\s*(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
    if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3]) < today;
  }
  return false;
}

function test(b: VpBacktest | null | undefined, provisional = false): TestLine | null {
  if (!b) return null;
  return { n: num(b.n), typicalMiss: num(b.mape), coverage80: num(b.cov80), crps: num(b.crps),
           rank: num(b.rank), provisional };
}

function ranges(r: { '50': [number, number]; '80': [number, number]; '90': [number, number] } | undefined | null): Ranges | null {
  if (!r || !r['80']) return null;
  return { r50: r['50'], r80: r['80'], r90: r['90'] };
}

const ACRONYM_MAKES = new Set(['BMW', 'GMC', 'MINI', 'VW', 'RAM', 'BYD', 'MG', 'DS']);
/** "TOYOTA" -> "Toyota", "BMW" stays. */
export function makeName(make: string | null | undefined): string {
  if (!make) return '';
  const up = make.toUpperCase();
  if (ACRONYM_MAKES.has(up)) return up;
  return up.split(/([ -])/).map((w) => (w.length > 1 ? w[0] + w.slice(1).toLowerCase() : w)).join('');
}

function rows(x: VpTarget | undefined, target: string): MethodRow[] {
  if (!x?.approaches) return [];
  const champ = x.champion?.approach ?? null;
  const lead = x.leader?.approach ?? null;
  return x.approaches.map((r: VpApproach) => {
    const priced = r.runs_here && r.median != null && !!r.ranges;
    const vs = r.backtest?.vs_leader ?? null;
    return {
      id: cardId(target, r.approach),
      approach: r.approach,
      family: r.family,
      runsHere: r.runs_here,
      price: priced ? r.median! : null,
      lo80: priced ? r.ranges!['80'][0] : null,
      hi80: priced ? r.ranges!['80'][1] : null,
      atSale: r.at_sale ? r.at_sale.median : r.at_arrival ? r.at_arrival.median : null,
      test: test(r.backtest, !!x.backtest?.provisional),
      vsChosen: vs ? { diff: num(vs.diff), lo: num(vs.lo), hi: num(vs.hi), separated: vs.separated } : null,
      chosen: r.approach === champ,
      isLeader: r.approach === lead,
      noPrice: priced ? null : !r.runs_here ? 'gpu'
        : r.approach.startsWith('myauto') ? 'needs_listing' : 'cannot_price',
    };
  });
}

/** Fact labels, English dictionary keys (CarAnswer translates them). */
/* i18n:keys */
export const FACT_LABEL: Record<string, string> = {
  make: 'Make and model',
  generation: 'Generation',
  year: 'Model year',
  mileage_km: 'Mileage',
  damage_primary: 'Damage',
  title: 'Title',
  sale_location: 'Auction yard',
  fuel: 'Fuel',
  drive: 'Drive',
  body: 'Body type',
  transmission: 'Gearbox',
  displacement: 'Engine, litres',
  cylinders: 'Cylinders',
  est_retail_usd: 'Copart’s retail estimate',
  sale_date: 'Auction date',
};
/* i18n:end */

const group3 = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** The facts table (spec 4.8), from the answer's provenance. */
function facts(r: VinPrice): Fact[] {
  const prov = r.provenance ?? {};
  const out: Fact[] = [];
  const push = (key: string, value: Words2 | null, extra: Partial<Fact> = {}) => {
    const p = prov[key];
    if (!value || !p) return;
    const tag = p.source ?? '';
    const [en, ka] = sourceWords(tag);
    out.push({ key, label: FACT_LABEL[key] ?? key, value, source: { en, ka }, sourceTag: tag,
               inferred: tag === 'inferred', via: tag === 'inferred' ? str(p.via) : null, ...extra });
  };
  const v = (k: string) => (prov[k] ? String(prov[k].value) : null);
  const same = (s: string | null): Words2 | null => (s == null ? null : { en: s, ka: s });

  const make = v('make'), model = v('model');
  if (make || model) {
    const s = `${makeName(make)} ${model ?? ''}`.trim();
    push(prov.make ? 'make' : 'model', { en: s, ka: s }, { key: 'make', label: FACT_LABEL.make, latin: true });
  }
  const gen = r.targets?.resale?.identity?.generation;
  if (gen && gen !== 'unknown') {
    const [en, ka] = sourceWords('inferred');
    out.push({ key: 'generation', label: FACT_LABEL.generation, value: { en: gen, ka: gen }, latin: true,
               source: { en, ka }, sourceTag: 'inferred', inferred: true, via: null });
  }
  push('year', same(v('year')));
  const km = num(prov.mileage_km?.value);
  if (km != null) push('mileage_km', same(`${group3(km)} km`));
  const dmg = damageWords(v('damage_primary'));
  if (dmg) push('damage_primary', { en: dmg.en, ka: dmg.ka }, { original: dmg.original });
  const ttl = titleWords(v('title'));
  if (ttl) push('title', { en: ttl.en, ka: ttl.ka }, { original: ttl.original });
  const loc = locationWords(v('sale_location'));
  if (loc) push('sale_location', { en: loc.en, ka: loc.ka }, { original: loc.original, latin: true });
  const fuelRaw = v('fuel'), fuelWord = fuelKey(fuelRaw);
  push('fuel', same(fuelWord), { original: fuelRaw !== fuelWord ? fuelRaw : null });
  for (const k of ['drive', 'body', 'transmission', 'displacement', 'cylinders']) push(k, same(v(k)));
  const retail = num(prov.est_retail_usd?.value);
  if (retail != null) push('est_retail_usd', same(`$${group3(retail)}`));
  push('sale_date', same(v('sale_date')), { latin: true });
  return out;
}

/**
 * /api/vinprice (or VIN Oracle's `prices.estimate`, the same library answer) -> BuyView.
 * Call only with `r.ok` true; a refused or unknown VIN is the page's to say.
 */
export function fromVinPrice(r: VinPrice, opts: FromVinPriceOpts = {}): BuyView {
  const res = r.targets?.resale;
  const nw = r.targets?.new;
  const au = r.targets?.auction;
  const b = r.max_bid;
  const d = r.deal;
  const c = b?.components;
  const ch = res?.champion ?? null;

  // ---- resale (canonical: at the expected sale date)
  const saleQ = ch?.at_sale ?? null;
  const sale = res?.sale && (saleQ || b?.resale_at_sale) ? {
    date: res.sale.date,
    days: res.sale.days,
    median: saleQ?.median ?? b!.resale_at_sale!.median,
    q25: saleQ?.q?.q25 ?? b?.resale_at_sale?.q25 ?? null,
    ranges: ranges(saleQ?.ranges),
    auctionDate: str(res.sale.auction_date),
    anchor: (res.sale.anchor?.basis ?? null) as 'auction' | 'as_of' | null,
    n: num(res.sale.n),
    windowEnd: str(res.sale.window_end),
  } : null;
  const arrival = res?.arrival && ch?.at_arrival ? {
    date: res.arrival.date, days: res.arrival.days, median: ch.at_arrival.median,
    lo: ch.at_arrival.ranges['80'][0], hi: ch.at_arrival.ranges['80'][1], past: !!res.arrival.past,
  } : null;
  const months = res?.path?.months ?? [];
  const pq = res?.path?.champion?.q ?? [];
  const path: PathPoint[] = months.map((m, i) => ({
    date: m, median: pq[i]?.[3], lo80: pq[i]?.[1], hi80: pq[i]?.[5], lo50: pq[i]?.[2], hi50: pq[i]?.[4],
  })).filter((p) => Number.isFinite(p.median));
  const today = ch ? { date: months[0] ?? r.as_of ?? '', median: ch.median,
                       lo: ch.ranges['80'][0], hi: ch.ranges['80'][1] } : null;
  const id = res?.identity;
  const resaleProvisional = !!res?.backtest?.provisional;
  const unitSales = num(id?.unit_sales);
  const resaleConf: Confidence = !ch ? fixed('untested', ['no_results']) : confidence({
    tested: ch.backtest?.n ?? null,
    typicalMiss: ch.backtest?.mape ?? null,
    coverage80: ch.backtest?.cov80 ?? null,
    provisional: resaleProvisional,
    hasResults: ch.backtest ? true : null,
    inModelList: id ? id.unit != null : null,
    // Priced from other models when the company never sold this one.
    basis: id && id.unit && unitSales === 0 ? 'make' : 'model',
    // Few sales of THIS model: the global test says little about it. The price formula's own
    // blocking thin_data status (too few recent sales, e.g. 3 in the last 6 months) says the same
    // even when the lifetime count is large, so it caps the resale at Rough too.
    signalTier: (unitSales != null && unitSales > 0 && unitSales < SOLID_MIN_TESTS)
      || (r.statuses ?? []).some((s) => s.blocking && s.code === 'thin_data') ? 'thin' : null,
  });
  const lead = res?.leader;
  const pe = res?.price_engine ?? r.price_engine;

  // ---- landed cost, holding, bid
  const placeholder = !!b?.landed_placeholder;
  const landedConf = placeholder ? fixed('rough', ['landed_placeholder'])
    : confidence({ tested: num(b?.landed_records), hasResults: b?.landed_records != null ? true : null });
  const holdUnknown = !!b?.holding && b.holding.months == null;
  const carryInBid = !!(b?.holding?.in_bid ?? b?.policy?.carry_in_bid);
  const roughCodes = (d?.rough ?? []).map((x) => x.code);
  const extra: ReasonCode[] = [];
  if (roughCodes.length) extra.push('rough_reason');
  if (placeholder) extra.push('landed_placeholder');
  // Only a holding cost the bid subtracts can make the bid optimistic.
  if (carryInBid && holdUnknown) extra.push('no_time_to_sell');
  const bidConf = combine([resaleConf, landedConf], extra);

  const repairState = opts.repairState ?? (r.repair?.value != null ? 'given' : 'missing');
  const usable = !!b?.usable && b.max_bid != null;
  const beforeRepairs = num(b?.before_repair);
  const breakEven = num(d?.break_even_repair);
  const kind: VerdictKind = !b || (!c && !usable) ? 'unknown'
    : usable ? 'bid'
    : r.repair?.value == null && repairState === 'unknown' && beforeRepairs != null && beforeRepairs > 0 ? 'before_repairs'
    : r.repair?.value == null && (beforeRepairs == null || beforeRepairs > 0) ? 'need_repair'
    : 'no_bid';

  // ---- deal
  const rough: Reason[] = (d?.rough ?? []).map((x) => ({ code: `rough.${x.code}`, text: x.text }));
  const auConf: Confidence = !au?.ok || !au.champion ? fixed('untested', ['no_results']) : confidence({
    tested: au.champion.backtest?.n ?? null,
    typicalMiss: au.champion.backtest?.mape ?? null,
    coverage80: au.champion.backtest?.cov80 ?? null,
    provisional: !!au.backtest?.provisional,
    hasResults: au.champion.backtest ? true : null,
  });
  // D13 belt and braces: a 'live' bid on a lot whose sale day has passed is not live; it is not
  // quoted and not counted against the limit (the server already drops it from the deal).
  const saleOver = saleIsOver(str(au?.current_bid?.sale_at), str(r.provenance?.sale_date?.value),
                              str(r.car?.sale_date));
  const rawBidKind = (d?.auction?.bid_kind ?? null) as BuyView['deal']['bidKind'];
  const bidKind = rawBidKind !== 'truth' && saleOver ? null : rawBidKind;
  const bidFloor = bidKind ? num(d?.auction?.bid_floor) : null;
  // The auction price the deal draws from: known after the sale ('truth') is solid. A bid already
  // seen is a real floor under it, so the figure is no worse than rough, but the forecast above
  // the floor still has no valid test (the reason says so). Otherwise the forecast's own level.
  const auctionPartConf: Confidence = bidKind === 'truth' ? fixed('solid')
    : bidFloor != null
      ? (auConf.level === 'solid' ? auConf : fixed('rough', auConf.reasons.includes('provisional_test') ? ['provisional_test'] : ['rough_reason']))
    : auConf;
  const dealConf = combine([resaleConf, auctionPartConf, landedConf], roughCodes.length ? ['rough_reason'] : []);
  const chanceRaw = num(d?.p_profit);
  // Never a probability beside "not reliable" (spec 5.3, 8.5): withheld when rough or untested.
  const chance = rough.length || dealConf.level === 'untested' ? null : chanceRaw;

  // A real bid on the lot: the final price after the sale ('truth') or the live bid ('live').
  const seenBid = bidKind === 'truth' || bidKind === 'live' ? bidFloor : null;

  // ---- verdict reasons (at most two; composed from codes so they translate)
  const reasons: Reason[] = [];
  if (sale) {
    reasons.push({ code: 'v.resale_at_sale', vars: { date: sale.date, v: sale.median } });
  }
  if (kind === 'before_repairs' && breakEven != null) {
    reasons.push({ code: 'v.repair_comes_off', vars: { r: breakEven } });
  } else if (kind === 'before_repairs') {
    reasons.push({ code: 'v.repair_comes_off_plain' });
  } else if (kind === 'need_repair') {
    reasons.push(beforeRepairs != null ? { code: 'v.before_repairs', vars: { v: beforeRepairs } }
                                       : { code: 'v.no_repair' });
  } else if (kind === 'no_bid') {
    reasons.push(beforeRepairs != null && beforeRepairs > 0 && r.repair?.value != null
      ? { code: 'v.repair_too_high', vars: { v: beforeRepairs, r: r.repair.value } }
      : { code: 'v.costs_exceed' });
  } else if (kind === 'unknown') {
    reasons.unshift({ code: 'v.no_resale' });
  } else if (rough.length) {
    reasons.push({ code: 'v.rough', vars: { n: rough.length } });
  } else if (carryInBid && holdUnknown) {
    reasons.push({ code: 'v.optimistic' });
  } else if (seenBid != null && usable) {
    // Only a bid actually seen on the lot is quoted. The auction FORECAST has no valid test yet
    // (the Auction row says "Not tested yet - go by the current bid"), so it is never stated
    // here as what the auction will clear at.
    const above = seenBid > b!.max_bid!;
    reasons.push({ code: bidKind === 'truth' ? (above ? 'v.sold_above' : 'v.sold_below')
                                             : (above ? 'v.bid_above' : 'v.bid_below'),
                   vars: { a: seenBid, m: b!.max_bid! } });
  } else if (placeholder) {
    reasons.push({ code: 'v.landed_placeholder' });
  }

  const listing = str(r.car?.source);
  const prov = r.provenance ?? {};
  const fs = facts(r);
  const counts = { listing: 0, ours: 0, you: 0 };
  for (const f of fs) {
    if (f.sourceTag === 'override') counts.you++;
    else if (f.inferred) counts.ours++;
    else counts.listing++;
  }
  const summary: Words2[] = [];
  const fuel = fuelKey(str(prov.fuel?.value ?? r.car?.fuel));
  if (fuel) summary.push({ en: fuel, ka: fuel });
  const dmg = damageWords(str(prov.damage_primary?.value));
  if (dmg) summary.push({ en: `${dmg.en} damage`, ka: `დაზიანება: ${dmg.ka}` }); // [native]
  const ttl = titleWords(str(prov.title?.value));
  if (ttl) summary.push({ en: ttl.en, ka: ttl.ka });

  const year = num(r.car?.year);
  const make = str(r.car?.make);
  const model = str(r.car?.model);
  const resolvedBy = r.resolution
    ? (!r.resolution.found ? 'not_found'
      : r.resolution.resolved_by === 'vin-oracle' ? 'live'
      : r.resolution.resolved_by ? 'saved_copy' : null)
    : null;

  const newConf: Confidence = !nw?.ok || !nw.champion ? fixed('untested', ['no_results']) : confidence({
    tested: nw.champion.backtest?.n ?? null,
    typicalMiss: nw.champion.backtest?.mape ?? null,
    coverage80: nw.champion.backtest?.cov80 ?? null,
    hasResults: nw.champion.backtest ? true : null,
    basis: nw.support?.basis ?? null,
    extrapolated: !!nw.support?.extrapolated,
  });
  const newChampTest = nw?.backtest_new_cars?.find((x) => x.approach === nw.champion?.approach);

  return {
    vin: str(r.car?.vin) ?? str(r.vin) ?? str(r.resolution?.vin),
    car: {
      title: [year, makeName(make), model].filter(Boolean).join(' ') || str(r.resolution?.vin) || '',
      make, model, year,
      unit: str(id?.unit),
      generation: id?.generation && id.generation !== 'unknown' ? id.generation : null,
      body: str(prov.body?.value ?? r.car?.body),
      summary,
      facts: fs,
      counts,
      listing,
      overrides: r.resolution?.overrides ?? [],
      resolvedBy,
    },
    repair: { value: num(r.repair?.value), state: r.repair?.value != null ? 'given' : repairState },
    verdict: {
      kind,
      maxBid: usable ? b!.max_bid : null,
      beforeRepairs,
      breakEvenRepair: breakEven,
      level: kind === 'unknown' ? resaleConf.level : bidConf.level,
      confidence: kind === 'unknown' ? resaleConf : bidConf,
      reasons: reasons.slice(0, 2),
    },
    bid: {
      usable,
      resale: num(c?.resale_central),
      resaleLow: num(c?.resale_low),
      landed: num(c?.landed_cost),
      repair: num(c?.repair),
      contingency: num(c?.repair_contingency) ?? num(b?.policy?.repair_contingency) ?? 0,
      margin: num(c?.margin),
      cushion: num(c?.risk_buffer),
      carryInBid,
      carrying: carryInBid ? (holdUnknown ? null : num(c?.carrying_cost)) : null,
      holding: b?.holding ? {
        cost: holdUnknown ? null : num(c?.holding_cost) ?? num(b.holding.cost),
        months: num(b.holding.months),
        rate: b.holding.rate,
        span: str(b.holding.span),
        inBid: carryInBid,
        unknown: holdUnknown,
      } : null,
      landedInfo: {
        records: num(b?.landed_records),
        destination: str(b?.landed_destination),
        placeholder,
        allDestinations: b?.landed_destination === 'all destinations',
      },
      blocking: b?.blocking ?? (b?.reason ? [b.reason] : []),
      assumptions: b?.assumptions ?? [],
      resaleSource: str(b?.resale_source),
    },
    policy: {
      margin: b?.policy?.margin_pct ?? 0.12,
      capital: b?.policy?.capital_rate ?? 0.18,
      buffer: b?.policy?.risk_factor ?? 1,
      contingency: b?.policy?.repair_contingency ?? 500,
    },
    resale: {
      ok: !!res?.ok && !!ch,
      warming: !!res?.warming,
      reason: str(res?.reason),
      sale,
      arrival,
      today,
      path,
      level: resaleConf.level,
      confidence: resaleConf,
      champion: ch ? cardId('resale', ch.approach) : null,
      championApproach: ch?.approach ?? null,
      isLeader: !!ch?.is_leader,
      nextBest: lead?.next ? { id: cardId('resale', lead.next), toldApart: lead.separated_from_next,
                               diff: num(lead.next_diff) } : null,
      tested: test(ch?.backtest, resaleProvisional),
      unit: str(id?.unit),
      unitSales,
      formula: pe ? { date: pe.date, central: pe.issued ? num(pe.central) : null,
                      low: pe.issued ? num(pe.low) : null, high: pe.issued ? num(pe.high) : null,
                      issued: pe.issued, flags: pe.flags ?? [], nSales: num(pe.n_unit_sales) } : null,
      data: res?.data ? { rows: num(res.data.rows), first: res.data.first, through: res.data.through } : null,
    },
    timeToSell: { months: num(b?.months_to_sell), neverPct: null },
    deal: {
      ok: !!d?.ok,
      typical: num(d?.profit_median),
      mean: num(d?.expected_profit),
      q10: num(d?.profit_q10),
      q90: num(d?.profit_q90),
      chance,
      chanceRaw,
      rough,
      level: dealConf.level,
      confidence: dealConf,
      repairKnown: !!d?.repair_known,
      auctionPrice: num(d?.auction?.median),
      auctionForecast: num(d?.auction?.forecast_median),
      bidFloor,
      bidKind,
      afterHolding: d && (num(d.holding_cost) ?? 0) > 0 ? {
        typical: num(d.profit_median_after_holding), mean: num(d.expected_profit_after_holding),
        chance: rough.length ? null : num(d.p_profit_after_holding),
      } : null,
      holdingCost: d?.holding && d.holding.months == null ? null : num(d?.holding_cost),
      verdictCode: d?.verdict?.code ?? 'unknown',
      auctionVsMax: d?.verdict?.auction_vs_max_bid ?? null,
      draws: num(d?.draws),
    },
    newPrice: {
      ok: !!nw?.ok && !!nw.champion,
      warming: !!nw?.warming,
      reason: str(nw?.reason),
      median: nw?.new_price ? nw.new_price.median_gross : num(nw?.champion?.median),
      ranges: ranges(nw?.new_price?.private?.ranges ?? nw?.champion?.ranges),
      dealer: num(nw?.new_price?.median_dealer),
      year: num(nw?.new_price?.year),
      basis: (nw?.support?.basis ?? null) as BuyView['newPrice']['basis'],
      extrapolated: !!nw?.support?.extrapolated,
      listings: num(nw?.support?.model_listings),
      newListings: num(nw?.support?.model_new_listings),
      newestYear: num(nw?.support?.model_newest_year),
      make,
      champion: nw?.champion ? cardId('new', nw.champion.approach) : null,
      tested: test(nw?.champion?.backtest),
      testedNew: newChampTest ? { n: newChampTest.n, typicalMiss: newChampTest.mape, coverage80: newChampTest.cov80,
                                  crps: newChampTest.crps, rank: null, provisional: false } : null,
      level: newConf.level,
      confidence: newConf,
      data: nw?.data ? { rows: num(nw.data.rows), first: nw.data.first, through: nw.data.through } : null,
    },
    auction: {
      ok: !!au?.ok && !!au.champion,
      warming: !!au?.warming,
      reason: str(au?.reason),
      median: num(au?.champion?.median),
      ranges: ranges(au?.champion?.ranges),
      provisional: !!au?.backtest?.provisional,
      champion: au?.champion ? cardId('auction', au.champion.approach) : null,
      tested: test(au?.champion?.backtest, !!au?.backtest?.provisional),
      level: auConf.level,
      confidence: auConf,
      variant: au?.variant ?? null,
      retailEstimate: num(au?.retail_estimate),
      current: au?.current_bid && au.current_bid.value != null ? {
        value: au.current_bid.value, kind: au.current_bid.kind, reason: au.current_bid.reason,
        readAt: au.current_bid.read_at, saleAt: au.current_bid.sale_at,
        aboveForecast: !!au.current_bid.above_forecast_median,
      } : null,
      saleOver,
      learnedFrom: num(au?.truth?.rows ?? au?.data?.rows),
      scored: num(au?.truth?.scored ?? au?.backtest?.provisional?.scored),
    },
    methods: { resale: rows(res, 'resale'), new: rows(nw, 'new'), auction: rows(au, 'auction') },
    statuses: (r.statuses ?? []).map((s) => ({ code: s.code, blocking: s.blocking, text: s.text, reason: s.reason })),
    coverage: r.price_engine_coverage ? { covered: r.price_engine_coverage.covered,
                                          code: r.price_engine_coverage.code,
                                          reason: r.price_engine_coverage.reason } : null,
    notes: (r.notes ?? []).map((n) => ({ code: `note.${n.code}`, text: n.text,
                                         vars: { value: String(n.value ?? ''), km: String(n.value_km ?? '') } })),
    asof: { priced: str(r.as_of), data: str(r.inputs?.derived), central: str(r.inputs?.central) },
    warming: !!r.warming,
    codeStale: !!r.code?.stale,
  };
}

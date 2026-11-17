import { activeLang } from '../kit/i18n';
import { getJson } from '../kit/http';
import { memoRequest } from '../kit/memo';
import { plainNamesDeep } from '../kit/explain/plainNames';
import type { PendingInfo } from '../kit/http';
import { toGatewayUrl } from '../kit/apiBase';
import { KEYS, storageGet } from '../kit/storage';
import type {
  CardFull, GlossaryResponse, Health, ModelsResponse, RegistrySource,
} from '../kit/explain/types';

export interface Meta {
  snapshot: string; asof: string; coverage_start: string;
  grains: string[]; segments: string[]; approaches: string[];
  /** Which supply modes were back-tested, per grain. A pair absent here has no cells. */
  supply_by_grain?: Record<string, string[]>;
  /** Grains carrying a rescored AI-vs-statistical comparison. Empty means no AI results. */
  ai_grains?: string[];
  origins: string[]; horizon: number;
}
export interface Replay {
  origin: string; approach: string; grain: string; key: string; supply: string;
  history: { month: string[]; sold: number[] };
  forecast: {
    month: string[]; median: number[]; q10: number[]; q25: number[];
    q75: number[]; q90: number[]; actual: number[]; available: number[];
    /** Absent from runs written before the column existed. */
    listed?: number[];
  };
  paths?: number[][];
  scores: { crps: number; mase: number; wape: number };
  trend: { p_rising: number; actual_direction: number; total_forecast: number; total_actual: number };
}
export interface Row {
  approach: string; mase: number; crps: number; wape: number; buy: number;
  cov50: number; cov80: number; cashflow: number; brier: number | null; dir_hit: number | null;
}
export interface Series {
  month: string[]; value: (number | null)[]; state: string[];
  s_up?: number[]; s_down?: number[];
  h_alert?: number; h_confirm?: number; k: number;
}
export interface Regime {
  known_break: string;
  funnel_rate: Series;
  sell_through: Series;
}

/**
 * Published as a static artifact, there is no API to call — and an artifact
 * cannot fetch anyway. The same frozen snapshot the API would have served is
 * baked into a script that sets `window.__DEMO_DATA__`, so the app runs
 * identically with or without a backend.
 */
declare global { interface Window { __DEMO_DATA__?: any } }

const baked = () => (typeof window !== 'undefined' ? window.__DEMO_DATA__ : undefined);

function fromBaked<T>(path: string): T {
  const d = baked();
  const [route, qs] = path.replace('/api/', '').split('?');
  const q = new URLSearchParams(qs ?? '');
  if (route === 'meta') return d.meta as T;
  if (route === 'regime') return d.regime as T;
  // The registry: WP7 bakes /api/models?cards=true as `models` and /api/glossary as
  // `glossary`. An older bake without them says so instead of failing silently.
  if (route === 'models') {
    if (!d.models) throw new Error('The method descriptions are not in this saved copy.');
    return d.models as T;
  }
  if (route.startsWith('models/')) {
    const id = decodeURIComponent(route.slice('models/'.length));
    const hit = d.models?.cards?.find((c: { id: string }) => c.id === id);
    if (!hit) throw new Error(`The description of ${id} is not in this saved copy.`);
    return hit as T;
  }
  if (route === 'glossary') {
    if (!d.glossary) throw new Error('The glossary is not in this saved copy.');
    return d.glossary as T;
  }
  if (route === 'health') {
    return (d.health ?? { ok: true, snapshot: d.meta?.snapshot,
                          narrator: { available: false, reason: 'saved copy' } }) as T;
  }
  if (route === 'forward') {
    const k = `${q.get('grain') ?? 'market'}|${q.get('key') ?? 'all'}`;
    const hit = d.forward?.[k];
    if (!hit) throw new Error('The live forecast is not in this saved copy: it needs the live API.');
    return hit as T;
  }
  const grain = q.get('grain') ?? 'market';
  const supply = q.get('supply') ?? 'actual';
  // Grains come from the baked meta, never from a literal here. Hardcoding
  // ['market','segment'] claimed a level the export may not carry, which is the
  // same mistake that put a raw 404 on the unit screen: an availability claim
  // that is not derived from the data it describes.
  if (route === 'targets') return (d.targets ?? {
    volume: { available: true, grains: d.meta?.grains ?? ['market'] },
    price: { available: false, units: 0, horizon_months: 6 },
    duration: { available: false, note: '' },
  }) as T;
  if (route === 'leaderboard') return d.leaderboard[`${grain}|${supply}`] as T;
  if (route === 'horizon') return d.horizon[`${grain}|${supply}`] as T;
  if (route === 'explain') {
    const k = [q.get('origin'), grain, q.get('key') ?? 'all', supply, q.get('approach')].join('|');
    const hit = d.explain?.[k];
    if (!hit) throw new Error(`no explanation for ${k}`);
    return hit as T;
  }
  if (route === 'replay') {
    const k = [q.get('origin'), grain, q.get('key') ?? 'all', supply, q.get('approach')].join('|');
    const hit = d.replay[k];
    if (!hit) throw new Error(`no replay for ${k}`);
    return hit as T;
  }
  // The static export bakes the volume half only (meta, regime, leaderboard,
  // horizon, replay). Say that, rather than naming an internal route the
  // reader has no way to act on.
  throw new Error(
    `This view needs the live API — the published snapshot carries the volume ` +
    `replays only, not /${route}.`);
}

/**
 * The language the API should compose its sentences in.
 *
 * Some prose is assembled in Python — the price chain's per-step explanation,
 * the duration gauge, the reason a bid was refused — and it carries its own
 * numbers, so no dictionary in the browser can key it. The server takes a
 * `lang` instead. Read from storage rather than passed down through every
 * component: these are data calls, and threading a UI concern through each one
 * would touch every caller to no benefit.
 */
function apiLang(): string {
  // The provider records its choice synchronously (shared/i18n activeLang), so this is
  // right even on the fetch a language switch triggers. Storage is the fallback for
  // code that runs before any provider mounted.
  if (activeLang() === 'ka') return 'ka';
  return storageGet(KEYS.lang) === 'ka' ? 'ka' : 'en';
}

/**
 * Append `lang` to a query the server translates. A `lang` the caller passes
 * wins: a page that refetches when the language changes runs its effect
 * before the language provider has written the new choice to storage, so
 * storage still holds the old one at that moment.
 */
function withLang(q: Record<string, string>): Record<string, string> {
  return { lang: apiLang(), ...q };
}

/*
 * The Lab's routes keep the names this file has always used (`/api/vinprice`), and every
 * request goes through the kit's http, which sends the session cookie and the CSRF header,
 * classifies the answer (401, 403, busy, 202 ...) and, through `toGatewayUrl`, calls the
 * gateway form of the route (`/api/m/lab/vinprice`, `/api/m/models`, `/api/m/glossary`).
 * A 202 (a price being prepared) is followed here until it has a result; a screen that wants
 * to SHOW the wait passes the hooks of useApi to getSig.
 */
async function get<T>(path: string): Promise<T> {
  if (baked()) return fromBaked<T>(path);
  return getJson<T>(toGatewayUrl(path));
}

/** Same as get(), with an abort signal and the 15 s timeout (for useApi callers); `hooks` report a 202 or a busy wait. */
async function getSig<T>(path: string, signal?: AbortSignal, timeoutMs?: number,
                         hooks?: { onPending?: (p: PendingInfo) => void; onBusy?: (b: { waitS: number; attempt: number }) => void }): Promise<T> {
  if (baked()) return fromBaked<T>(path);
  return getJson<T>(toGatewayUrl(path), { signal, timeoutMs, ...hooks });
}

export interface Step { label: string; value: number; unit: string; sentence: string }
export interface Explanation {
  approach: string; target: string; key: string; origin: string;
  signal?: 'strong' | 'thin' | 'insufficient';
  steps: Step[];
  drivers: { feature: string; contribution: number; direction: string }[];
  caveats: string[]; confidence: string;
}
export interface Flags {
  codes: string[]; blocked: boolean;
  messages: Record<string, string>; detail: Record<string, unknown>;
}
export interface ChainComponent {
  name: string; multiplier: number; effect_pct: number;
  sentence: string; payload: Record<string, unknown>;
}
export interface Chain {
  issued: boolean; blocked_reason: string | null;
  base: number | null; central: number | null; lo: number | null; hi: number | null;
  base_window: { n: number; mileage: number | null; year: number | null };
  components: ChainComponent[]; flags: Flags;
}
export interface Gauge {
  unit: string | null; asof: string;
  unit_median_days: number | null; market_median_days: number | null;
  share_never_sold: number | null; long_wait_sale_chance: number | null;
  ask_vs_final_gap: number | null; unit_rows: number; market_rows: number;
  sentences: string[];
}
export interface Pressure {
  unit: string; asof: string; pressure_share: number | null;
  buy_6m: number; buy_norm: number; buy_norm_count: number;
  inflow_ratio: number | null; inflow_3m: number; inflow_norm_count: number;
  flags: Flags; sentence: string;
}
export interface PriceResult {
  unit: string; year: number; mileage: number; asof: string;
  issued?: boolean; reason?: string; chain?: Chain;
  forecast: { central: number; lo: number; hi: number; base: number; adjusted: number };
  coefficients: {
    mileage_pct_per_10k: number; year_pct: number;
    depreciation_pct_yr: number; residual_sd_pct: number; fitted_on_sales: number;
  };
  explanation: Explanation;
}
export interface PriceUnit {
  unit: string; sales: number; median_price: number; last_sale: string;
  /** The body type this model belongs to. A fact about the car, not a choice. */
  segment: string | null;
}
export interface Targets {
  volume: { available: boolean; grains: string[] };
  price: { available: boolean; units: number; horizon_months: number };
  duration: { available: boolean; note: string };
}

export interface Duration {
  scope: string; tenure_months: number; asof: string;
  p_sold_by: number[]; p_withdrawn_by: number[]; p_still_listed: number[];
  median_months_to_sell: number | null; p_sells_within_3: number;
  p_never_sells: number; expected_months_given_sale: number | null;
  n_at_risk: number;
  hazard_by_tenure: { sold: number[]; withdrawn: number[]; tenure_edges: number[] };
}
/**
 * Two shapes share this route. A priced bid carries the full breakdown; a bid
 * the engine refused to form carries only `usable: false` and why — either a
 * `blocking` list from the bid policy or a `reason` from the price chain that
 * never issued. Everything past `usable` is therefore optional, so the UI is
 * forced to handle the refusal rather than reading through it.
 */
export interface MaxBid {
  max_bid: number | null; usable: boolean;
  components?: {
    resale_central: number; resale_low: number; landed_cost: number;
    repair: number | null; carrying_cost: number; margin: number; risk_buffer: number;
    // Since 2026-10-19 (the price engine's formula): repair carries a contingency, and the
    // holding cost is shown beside the bid; carrying_cost is what the bid subtracts (0 by default).
    repair_contingency?: number; holding_cost?: number;
  };
  holding?: { cost: number; months: number | null; span: string | null; rate: number;
             in_bid: boolean; note: string };
  landed?: { source: string; destination: string | null; records: number;
            destination_records: number; min_destination_records: number; placeholder: boolean };
  months_to_sell?: number | null; assumptions?: string[]; blocking?: string[];
  reason?: string;
  unit: string; year: number; mileage: number; asof: string;
  explanation?: Explanation; price_explanation?: Explanation;
}

export interface Narration {
  available: boolean; reason?: string; text?: string; model?: string;
  explanation: Explanation;
}

/** One forecasting method, and what is actually true about it on this machine. */
export interface ModelInfo {
  name: string;
  family: 'baseline' | 'statistical' | 'ml' | 'neural' | 'foundation' | 'llm';
  requires: string;
  /** Present in this process's registry. */
  registered: boolean;
  /** Its dependency is importable. `null` when that cannot be determined. */
  installed: boolean | null;
  /** There are scored results for it in the loaded snapshot. */
  has_results: boolean;
  /** Set when it answered with a fallback rather than with itself. */
  degraded: string | null;
}
/**
 * /api/models. The original keys (models, families) as ModelGuide reads them, plus the
 * registry the explanation layer uses (cards_index, vocabulary; `cards` with ?cards=true).
 */
export interface ModelCatalogue extends Omit<ModelsResponse, 'models'> { models: ModelInfo[]; families: string[] }

/** One unit tested by the emerging-trend scan, with everything the tests found. */
export interface EmergingSignal {
  unit: string;
  asof: string;
  kind: 'first_seen' | 'new_generation' | 'returning' | 'established';
  /** False when the generation map does not cover this model at all. */
  mapped: boolean;
  /** "map" or "model year" — where `kind` came from. */
  inferred_from: string;
  segment: string | null;
  band: string | null;
  /** Lifetime, over everything before the as-of date. */
  n_listings: number;
  n_sold: number;
  n_open: number;
  /** The same counts inside the window the test actually uses. */
  n_listings_window: number;
  n_sold_window: number;
  /** Car-months of exposure behind the expected figure. */
  exposure_months: number;
  /** 95% interval on the sold-vs-expected ratio. */
  ci_low: number | null;
  ci_high: number | null;
  /** Sales seen. */
  observed: number;
  /** Sales the reference class predicts over the same time at risk. */
  expected: number;
  ratio: number | null;
  p_speed: number | null;
  /** After the false-discovery correction. This is the one to threshold on. */
  q_speed: number | null;
  ref_class: string;
  ref_exposure: number;
  discount: number | null;
  ref_discount: number | null;
  p_price: number | null;
  cheap: boolean | null;
  pipeline_n: number;
  pipeline_ratio: number | null;
  growth: number | null;
  stage: number;
  sellers: number;
  top_seller_share: number | null;
  flagged: boolean;
  /** Why this looks like a trend. */
  supports: string[];
  /** Why it might not be. Kept separate so neither list reads as the other. */
  caveats: string[];
}

export interface EmergingSetting {
  name: string; q: number;
  /** "bh" corrects for how many models were checked; "none" does not. */
  correction: 'bh' | 'none';
  min_sold: number; min_listings: number;
  min_ratio: number; persistence: number; require_price: boolean;
}

/** What a replay of this detector over past months actually showed. */
export interface EmergingTrackRecord {
  measured_on: string; snapshot: string; months: number;
  tests: number; flags: number; expected_from_chance: number;
  flag_precision: number | null;
  premise_n: number; premise_spearman: number; premise_p: number;
  growth_fastest_third: number; growth_slowest_third: number;
}

export interface EmergingScan {
  asof: string;
  setting: string;
  q: number;
  correction: 'bh' | 'none';
  tested: number;
  flagged: number;
  /** How many of `flagged` should be noise. Never show one without the other. */
  expected_false: number;
  signals: EmergingSignal[];
  settings: Record<string, EmergingSetting>;
  kinds: string[];
  track_record: EmergingTrackRecord;
}

export interface EmergingCell {
  setting: string; correction: 'bh' | 'none';
  tested: number; flagged: number; expected_false: number; units: string[];
}
export interface EmergingMatrix {
  asof: string;
  rows: { kind: string; cells: EmergingCell[] }[];
  settings: string[];
}

/** Days-to-sell against asking price, for one car. */
export interface PriceTime {
  unit: string; scope: string;
  n_spell_months: number; n_sold: number;
  reference_price: number; year: number; mileage_km: number;
  prices: number[]; asking_prices: number[];
  median_days: (number | null)[]; p_sold_90d: number[];
  mileage_effect: number; age_effect: number;
  slope: {
    beta: number; se: number; p: number;
    n_changes: number; n_cars: number; n_cuts: number; n_raises: number;
    base_rate: number; significant: boolean;
  };
}

/** How far the AI leaderboard's order can be trusted (from the outcomes analysis). */
export interface AiEvidence {
  tag: string; n_keys: number | null; origins: number;
  leader: string; leader_family: string | null;
  indistinguishable: string[]; clearly_behind: string[];
  leader_vs_last_value: { rel: number | null; rel_lo: number | null; rel_hi: number | null; level: number | null };
  excluded_blank_cells: number | null;
}

// ---- price by VIN (/api/vinprice*). Every price is quantiles in USD; every
// approach carries its backtest beside its number for this car.
export type VpQKey = 'q05' | 'q10' | 'q25' | 'q50' | 'q75' | 'q90' | 'q95';
export interface VpPrice {
  median: number; q: Record<VpQKey, number>;
  ranges: Record<'50' | '80' | '90', [number, number]>;
}
/** A paired difference against the leader or baseline; no interval under 3 time blocks. */
export interface VpCI {
  diff: number | null; lo: number | null; hi: number | null;
  separated: boolean | null; n_blocks: number | null; note?: string | null;
}
export interface VpBacktest {
  rank: number; crps: number; mape: number; mdape: number; bias: number;
  cov50: number; cov80: number; cov90: number; n: number;
  vs_leader: VpCI | null; vs_baseline: VpCI | null;
}
export interface VpApproach extends Partial<VpPrice> {
  approach: string; family: string; runs_here: boolean; applicable?: boolean;
  note?: string; backtest: VpBacktest | null; at_arrival?: VpPrice; at_sale?: VpPrice;
  cache?: string; fit_s?: number;
}
export interface VpChampion extends VpPrice {
  approach: string; family: string; why: string; is_leader: boolean;
  at_arrival?: VpPrice; at_sale?: VpPrice; backtest: VpBacktest | null;
  /** Statistical mode only: 'engine' (the price formula), 'fallback' (the price regression), 'best_statistical'. */
  role?: string; fallback?: VpStatFallback | null;
}
export interface VpLeader {
  approach: string; family: string; crps: number; runs_here: boolean;
  n_blocks: number | null; next: string | null; next_diff: number | null;
  next_lo: number | null; next_hi: number | null; separated_from_next: boolean | null;
  not_separated: string[]; separated: string[]; note?: string | null;
}
export interface VpPathLine { approach: string; q: number[][]; median: number[] }
export interface VpLag {
  days: number; months: number; n: number; window_end: string | null; source: string;
  definition?: string; measured?: boolean; date: string; role?: string;
  /** The auction day the date is counted from (the car's own, or as_of when it has none ahead). */
  auction_date?: string; days_from_as_of?: number;
  anchor?: VpSaleAnchorInfo;
  trim?: { max_days: number; n_all: number; n_negative: number; n_over_max: number;
          median_untrimmed: number; note: string };
}
export interface VpSaleAnchorInfo { basis: 'auction' | 'as_of'; text: string; source: string | null }

export interface VpPriceEngine {
  label: string; approach: string; source: string; horizon_months: number; date: string;
  reference_date?: string;
  unit: string | null; issued: boolean; flags: string[]; n_unit_sales?: number;
  central?: number; low?: number; high?: number; range?: string; sigma_pct?: number;
  reason?: string;
}
/** A price-engine status (Logic 8) for this car. A blocking one means the engine gives no number. */
export interface VpStatus {
  code: string; blocking: boolean; text: string; reason: string | null;
  detail?: Record<string, unknown> | null; source: string;
}
/** One side of the new price: a private seller (no_vat) or a dealer (unknown VAT basis). */
export interface VpNewSide extends VpPrice { vat_status: string; label: string }
export interface VpTarget {
  target: 'resale' | 'new' | 'auction'; ok: boolean; reason?: string;
  /** True while this target's models are being fitted in the background. */
  warming?: boolean;
  data?: { rows: number; trained_on: number; first: string | null; through: string | null;
           trained_through: string | null };
  backtest?: { computed_at: string; rows: number; splits: number; ci_block: string;
               scored_per_approach: number | null; approaches: number;
               // Set when the auction has no valid test and these scores are on bids
               // read while their sale was running (estimate.read_board).
               provisional?: { note: string | null; scored: number | null;
                              rows_with_provisional: number | null } | null;
               note?: string | null } | null;
  approaches?: VpApproach[]; champion?: VpChampion | null; leader?: VpLeader | null;
  baseline?: { approach: string; crps: number | null; leader_vs_baseline: VpCI | null } | null;
  identity?: { unit: string | null; generation: string; make: string; model: string;
               fuel: string; drive: string; customs: string; unit_sales: number;
               engine_fits_unit: boolean };
  path?: { months: string[]; champion?: VpPathLine; engine?: VpPathLine;
           engine_is_hedonic_fallback: boolean };
  arrival?: { days: number; months: number; n: number; window_end: string; source: string;
              date: string; auction_date?: string; past?: boolean; anchor?: VpSaleAnchorInfo };
  /** The expected sale date: auction + the measured median auction-to-sale time. The bid and the deal price the resale here. */
  sale?: VpLag;
  /** The price engine's own figure, beside the champion (labelled as the price-engine formula). */
  price_engine?: VpPriceEngine;
  // median_gross = median_private: a private seller, no VAT. median_dealer: the model at
  // is_dealer=1, whose VAT basis the listings do not state (dealer.vat_status "unknown").
  new_price?: { year: number; mileage_km: number; customs: string; vat_status: string;
                median_gross: number; median_ex_vat: number; median_private: number;
                median_dealer: number; dealer_vat_basis: string;
                private: VpNewSide; dealer: VpNewSide };
  support?: { basis: string; model_seen_in_train: boolean; model_listings: number;
              model_new_listings: number; series_listings: number; make_listings: number;
              model_newest_year?: number | null; extrapolated?: boolean;
              extrapolated_why?: string[] } | null;
  backtest_new_cars?: { approach: string; family: string; crps: number; mape: number;
                        cov80: number; n: number }[] | null;
  variant?: 'retail' | 'noretail'; retail_estimate?: number | null; source_lot?: string | null;
  /** The last Copart bid on this VIN, and whether it was read before or after the sale. */
  current_bid?: { value: number | null; kind: 'truth' | 'live' | 'after_sale_not_truth' | 'unknown' | 'final';
                  reason: string | null; read_at: string | null; sale_at: string | null;
                  above_forecast_median?: boolean } | null;
  truth?: { rows: number | null; scored: number | null; splits: number; proxy: string;
            provisional?: boolean };
}
export interface VpProv { value: string | number; source: string; via: string }
export interface VpResolution {
  vin: string | null; found: boolean; resolved_by: string | null; is_car: boolean;
  not_a_car_reason: string | null; sources_seen: string[]; overrides: string[]; notes: string[];
  /** Why the car is not priced (not a car, or no model), or null. */
  refused?: string | null;
}
export interface VpDeal {
  ok: boolean; repair_known?: boolean;
  resale_at_arrival?: { mean: number; median: number; from: string };
  /** median is after the floor at a bid already seen; forecast_median is the model's. */
  auction?: { mean: number; median: number; from: string; forecast_median?: number;
             bid_floor?: number | null;
             bid_kind?: 'truth' | 'live' | 'after_sale_not_truth' | 'unknown' | null };
  /** The resale the profit is drawn from (the expected sale date); at arrival is information only. */
  resale_basis?: 'sale' | 'arrival' | 'as_of';
  resale_at_sale?: { mean: number; median: number; from: string; date: string; days: number } | null;
  repair_contingency?: number; holding_cost?: number;
  holding?: { cost: number; months: number | null; span: string | null; rate: number;
             in_bid: boolean; note: string } | null;
  expected_profit_after_holding?: number; profit_median_after_holding?: number;
  p_profit_after_holding?: number; formula?: string;
  landed_cost?: number; repair?: number | null; expected_profit?: number;
  profit_q10?: number; profit_median?: number; profit_q90?: number; p_profit?: number;
  break_even_repair?: number | null; draws?: number; assumption?: string;
  /** What makes this deal a rough figure (no sales of the model, no mileage...). */
  rough?: { code: string; text: string }[];
  verdict: { code: 'needs_repair' | 'profit' | 'marginal' | 'loss' | 'unknown';
             sentence: string; auction_vs_max_bid?: 'above' | 'below' | null };
}
export interface VinPrice {
  ok: boolean; reason?: string; vin?: string; as_of?: string;
  inputs?: { derived: string; central: string };
  car?: Record<string, string | number | null>;
  provenance?: Record<string, VpProv>; resolution?: VpResolution;
  targets?: Partial<Record<'resale' | 'new' | 'auction', VpTarget>>;
  repair?: { value: number | null; source: string | null };
  max_bid?: Omit<MaxBid, 'unit' | 'year' | 'mileage' | 'asof'> & {
    before_repair?: number; resale_source?: string; landed_unit?: string | null;
    landed_records?: number; landed_placeholder?: boolean; landed_destination?: string | null;
    resale_basis?: 'sale' | 'arrival' | 'as_of';
    resale_at_sale?: { date: string; days: number; median: number; q25: number;
                      auction_date?: string; anchor?: 'auction' | 'as_of' } | null;
    resale_at_arrival?: { date: string; days: number; median: number; q25: number; role: string } | null;
    policy?: { capital_rate: number; margin_pct: number; risk_factor: number;
              repair_contingency?: number; carry_in_bid?: boolean; destination?: string | null;
              margin_note?: string; capital_note?: string } };
  deal?: VpDeal;
  /** The price engine's own figure for this car (D1) and its Logic 8 statuses (D8). */
  price_engine?: VpPriceEngine;
  statuses?: VpStatus[];
  /** The auction day the resale's sale date is counted from (D2). */
  sale_anchor?: VpSaleAnchorInfo & { date: string; auction_date: string | null };
  price_engine_coverage?: { covered: boolean | null; code: string | null; still_priced: boolean;
                            headline: string; reason: string | null; text?: string | null };
  caveats?: { code: string; text: string; [k: string]: unknown }[];
  timing_s?: Record<string, number>;
  /** Changes made to the car before pricing (a blank odometer dropped, a fuel inferred). */
  notes?: { code: string; text: string; [k: string]: unknown }[];
  /** True while some target is still being fitted in the background. */
  warming?: boolean;
  code?: { loaded: string; on_disk: string; stale: boolean };
  /** Statistical mode (2026-10-26): the same car from statistical methods only, with the math. */
  statistical?: VpStatistical;
}

// ---- statistical mode (demandlab.vinprice.statistical). The same shapes as the default answer
// (targets, max_bid, deal, caveats), plus who made each figure, how it scored, and the working.
export interface VpStatFallback {
  code: string; reason: string | null; detail?: Record<string, unknown> | null; source?: string;
}
export interface VpAcceptanceGrid {
  cells: number; typical_error_pct: number; in_range_pct: number; big_miss_pct: number; origins_passing?: number;
}
export interface VpAcceptancePerCar {
  cars: number; typical_error_pct: number; in_50_pct?: number | null; crps_usd: number; in_80_pct?: number | null;
}
export interface VpStatAccuracy {
  source: 'backtest' | 'none'; computed_at?: string | null; provisional?: boolean; of?: number; splits?: number;
  rank?: number | null; crps?: number | null; mape?: number | null; mdape?: number | null; cov80?: number | null;
  n?: number | null; missing?: string; note?: string;
  acceptance?: { date: string; grid: VpAcceptanceGrid; per_car: VpAcceptancePerCar; source: string;
                 targets: Record<string, number> };
}
export interface VpStatMethod {
  approach: string | null; family?: string; role?: string; reason?: string | null;
  fallback?: VpStatFallback | null; accuracy?: VpStatAccuracy; formula?: string[] | null;
}
export interface VpChainMath {
  unit: string;
  fit: { n: number; months: number; first: string | null; last: string | null; b1_pct: number; b2_pct: number;
         dep_pct: number; sigma_pct: number };
  base: { from: string | null; to: string | null; n: number | null; mileage: number; year: number; s1: number };
  car: { mileage: number; year: number };
  s2: { delta_km: number; delta_year: number; km_pct: number; year_pct: number; multiplier: number;
        value_raw: number; value: number; floor: number | null; floor_applied: boolean; extrapolation?: string[] };
  s3: { h_months: number; dep_pct_year: number; multiplier: number; over_pct: number; value: number };
  range: { z: number; sigma_pct: number; lo: number; hi: number };
}
export interface VpEngineMath {
  kind: 'engine'; approach: 'engine'; sale: VpChainMath; reference_6m: VpChainMath; sale_date: string | null;
  figure: number | null; q25: number | null; matches_figure: boolean;
}
export interface VpHedonicTerm {
  term: string; kind: 'number' | 'level'; log: number; pct: number; level?: string; seen?: boolean;
  years?: number; km?: number; imputed?: boolean; months?: number;
}
export interface VpHedonicMath {
  kind: 'hedonic'; approach: 'hedonic'; intercept_log: number; base_level: number; terms: VpHedonicTerm[];
  log_sum: number; check_log: number; exp_log_sum: number;
  calibration: { band: number; band_months: string; source: string; median_shift_log: number };
  median: number; q10: number; q25: number; q90: number; window_months: number; alpha: number;
  origin: string | null; date: string | null; figure: number | null; matches_figure: boolean;
  fallback?: VpStatFallback | null;
}
export interface VpSummaryMath {
  kind: 'summary'; approach: string; formula: string[] | null; inputs: Record<string, string | number | boolean | null>;
  median: number | null; ranges?: Record<'50' | '80' | '90', [number, number]> | null; variant?: string | null;
}
export interface VpTimeToSellMath {
  unit: string; ok: boolean; reason?: string; fit_months?: number; window?: { from: string | null; to: string | null };
  spell_months?: number; sold?: number; withdrawn?: number; prior?: number; anchor_months?: number;
  h_sold?: number[]; h_withdrawn?: number[]; p_sold_by?: number[]; p_never_sells?: number;
  median_months?: number | null; expected_months_given_sale?: number | null; value?: number | null;
  slope?: { beta?: number; se?: number; p?: number; n_changes?: number; n_cars?: number; n_cuts?: number;
            n_raises?: number; base_rate?: number; cut_10_pct?: { from: number; to: number }; error?: string };
}
export interface VpMaxBidMath {
  lines: { line: string; sign: '+' | '-' | '='; value: number | null }[]; resale_low: number | null;
  before_repair: number | null; margin_pct: number | null; risk_factor: number | null; usable: boolean;
  formula: string[];
}
export interface VpDealMath {
  resale: number | null; auction: number | null; auction_forecast: number | null; bid_floor: number | null;
  landed: number | null; repair: number | null; contingency: number | null; typical: number | null;
  q10: number | null; q90: number | null; p_profit: number | null; draws: number | null; verdict: string | null;
  formula: string[];
}
export type VpStatFigure = 'resale' | 'new' | 'auction' | 'time_to_sell' | 'max_bid' | 'deal';
export interface VpStatistical {
  ok: boolean; mode?: 'statistical'; reason?: string; resale_ok?: boolean; families?: string[];
  acceptance_date?: string;
  targets?: Partial<Record<'resale' | 'new' | 'auction', VpTarget>>;
  max_bid?: VinPrice['max_bid']; deal?: VpDeal; caveats?: VinPrice['caveats'];
  methods?: Partial<Record<VpStatFigure, VpStatMethod | null>>;
  math?: { resale?: VpEngineMath | VpHedonicMath | null; new?: VpSummaryMath | null; auction?: VpSummaryMath | null;
           time_to_sell?: VpTimeToSellMath | null; max_bid?: VpMaxBidMath | null; deal?: VpDealMath | null };
}

// ---- the Learn guide "How the numbers are calculated" (registry entry guide.calculations)
export type CalcBi = { en: string; ka?: string };
export interface CalcBlock {
  type: 'p' | 'note' | 'list' | 'formula' | 'flags' | 'example' | 'table';
  text?: CalcBi; items?: (CalcBi | { code: string; blocking: boolean; text: CalcBi })[];
  lines?: string[]; id?: string;
}
export interface CalcSection {
  id: string; title: CalcBi; family: string | null; is_ml: boolean; cards: string[]; blocks: CalcBlock[];
}
export interface CalcAcceptanceRow {
  approach: string; family: string; reference?: boolean; grid: VpAcceptanceGrid; per_car: VpAcceptancePerCar;
}
export interface CalcLiveBoard {
  computed_at: string | null; splits: number; provisional: boolean; leader: string | null;
  rows: { approach: string; family: string | null; rank: number | null; crps: number | null; mape: number | null;
          cov80: number | null; n: number | null }[];
}
export interface CalcGuide {
  id: string; kind: 'guide'; version: number; updated: string; ka_status?: string;
  title: CalcBi; lede: CalcBi; sections: CalcSection[]; statistical_families?: string[];
  example: { id: string; source: string; math: VpChainMath; published: Record<string, number>;
             inputs: { unit: string; asof: string; car: { year: number; mileage: number } } };
  formulas: Record<string, string[]>;
  accuracy: { acceptance: { date: string; source: string; rows: CalcAcceptanceRow[];
                            targets: Record<string, number>; tests: Record<string, number | string> };
              live: Partial<Record<'resale' | 'new' | 'auction', CalcLiveBoard | null>> | null; live_error: string | null };
  sources: string[];
}
export interface VinPriceMeta {
  inputs: { derived: string; central: string };
  targets: Record<string, { rows: number; computed_at: string; leader: string; baseline: string;
                            splits: number; approaches: string[] } | null>;
  sample_vins: { vin: string; label: string; source: string; unit: string; unit_sales: number }[];
  sample_error: string | null;
  arrival_lag: { days: number; months: number; n: number; window_end: string; source: string };
  sale_lag?: Omit<VpLag, 'date'>;
  oracle: { url: string; reachable: boolean };
  overrides: string[];
}

export const api = {
  vinprice: (q: Record<string, string>) =>
    get<VinPrice>('/api/vinprice?' + new URLSearchParams(withLang(q)).toString()),
  // The snapshot's facts change once a day: one request per 5 minutes per tab, shared by every screen (kit/memo.ts).
  vinpriceMeta: () => memoRequest('/api/vinprice/meta', 5 * 60_000, () => get<VinPriceMeta>('/api/vinprice/meta')),
  models: async () => plainNamesDeep(await get<ModelCatalogue>('/api/models')),
  emerging: (q: Record<string, string>) =>
    get<EmergingScan>('/api/emerging?' + new URLSearchParams(withLang(q)).toString()),
  emergingMatrix: () => get<EmergingMatrix>('/api/emerging/matrix'),
  pricetime: (q: Record<string, string>) =>
    get<PriceTime>('/api/pricetime?' + new URLSearchParams(q).toString()),
  gauge: (q: Record<string, string>) =>
    get<Gauge>('/api/gauge?' + new URLSearchParams(withLang(q)).toString()),
  pressure: (q: Record<string, string>) =>
    get<Pressure>('/api/pressure?' + new URLSearchParams(withLang(q)).toString()),
  narrate: (q: Record<string, string>) =>
    get<Narration>('/api/narrate?' + new URLSearchParams(q).toString()),
  duration: (q: Record<string, string>) =>
    get<Duration>('/api/duration?' + new URLSearchParams(withLang(q)).toString()),
  maxbid: (q: Record<string, string>) =>
    get<MaxBid>('/api/maxbid?' + new URLSearchParams(withLang(q)).toString()),
  targets: () => get<Targets>('/api/targets'),
  priceUnits: () => get<PriceUnit[]>('/api/price/units'),
  price: (q: Record<string, string>) =>
    get<PriceResult>('/api/price?' + new URLSearchParams(withLang(q)).toString()),
  explain: (q: Record<string, string>) =>
    get<Explanation>('/api/explain?' + new URLSearchParams(withLang(q)).toString()),
  meta: () => get<Meta>('/api/meta'),
  replay: (q: Record<string, string>) =>
    get<Replay>('/api/replay?' + new URLSearchParams(q).toString()),
  aiEvidence: (grain = 'unit') =>
    get<AiEvidence>('/api/ai/evidence?grain=' + encodeURIComponent(grain)),
  leaderboard: (q: Record<string, string>) =>
    get<Row[]>('/api/leaderboard?' + new URLSearchParams(q).toString()),
  horizon: (q: Record<string, string>) =>
    get<{ h: number[]; series: Record<string, number[]> }>(
      '/api/horizon?' + new URLSearchParams(q).toString()),
  regime: () => get<Regime>('/api/regime'),

  // ---- added for the redesign (spec 11.3 WP1.6). Each degrades through fromBaked.
  /** The registry: one card, text only (`live=false`, tips) or with its live blocks. */
  card: (id: string, live = true, signal?: AbortSignal) =>
    getSig<CardFull>(`/api/models/${encodeURIComponent(id)}?live=${live}`, signal,
                     live ? 30_000 : undefined),
  /** Every glossary term, en + ka. */
  glossary: (signal?: AbortSignal) => getSig<GlossaryResponse>('/api/glossary', signal),
  /** "How the numbers are calculated": the registry's guide.calculations (structured, en + ka). */
  calcGuide: async (signal?: AbortSignal) =>
    plainNamesDeep(await getSig<CalcGuide>('/api/models/guide.calculations?live=true', signal, 30_000)),
  /** `narrator: { available, reason }` arrives with WP7; absent means not configured. */
  health: (signal?: AbortSignal) => getSig<Health>('/api/health', signal, 8_000),
  /** The next four months (the one forecast nothing has checked yet). */
  forward: (q: { grain?: string; key?: string; approach?: string }, signal?: AbortSignal) =>
    getSig<Forward>('/api/forward?' + new URLSearchParams(
      Object.fromEntries(Object.entries(q).filter(([, v]) => v != null && v !== '')) as Record<string, string>,
    ).toString(), signal, 30_000),
};

/**
 * The explanation layer's registry source for Demand Lab: the same routes, through this
 * client, so the baked presentation copy answers them too. Pass it to <ExplainProvider>.
 */
export const registrySource: RegistrySource = {
  baked: () => !!baked(),
  // Plain names, not the providers' (kit/explain/plainNames.ts), on every registry text on the way in.
  models: async (signal) => plainNamesDeep(await getSig<ModelsResponse>('/api/models', signal)),
  card: async (id, live, signal) => plainNamesDeep(await api.card(id, live, signal)),
  glossary: async (signal) => plainNamesDeep(await api.glossary(signal)),
  health: (signal) => api.health(signal),
};

/** GET /api/forward: the next four months at one level (market / segment / unit). */
export interface Forward {
  grain: string; key: string; approach: string; origin: string;
  months: string[];
  median: number[]; q10: number[]; q25: number[]; q75: number[]; q90: number[];
  available?: number[]; listed_median?: number[];
  total_median: number;
  /** Share of simulated paths whose least-squares slope over the forecast months is up (demandlab.metrics.p_rising); a path whose slope is under 2% of its mean a month counts as flat, not rising. */
  p_rising: number;
  history_months: string[]; history_sold: number[];
  paths?: number[][];
  accuracy: {
    available: boolean; basis?: string; origins?: number; crps?: number | null;
    crps_supply_known?: number | null; edge_mape?: number | null; edge_origins?: number | null;
    edge_rank?: number | null; edge_of?: number | null; mase?: number | null; wape?: number | null;
    note?: string | null; reason?: string | null;
  };
  supply_scale: number; degraded: string | null;
  approach_source: string; members: string[]; weights: number[];
  interval_scale: number | null; policy_reason: string | null; policy_tag: string | null;
  policy_decided_at: string | null; policy_pick: string | null;
  policy_vs_default?: { diff: number; lo: number; hi: number; rel: number; rel_lo: number;
                        rel_hi: number; n_origins: number; n_batches: number; level: number } | null;
  health: { no_backtest_here: boolean; newest_scored_origin: string | null;
            supply_uncertain: boolean; supply_scale: number; degraded: string | null };
  approaches: string[];
}

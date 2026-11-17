import { req } from '../../legacy/vc/api/client';

/**
 * Dealer intelligence (Georgia only). Read-only routes from apps/backend
 * src/dealers. Every response carries `available`; when the nightly pipeline
 * has not produced its tables yet the backend answers 200 with
 * {available:false, reason} and an empty shape, so screens can say
 * "being prepared" instead of failing.
 */

export type DealerStatus = 'active' | 'slowing' | 'dormant' | 'new';

export interface Avail {
  available: boolean;
  reason?: string;
}

export interface DealerRow {
  dealer_id: string;
  name: string | null;
  city: string | null;
  status: DealerStatus | string | null;
  segment: string | null;
  score: number | null;
  score_label: string | null;
  last_buy: string | null;
  buys_90d: number | null;
  buys_365d: number | null;
}

export interface DealerList extends Avail {
  items: DealerRow[];
  total: number;
  page?: number;
  size?: number;
}

export interface SegmentMeta {
  segment: string;
  name_en: string | null;
  name_ka: string | null;
  n_dealers: number | null;
}

export interface EvalMethod {
  method: string;
  metrics: Record<string, unknown> | null;
}

export interface DealersMeta extends Avail {
  computed_at: string | null;
  n_dealers: number | null;
  status_counts?: Record<string, number>;
  segments: SegmentMeta[];
  cities: { city: string; n: number }[];
  managers: { manager: string; n: number }[];
  eval_summary: { run_id: string; computed_at: string; methods: EvalMethod[] } | null;
  lots_as_of: { computed_at: string; n_lots: number; n_dealers: number; first_sale: string; last_sale: string } | null;
}

/** dealer_profiles row; `profile` is the pipeline's jsonb and is read defensively. */
export interface DealerProfile extends Avail {
  dealer_id: string;
  name: string | null;
  city: string | null;
  country: string | null;
  group_name: string | null;
  n_in_group: number | null;
  manager_login: string | null;
  tariff: string | null;
  registered_at: string | null;
  first_buy: string | null;
  last_buy: string | null;
  status: string | null;
  segment: string | null;
  buys_90d: number | null;
  buys_365d: number | null;
  score: number | null;
  score_label: string | null;
  profile: any;
  computed_at: string | null;
}

export interface RecParts {
  fit?: number;
  value?: number;
  risk?: number;
  crowding?: number;
  [k: string]: unknown;
}

export interface Recommendation {
  dealer_id: string;
  rank: number;
  unit: string;
  make: string | null;
  model: string | null;
  generation: string | null;
  kind: 'new_option' | 'more_of' | string;
  score: number | null;
  parts: RecParts | null;
  reason_en: string | null;
  reason_ka: string | null;
  evidence: any;
  method: string | null;
  computed_at: string | null;
}

export interface LotRec {
  dealer_id: string;
  rank: number;
  source: 'copart' | 'iaai' | string;
  lot_ref: string;
  vin: string | null;
  unit: string | null;
  sale_date: string | null;
  current_bid: number | null;
  expected_price: number | null;
  max_bid: number | null;
  expected_profit: number | null;
  p_profit: number | null;
  fit: number | null;
  crowd_count: number | null;
  reason_en: string | null;
  reason_ka: string | null;
  evidence: any;
  computed_at: string | null;
}

export interface Brief {
  dealer_id: string;
  week: string | null;
  text_en: string | null;
  text_ka: string | null;
  facts: any;
  computed_at: string | null;
}

export interface UnitRating {
  unit: string;
  make: string | null;
  model: string | null;
  generation: string | null;
  n_sales: number | null;
  rating: number | null;
  raw_margin: number | null;
  days_to_sell: number | null;
  crowding: any;
  computed_at: string | null;
}

export interface UnitPage extends Avail {
  unit: string;
  rating: UnitRating | null;
  rank: { position: number; of: number } | null;
  who_buys: {
    dealers_with_unit_in_top_units: number;
    by_segment: any;
    by_status: any;
    recommended_to: { kind: string; n_dealers: number }[];
    lots_this_week: { n_lots: number; n_dealers: number };
  } | null;
  outcomes: {
    n_sales: number | null;
    rating: number | null;
    raw_margin: number | null;
    days_to_sell: number | null;
    crowding: any;
    margin_note?: string;
  } | null;
  related: { same_model: any[]; same_make: any[]; co_bought: { unit: string; n_dealers: number }[] } | null;
}

export interface SegmentRow {
  segment: string;
  name_en: string | null;
  name_ka: string | null;
  n_dealers: number | null;
  description: any;
  live?: { n_profiles: number; by_status: Record<string, number> };
}

export interface EvalRow {
  run_id: string;
  method: string;
  metrics: Record<string, unknown> | null;
  computed_at: string;
}

export interface EvalResp extends Avail {
  latest: { run_id: string; computed_at: string; methods: EvalMethod[] } | null;
  items: EvalRow[];
}

const enc = encodeURIComponent;

export interface ListQuery {
  search?: string;
  city?: string;
  status?: string;
  segment?: string;
  manager?: string;
  sort?: string;
  page?: number;
  size?: number;
}

export const dealersApi = {
  list: (q: ListQuery) => {
    const p = new URLSearchParams();
    Object.entries(q).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
    });
    return req<DealerList>(`/dealers?${p.toString()}`);
  },
  meta: () => req<DealersMeta>(`/dealers/meta`),
  profile: (id: string) => req<DealerProfile>(`/dealers/${enc(id)}`),
  recommendations: (id: string) =>
    req<Avail & { dealer_id: string; computed_at: string | null; items: Recommendation[] }>(
      `/dealers/${enc(id)}/recommendations`,
    ),
  lots: (id: string) =>
    req<Avail & { dealer_id: string; lots_as_of: string | null; items: LotRec[] }>(`/dealers/${enc(id)}/lots`),
  brief: (id: string) => req<Avail & { dealer_id: string; brief: Brief | null }>(`/dealers/${enc(id)}/brief`),
  segments: () => req<Avail & { items: SegmentRow[] }>(`/dealers/segments`),
  evaluation: () => req<EvalResp>(`/dealers/eval`),
  unit: (unit: string) => req<UnitPage>(`/dealers/units/${enc(unit)}`),
};

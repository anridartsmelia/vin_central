/**
 * The VIN report's wire types, exactly as docs/contracts/vin-report.md (BINDING) section 3 fixes them.
 * The per-module `results` payloads are "the source's payload trimmed to what section 4 shows": the
 * contract does not spell their fields, so each is typed loosely here and read defensively by
 * sections.tsx (a field the backend does not send is simply not drawn; nothing is guessed).
 */

export type ModuleId =
  | 'facts.vehicle' | 'facts.history' | 'facts.nhtsa'
  | 'collect.apiauctions' | 'collect.carfax' | 'collect.autohelperbot'
  | 'price.verdict' | 'price.bid_limit' | 'price.resale' | 'price.new' | 'price.auction'
  | 'price.time_to_sell' | 'price.profit' | 'price.methods'
  | 'market.forward' | 'market.trend' | 'market.signals' | 'market.listings'
  | 'dealers.buyers' | 'dealers.lots'
  | 'ai.guarantee';

export type GroupId = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
export type RefreshKey = 'apiauctions' | 'carfax' | 'ai_guarantee';

/** Module status values (section 3.2, exactly these). */
export type ModuleStatus = 'queued' | 'running' | 'done' | 'skipped' | 'failed' | 'needs_role' | 'not_configured';
/** Report status values (section 3.2). */
export type ReportStatus = 'queued' | 'running' | 'done' | 'partial' | 'failed' | 'cancelled';

export interface ReportRequest {
  vin: string;
  modules: ModuleId[];
  repair_usd?: number | null;
  refresh: Partial<Record<RefreshKey, boolean>>;
  reuse_days?: Partial<Record<RefreshKey, number>>;
  confirm_spend: boolean;
  as_of?: string | null;
  lang: 'en' | 'ka';
}

export interface CreateAnswer {
  id: string;
  status: ReportStatus;
  reused: boolean;
  status_url: string;
  estimate_cents: number;
}

export interface ModuleState {
  status: ModuleStatus;
  reason?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
  ms?: number | null;
  source?: string | null;
  route_id?: string | null;
  data_date?: string | null;
  stale?: boolean | null;
  validation?: 'validated' | 'not_validated' | 'not_tested' | string | null;
  reused?: boolean | null;
  cost_cents?: number | null;
}

export interface SummaryDealer { dealer_id?: string | number | null; name?: string | null; city?: string | null; score?: number | null }

/** Section 4.1. */
export interface ReportSummary {
  verdict?: { code?: string | null; label_key?: string | null; reasons?: unknown[]; risks?: unknown[] } | null;
  bid_limit?: { usd: number | null; usable?: boolean; need_repair?: boolean; before_repair?: number | null; repair_usd?: number | null } | null;
  resale?: { p50?: number | null; p10?: number | null; p90?: number | null; currency?: string | null; expected_sale_date?: string | null } | null;
  time_to_sell?: { months?: number | null } | null;
  top_dealers?: SummaryDealer[] | null;
  ai?: { decision?: string | null; confidence?: number | string | null; assessment_id?: string | number | null; date?: string | null } | null;
  validation?: { deal?: 'validated' | 'not_validated' | string } | null;
  data_dates?: Record<string, string | null> | null;
}

export interface Report {
  id: string;
  vin: string;
  status: ReportStatus;
  created_at: string;
  started_at?: string | null;
  finished_at?: string | null;
  created_by: string;
  as_of: string;
  snapshot_set_id?: string | null;
  snapshot_mixed?: boolean;
  /** true on the demo instance (VIN_DEMO=1): printed reports name no dealer (D7). */
  print_hide_dealer_names?: boolean;
  params: {
    repair_usd?: number | null;
    refresh?: Partial<Record<RefreshKey, boolean>>;
    reuse_days?: Partial<Record<RefreshKey, number>>;
    lang?: 'en' | 'ka';
    confirm_spend?: boolean;
    as_of?: string | null;
  };
  spend_cents: number;
  modules: Partial<Record<ModuleId, ModuleState>>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  results: Partial<Record<ModuleId, any>>;
  summary: ReportSummary | null;
}

export interface ReportListItem {
  id: string; vin: string; status: ReportStatus; created_at: string; finished_at?: string | null;
  modules: ModuleId[]; verdict?: string | null; spend_cents: number; created_by: string;
}
export interface ReportList { items: ReportListItem[]; total: number; page: number; size: number }

export type Will = 'reuse' | 'paid_call' | 'skip_no_recent_data' | 'not_configured' | 'needs_role';
export interface EstimateModule { will: Will; held_date?: string | null; cost_hint_cents?: number | null }
export interface Estimate {
  vin: string;
  estimate_cents: number;
  spend_remaining_usd: number | null;
  modules: Partial<Record<ModuleId, EstimateModule>>;
}

export const RUNNING: readonly ReportStatus[] = ['queued', 'running'];
export const isRunning = (s: ReportStatus) => RUNNING.includes(s);
export const VIN_RE = /^[A-Z0-9]{6,17}$/;
export const normVin = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

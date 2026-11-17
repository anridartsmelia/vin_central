import type { GroupId, ModuleId, ModuleState, ModuleStatus, RefreshKey, ReportStatus } from './types';
import { REPAIR_INPUT } from '../car/carRoute';

/**
 * The module checklist of docs/contracts/vin-report.md section 1.1 (normative ids, section 7).
 * Labels are English keys; features/report/i18n/report.ka.ts has the Georgian. The ids never change.
 *
 *   paid      a provider is paid per call (group B, F); ticked = REUSE, `refresh` = the paid call
 *   costHint  the cost hint in cents (UNIT_COST_CENTS), shown before the estimate answers
 *   secs      a rough time in seconds, for the "about N s" badge (not a promise)
 *   locked    cannot be unticked (facts.vehicle: everything else needs it)
 *   off       never available here (AutoHelperBot: office VPN only), shown disabled
 */
export interface ModuleDef {
  id: ModuleId;
  group: GroupId;
  label: string;
  paid: boolean;
  refresh?: RefreshKey;
  reuseDays?: number;
  costHint?: number;
  secs: number;
  defaultOn: boolean;
  locked?: boolean;
  off?: string;
  notValidated?: boolean;
  /** Glossary key for the (i) next to the row (kit InfoTip, /m/glossary). */
  term?: string;
}

export interface GroupDef { id: GroupId; label: string; hint: string }

export const GROUPS: GroupDef[] = [
  { id: 'A', label: 'Facts we have', hint: 'Free. Read from our own database.' },
  { id: 'B', label: 'Paid data collection', hint: 'Ticked means reuse what we already hold. Only "Refresh (paid)" spends money.' },
  { id: 'C', label: 'Price and bid', hint: 'Free. Our price models for this car.' },
  { id: 'D', label: 'Market', hint: 'Free. Where demand for this model and segment is heading.' },
  { id: 'E', label: 'Dealers', hint: 'Free. Georgian dealers who buy cars like this one.' },
  { id: 'F', label: 'AI guarantee decision', hint: 'Ticked means reuse a recent decision. Only "Refresh (paid)" asks the AI again.' },
];

export const MODULES: ModuleDef[] = [
  { id: 'facts.vehicle', group: 'A', label: 'Vehicle record and attributes', paid: false, secs: 1, defaultOn: true, locked: true, term: 'car_database' },
  { id: 'facts.history', group: 'A', label: 'Auction history and photos', paid: false, secs: 1, defaultOn: true },
  { id: 'facts.nhtsa', group: 'A', label: 'NHTSA decode', paid: false, secs: 3, defaultOn: true },
  { id: 'collect.apiauctions', group: 'B', label: 'APIAuctions lookup', paid: true, refresh: 'apiauctions', reuseDays: 30, costHint: 1, secs: 10, defaultOn: true },
  { id: 'collect.carfax', group: 'B', label: 'CarFax report', paid: true, refresh: 'carfax', reuseDays: 90, costHint: 100, secs: 60, defaultOn: true },
  { id: 'collect.autohelperbot', group: 'B', label: 'AutoHelperBot (office VPN)', paid: false, secs: 30, defaultOn: false, off: 'office_vpn_only' },
  { id: 'price.verdict', group: 'C', label: 'Verdict with live-bid rules', paid: false, secs: 8, defaultOn: true, term: 'confidence' },
  { id: 'price.bid_limit', group: 'C', label: REPAIR_INPUT ? 'Bid limit with repair estimate' : 'Bid limit before repairs', paid: false, secs: 8, defaultOn: true, term: REPAIR_INPUT ? 'repair_contingency' : undefined },
  { id: 'price.resale', group: 'C', label: 'Resale when it sells', paid: false, secs: 8, defaultOn: true, term: 'ranges' },
  { id: 'price.new', group: 'C', label: 'New price in Georgia', paid: false, secs: 8, defaultOn: true },
  { id: 'price.auction', group: 'C', label: 'Expected auction price', paid: false, secs: 8, defaultOn: true, notValidated: true },
  { id: 'price.time_to_sell', group: 'C', label: 'Time to sell', paid: false, secs: 8, defaultOn: true },
  { id: 'price.profit', group: 'C', label: 'Expected profit and chance of profit', paid: false, secs: 8, defaultOn: true, notValidated: true, term: 'margin' },
  { id: 'price.methods', group: 'C', label: 'Method comparison', paid: false, secs: 5, defaultOn: false, term: 'backtest' },
  { id: 'market.forward', group: 'D', label: 'Where this model and segment is heading', paid: false, secs: 5, defaultOn: true, term: 'grain' },
  { id: 'market.trend', group: 'D', label: 'Demand trend', paid: false, secs: 5, defaultOn: true },
  { id: 'market.signals', group: 'D', label: 'Signals and emerging trends for its segment', paid: false, secs: 5, defaultOn: true },
  { id: 'market.listings', group: 'D', label: 'Comparable myauto.ge listings', paid: false, secs: 3, defaultOn: true },
  { id: 'dealers.buyers', group: 'E', label: 'Top Georgian dealers likely to buy this car', paid: false, secs: 2, defaultOn: true },
  { id: 'dealers.lots', group: 'E', label: 'Matching dealer lots', paid: false, secs: 2, defaultOn: true, notValidated: true },
  { id: 'ai.guarantee', group: 'F', label: 'AI guarantee decision', paid: true, refresh: 'ai_guarantee', reuseDays: 30, costHint: 30, secs: 360, defaultOn: true },
];

export const MODULE_BY_ID: Record<string, ModuleDef> = Object.fromEntries(MODULES.map((m) => [m.id, m]));
export const ALL_IDS: ModuleId[] = MODULES.map((m) => m.id);
export const defaultModules = (): ModuleId[] => MODULES.filter((m) => m.defaultOn).map((m) => m.id);

/* i18n:keys */
/** Module states (section 3.2), as the reader sees them. */
export const MODULE_STATUS_LABEL: Record<ModuleStatus, string> = {
  queued: 'Waiting',
  running: 'Working',
  done: 'Ready',
  skipped: 'Skipped',
  failed: 'Did not finish',
  needs_role: 'Needs a higher role',
  not_configured: 'Not available here',
};
/** Report states (section 3.2). */
export const REPORT_STATUS_LABEL: Record<ReportStatus, string> = {
  queued: 'In the queue',
  running: 'Being prepared',
  done: 'Complete',
  partial: 'Complete, with gaps',
  failed: 'Did not finish',
  cancelled: 'Stopped',
};
/**
 * Reason codes (section 3.2). fefix1: every code the report runner sends has words (no_estimate and the rest were
 * shown raw: "Did not finish · no_estimate"), and a code the page does not know yet reads as a general sentence.
 */
export const REASON_LABEL: Record<string, string> = {
  no_recent_data: 'Nothing collected recently. Tick it under “Add to this report” to collect it (paid).',
  no_profile: 'We could not identify this car, so this part has nothing to work from.',
  cancelled: 'Stopped before it started.',
  spend_cap: 'The monthly spend limit is reached. No call was made.',
  upstream_timeout: 'The source did not answer in time.',
  upstream_error: 'The source answered with an error.',
  interrupted: 'The server restarted during the run. Run again to reuse what was collected.',
  office_vpn_only: 'Office network only. Not available on this server.',
  ai_not_configured: 'The AI service is not set up on this server.',
  paid_off: 'Paid sources and scrapers are switched off on this server.',
  need_repair: REPAIR_INPUT ? 'Enter a repair estimate to get this part.' : 'Shown as the bid before repairs.',
  not_configured: 'Not configured on this instance.',
  needs_role: 'Your role cannot use this source.',
  no_estimate: 'Our price methods have no figure for this car.',
  models_unavailable: 'The price service was not reachable during this run.',
  not_computed: 'This part has not been worked out for this car yet.',
  upstream_auth_failed: 'The source refused our login.',
  too_many_reports: 'Too many reports are running at once. Try again in a moment.',
  internal_error: 'Something went wrong on our side.',
  busy: 'The system was busy. Try again in a moment.',
  already_finished: 'This part had already finished.',
  ai_not_ready: 'The car is not ready for the AI decision yet: collect its sources first.',
};
/** A reason code the page has no words for yet. */
const REASON_UNKNOWN = 'This part could not be completed.';
/** Verdict codes: the vin answer's headline_code, or its call. */
export const VERDICT_LABEL: Record<string, string> = {
  bid_up_to: 'Bid, up to the limit',
  bid_above_current: 'Bid, above the current bid',
  stop_at_limit: 'Stop: bidding has reached our limit',
  walk_away: 'Walk away: bidding is above our limit',
  no_bid: 'Do not bid: it cannot make money',
  need_repair: REPAIR_INPUT ? 'Need a repair estimate' : 'Bid before repairs',
  cannot_value: 'Cannot value this car',
  not_a_car: 'Not a vehicle we forecast',
  bid: 'Bid',
  buy: 'Bid',
  'no-bid': 'Do not bid',
  unknown: 'No verdict yet',
};
/** What the estimate says a paid module will do. */
export const WILL_LABEL: Record<string, string> = {
  reuse: 'Will reuse held data',
  paid_call: 'Will make a paid call',
  skip_no_recent_data: 'Nothing recent held: will be skipped',
  not_configured: 'Not available here',
  needs_role: 'Needs a higher role',
};
/** Plain names of where each part comes from (the server's own source line and route id are admin detail). */
export const SOURCE_LABEL: Record<string, string> = {
  'facts.vehicle': 'Our car database',
  'facts.history': 'Our auction records and photos',
  'facts.nhtsa': 'NHTSA, the US government VIN decoder (free)',
  'collect.apiauctions': 'APIAuctions (paid auction data)',
  'collect.carfax': 'CarFax (paid history report)',
  'collect.autohelperbot': 'AutoHelperBot (office network only)',
  'price.verdict': 'Our price models',
  'price.bid_limit': 'Our price models',
  'price.resale': 'Our resale price model',
  'price.new': 'Our new-price records for Georgia',
  'price.auction': 'Our auction price model',
  'price.time_to_sell': 'Our time-to-sell model',
  'price.profit': 'Our price models',
  'price.methods': 'Our method tests',
  'market.forward': 'Our market forecast',
  'market.trend': 'Our sales records in Georgia',
  'market.signals': 'Our market signals',
  'market.listings': 'myauto.ge listings (our saved copy)',
  'dealers.buyers': 'Our dealer purchase records',
  'dealers.lots': 'Our dealer purchase records',
  'ai.guarantee': 'AI assessment',
};
/* i18n:end */

/** A part's plain source name; the server's raw line only when the part is unknown here. */
export function sourceLabel(id: string, raw: string | null | undefined, t: (s: string) => string): string | null {
  if (SOURCE_LABEL[id]) return t(SOURCE_LABEL[id]);
  return raw ?? null;
}

/**
 * The status a reader should see. With the repair field hidden (REPAIR_INPUT=false) the bid limit is the
 * bid before repairs: the server stores it as skipped(need_repair) WITH its numbers, so it reads as ready.
 */
export function effStatus(s: ModuleState | undefined): ModuleStatus | undefined {
  if (!s) return undefined;
  if (!REPAIR_INPUT && s.status === 'skipped' && s.reason === 'need_repair') return 'done';
  return s.status;
}

export function reasonText(code: string | null | undefined, t: (s: string) => string): string | null {
  if (!code) return null;
  if (code.startsWith('dependency:')) return null; // composed by the caller with the module's label
  return t(REASON_LABEL[code] ?? REASON_UNKNOWN);
}

export type Tone = 'good' | 'warn' | 'bad' | 'live' | 'off';
export function moduleTone(s: ModuleStatus): Tone {
  if (s === 'done') return 'good';
  if (s === 'running' || s === 'queued') return 'live';
  if (s === 'failed') return 'bad';
  if (s === 'skipped') return 'warn';
  return 'off';
}
export function reportTone(s: ReportStatus): Tone {
  if (s === 'done') return 'good';
  if (s === 'running' || s === 'queued') return 'live';
  if (s === 'partial') return 'warn';
  if (s === 'failed') return 'bad';
  return 'off';
}

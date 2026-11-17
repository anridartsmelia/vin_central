import { MODULES } from './catalog';
import type {
  CreateAnswer, Estimate, ModuleId, ModuleState, Report, ReportList, ReportRequest, ReportSummary,
} from './types';

/**
 * A typed, in-browser stand-in for the reports module (vin-report.md section 3), used only with
 * `?mock=1` (api.ts). It plays a run on a clock (stages 1-5 of section 1.3) so the progress screen
 * can be seen, then returns a report built on the golden Camry's published numbers
 * (docs/contracts/samples/valid/vin-answer.camry.json). Nothing here calls a server or spends.
 * The payload shapes are the ones sections.tsx reads; the hand-off lists them for the backend.
 */

interface Run { req: ReportRequest; id: string; t0: number; cancelAt: number | null; created_by: string }
const runs = new Map<string, Run>();

const STAGE_END_MS: Record<string, number> = {
  'facts.vehicle': 1500,
  'collect.apiauctions': 4000, 'collect.carfax': 5500, 'facts.nhtsa': 3500, 'collect.autohelperbot': 1500,
  'facts.history': 8000,
  'price.verdict': 9000, 'price.bid_limit': 9000, 'price.resale': 9500, 'price.new': 9500, 'price.auction': 9500,
  'price.time_to_sell': 9500, 'price.profit': 9500, 'price.methods': 10500,
  'market.forward': 10000, 'market.trend': 10500, 'market.signals': 11000, 'market.listings': 9000,
  'dealers.buyers': 11500, 'dealers.lots': 11500,
  'ai.guarantee': 15000,
};
const STAGE_START_MS: Record<string, number> = {
  'facts.vehicle': 0,
  'collect.apiauctions': 1500, 'collect.carfax': 1500, 'facts.nhtsa': 1500, 'collect.autohelperbot': 1500,
  'ai.guarantee': 12000,
};
const startOf = (id: string) => STAGE_START_MS[id] ?? 6000;

const uuid = () => 'mock-' + Math.random().toString(16).slice(2, 10) + '-' + Date.now().toString(16).slice(-6);
const iso = (ms: number) => new Date(ms).toISOString();
const delay = <T,>(v: T, ms = 250) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const today = () => new Date().toISOString().slice(0, 10);

function finalState(id: ModuleId, req: ReportRequest): ModuleState {
  const base: ModuleState = { status: 'done', reason: null, reused: null, cost_cents: 0, stale: false, validation: null };
  const repairKnown = req.repair_usd != null;
  switch (id) {
    case 'facts.vehicle': return { ...base, source: 'VIN Central vehicle record', route_id: 'vehicles.get', data_date: '2026-09-28' };
    case 'facts.history': return { ...base, source: 'VIN Central auction history', route_id: 'vehicles.get', data_date: '2026-09-04' };
    case 'facts.nhtsa': return { ...base, source: 'NHTSA vPIC decode', route_id: 'vehicles.get', data_date: '2026-09-28' };
    case 'collect.apiauctions': return req.refresh.apiauctions
      ? { ...base, source: 'APIAuctions', route_id: 'collect.vin', data_date: today(), reused: false, cost_cents: 1 }
      : { ...base, source: 'APIAuctions', route_id: 'collect.vin', data_date: '2026-10-02', reused: true };
    case 'collect.carfax': return req.refresh.carfax
      ? { ...base, source: 'CarFax', route_id: 'carfax.collect', data_date: today(), reused: false, cost_cents: 100 }
      : { ...base, source: 'CarFax', route_id: 'carfax.get', data_date: '2026-06-14', reused: true, stale: true };
    case 'collect.autohelperbot': return { status: 'not_configured', reason: 'office_vpn_only', source: 'AutoHelperBot' };
    case 'price.verdict': return { ...base, source: 'Car price engine verdict', route_id: 'vin.answer', data_date: '2026-10-11', validation: 'validated' };
    case 'price.bid_limit': return repairKnown
      ? { ...base, source: 'Car price engine max bid (resale champion)', route_id: 'vin.answer', data_date: '2026-10-11', validation: 'validated' }
      : { status: 'skipped', reason: 'need_repair', source: 'Car price engine max bid', route_id: 'vin.answer' };
    case 'price.resale': return { ...base, source: 'Price engine (resale champion)', route_id: 'lab.vinprice', data_date: '2026-10-11', validation: 'validated' };
    case 'price.new': return { ...base, source: 'Price engine (new price)', route_id: 'lab.vinprice', data_date: '2026-10-11', validation: 'validated' };
    case 'price.auction': return { ...base, source: 'Price engine (auction)', route_id: 'lab.vinprice', data_date: '2026-08-29', validation: 'not_validated' };
    case 'price.time_to_sell': return { ...base, source: 'Price engine (time to sell)', route_id: 'lab.vinprice', data_date: '2026-10-11', validation: 'validated' };
    case 'price.profit': return { ...base, source: 'Price engine (deal)', route_id: 'lab.vinprice', data_date: '2026-10-11', validation: 'not_validated' };
    case 'price.methods': return { ...base, source: 'Price engine leaderboard', route_id: 'lab.vinprice_leaderboard', data_date: '2026-10-11' };
    case 'market.forward': return { ...base, source: 'Market forecast engine (forward forecast)', route_id: 'lab.forward', data_date: '2026-10-11' };
    case 'market.trend': return { ...base, source: 'Market forecast engine (series)', route_id: 'lab.series', data_date: '2026-09-30' };
    case 'market.signals': return { ...base, source: 'Market forecast engine (emerging models)', route_id: 'lab.emerging', data_date: '2026-10-11' };
    case 'market.listings': return { ...base, source: 'myauto.ge listings', route_id: 'myauto.list', data_date: '2026-09-03', stale: true };
    case 'dealers.buyers': return { ...base, source: 'Dealer recommendations', route_id: 'dealers.unit', data_date: '2026-10-11' };
    case 'dealers.lots': return { ...base, source: 'Dealer lot recommendations', route_id: 'dealers.lots', data_date: '2026-08-29', validation: 'not_validated' };
    case 'ai.guarantee': return req.refresh.ai_guarantee
      ? { ...base, source: 'AI assessment (outside AI service)', route_id: 'ai.assess', data_date: today(), reused: false, cost_cents: 31 }
      : { ...base, source: 'AI assessment (outside AI service)', route_id: 'ai.assessment', data_date: '2026-10-09', reused: true };
  }
}

function results(req: ReportRequest) {
  const repair = req.repair_usd ?? null;
  const maxBid = repair == null ? null : Math.max(0, 2128 - repair);
  return {
    'facts.vehicle': {
      vin: req.vin, year: 2014, make: 'Toyota', model: 'Camry', trim: 'SE', body: 'Sedan', engine: '2.5L I4',
      fuel: 'Gasoline', drive: 'FWD', transmission: 'Automatic', mileage_km: 148200, primary_damage: 'Front end',
      title: 'Salvage', unit_key: 'toyota_camry_xv50', segment: 'sedan_mid',
    },
    'facts.history': {
      lots: [
        { source: 'copart', lot: '61234567', auction_date: '2026-09-04', sale_status: 'sold', price_usd: 2350, location: 'Dallas, TX' },
        { source: 'iaai', lot: '38877123', auction_date: '2026-07-22', sale_status: 'no sale', price_usd: null, location: 'Houston, TX' },
      ],
      photos: [],
      runs: [{ source: 'apiauctions', status: 'success', at: '2026-10-02T08:14:00Z' }],
    },
    'facts.nhtsa': { fields: { 'Model year': '2014', 'Body class': 'Sedan/Saloon', 'Engine': '2.5 L, 4 cylinders', 'Plant': 'Georgetown, KY', 'Fuel': 'Gasoline' } },
    'collect.apiauctions': { fetched_at: '2026-10-02T08:14:00Z', lots_found: 2 },
    'collect.carfax': { report_date: '2026-06-14', pdf_url: `/api/carfax/${req.vin}/pdf`, owners: 3, accidents: 1, title_events: 1 },
    'collect.autohelperbot': null,
    'price.verdict': {
      verdict: {
        call: repair == null ? 'unknown' : 'bid', headline_code: repair == null ? 'need_repair' : 'bid_up_to',
        max_bid: maxBid, current_bid: null, headroom: null,
        reason_codes: [{ code: 'resale', vars: { v: 6410, date: '2027-04-15' }, text: 'A car like this resells for about $6,410 in Rustavi when it is expected to sell (2027-04-15).' }],
        risks: [{ level: 'note', code: 'damage', text: 'Damage recorded: Front End.' }, { level: 'note', code: 'bid_age_unknown', text: 'A bid is recorded, but not when it was seen.' }],
        live_bid: { present: true, kind: 'unknown', amount_seen_usd: 1900, source: 'copart', observed_at: null, age_s: null, age_state: 'unknown', max_age_h: 6, auction_at: '2026-09-04', auction_state: 'past', decision_use: 'ignored_unknown_age' },
        validation: { status: 'validated', rests_on: ['resale'], unvalidated: [] },
      },
      meta: { snapshot: '2026-10-11T09-07Z' },
    },
    'price.bid_limit': repair == null ? null : {
      usable: true, max_bid: maxBid, basis: 'vinprice_champion', before_repair: 2128, repair_usd: repair,
      components: { resale: 6410, landed_cost: 2580, repair, margin: 640, risk_buffer: 562 },
      reference: { issued: true, max_bid: 1401, delta_pct: 16.2 },
      validation: { status: 'validated', rests_on: ['resale'], unvalidated: [] },
    },
    'price.resale': { p50: 6410, p10: 5480, p90: 7350, currency: 'USD', expected_sale_date: '2027-04-15', city: 'Rustavi' },
    'price.new': { p50: 27900, p10: 26100, p90: 29800, thin: true },
    'price.auction': { p50: 2240, p10: 1650, p90: 2900, validation: { status: 'not_validated', rests_on: ['resale', 'auction'] } },
    'price.time_to_sell': { months: 5.8, p25: 3.1, p75: 8.9 },
    'price.profit': { expected_profit_usd: 1180, chance_of_profit: 0.71, validation: { status: 'not_validated', rests_on: ['resale', 'auction'] } },
    'price.methods': {
      resale: [{ method: 'blend', rank: 1, score: 0.112 }, { method: 'gbm', rank: 2, score: 0.121 }, { method: 'naive_last', rank: 3, score: 0.164 }],
      auction: [{ method: 'gbm_noretail', rank: 1, score: 0.231, provisional: true }],
    },
    'market.forward': { grain: 'unit', key: 'toyota_camry_xv50', direction: 'up', change_pct: 0.06, horizon_months: 4 },
    'market.trend': { grain: 'unit', key: 'toyota_camry_xv50', last_month: '2026-09', last_value: 412, change_3m_pct: 0.04, gauge: 'steady', pressure: 'balanced' },
    'market.signals': { regime: 'normal', emerging: [{ name: 'Hybrid mid-size sedans', status: 'rising' }], events: [] },
    'market.listings': {
      query: 'Toyota Camry', n: 23,
      dealer: { n: 9, median_usd: 9400, median_ex_vat_usd: 7966 },
      private: { n: 14, median_usd: 8100 },
    },
    'dealers.buyers': {
      unit_key: 'toyota_camry_xv50', unit: { dealers: 41, buys_365d: 388 },
      dealers: [
        { rank: 1, dealer_id: 'GE1319', name: 'Rustavi Auto Hub', city: 'Rustavi', score: 92, rating: 4.6, buys_90d: 14, buys_365d: 51, last_buy: '2026-09-21' },
        { rank: 2, dealer_id: 'GE0877', name: 'Caucasus Motors', city: 'Tbilisi', score: 88, rating: 4.4, buys_90d: 9, buys_365d: 40, last_buy: '2026-09-17' },
        { rank: 3, dealer_id: 'GE2204', name: 'Batumi Car Market', city: 'Batumi', score: 81, rating: 4.1, buys_90d: 6, buys_365d: 22, last_buy: '2026-08-30' },
      ],
    },
    'dealers.lots': { lots: [], hidden_past: 2, validation: { status: 'not_validated', rests_on: ['resale', 'auction'] } },
    'ai.guarantee': { assessment_id: 4182, decision: 'guarantee', confidence: 0.78, created_at: '2026-10-09T11:02:00Z', summary_text: 'Front-end damage only; airbags intact; title history consistent with one insurance loss.' },
  } as Record<string, unknown>;
}

function summary(req: ReportRequest, ids: ModuleId[]): ReportSummary {
  const repair = req.repair_usd ?? null;
  const has = (id: ModuleId) => ids.includes(id);
  return {
    verdict: has('price.verdict') ? { code: repair == null ? 'need_repair' : 'bid_up_to' } : null,
    bid_limit: has('price.bid_limit') || has('price.verdict')
      ? { usd: repair == null ? null : Math.max(0, 2128 - repair), usable: repair != null, need_repair: repair == null } : null,
    resale: has('price.resale') ? { p50: 6410, p10: 5480, p90: 7350, currency: 'USD', expected_sale_date: '2027-04-15' } : null,
    time_to_sell: has('price.time_to_sell') ? { months: 5.8 } : null,
    top_dealers: has('dealers.buyers') ? [
      { dealer_id: 'GE1319', name: 'Rustavi Auto Hub', city: 'Rustavi', score: 92 },
      { dealer_id: 'GE0877', name: 'Caucasus Motors', city: 'Tbilisi', score: 88 },
      { dealer_id: 'GE2204', name: 'Batumi Car Market', city: 'Batumi', score: 81 },
    ] : null,
    ai: has('ai.guarantee') ? { decision: 'guarantee', confidence: 0.78, assessment_id: 4182, date: '2026-10-09' } : null,
    validation: { deal: 'not_validated' },
  };
}

function build(r: Run): Report {
  const now = Date.now();
  const el = (r.cancelAt ?? now) - r.t0;
  const elNow = now - r.t0;
  const modules: Partial<Record<ModuleId, ModuleState>> = {};
  const res: Record<string, unknown> = {};
  const all = results(r.req);
  for (const id of r.req.modules) {
    const s = startOf(id), e = STAGE_END_MS[id] ?? 9000;
    if (r.cancelAt !== null && s > el) { modules[id] = { status: 'skipped', reason: 'cancelled' }; continue; }
    if (elNow < s) { modules[id] = { status: 'queued' }; continue; }
    if (elNow < e) { modules[id] = { status: 'running', started_at: iso(r.t0 + s) }; continue; }
    const f = finalState(id, r.req);
    modules[id] = { ...f, started_at: iso(r.t0 + s), finished_at: iso(r.t0 + e), ms: e - s };
    if (f.status === 'done' && all[id] != null) res[id] = all[id];
  }
  const states = Object.values(modules).map((m) => m!.status);
  const live = states.some((s) => s === 'queued' || s === 'running');
  const doneN = states.filter((s) => s === 'done').length;
  const status = live ? (elNow < 400 ? 'queued' : 'running')
    : r.cancelAt !== null ? 'cancelled' : doneN === states.length ? 'done' : doneN ? 'partial' : 'failed';
  const spend = Object.values(modules).reduce((a, m) => a + (m!.status === 'done' ? m!.cost_cents ?? 0 : 0), 0);
  return {
    id: r.id, vin: r.req.vin, status, created_at: iso(r.t0), started_at: iso(r.t0 + 300),
    finished_at: live ? null : iso(r.t0 + Math.min(el, 15000)), created_by: r.created_by,
    as_of: r.req.as_of ?? today(), snapshot_set_id: 'ss_2026-10-11T09-07Z', snapshot_mixed: false,
    params: { repair_usd: r.req.repair_usd ?? null, refresh: r.req.refresh, lang: r.req.lang },
    spend_cents: spend, modules, results: res,
    summary: live ? null : summary(r.req, r.req.modules.filter((id) => modules[id]?.status === 'done')),
  };
}

export function create(req: ReportRequest): Promise<CreateAnswer> {
  const id = uuid();
  const modules = Array.from(new Set<ModuleId>(['facts.vehicle', ...req.modules]));
  runs.set(id, { req: { ...req, modules }, id, t0: Date.now(), cancelAt: null, created_by: 'you (sample)' });
  return delay<CreateAnswer>({ id, status: 'queued', reused: false, status_url: '/api/reports/' + id, estimate_cents: estimateCents(req) });
}

function estimateCents(req: ReportRequest) {
  return MODULES.reduce((a, m) => a + (m.refresh && req.refresh[m.refresh] && req.modules.includes(m.id) ? m.costHint ?? 0 : 0), 0);
}

export function estimate(req: ReportRequest): Promise<Estimate> {
  const held: Record<string, string | null> = { 'collect.apiauctions': '2026-10-02', 'collect.carfax': '2026-06-14', 'ai.guarantee': '2026-10-09' };
  const modules: Estimate['modules'] = {};
  for (const m of MODULES) {
    if (m.off) { modules[m.id] = { will: 'not_configured' }; continue; }
    if (!m.refresh) continue;
    modules[m.id] = {
      will: req.refresh[m.refresh] ? 'paid_call' : held[m.id] ? 'reuse' : 'skip_no_recent_data',
      held_date: held[m.id] ?? null, cost_hint_cents: m.costHint ?? null,
    };
  }
  return delay({ vin: req.vin, estimate_cents: estimateCents(req), spend_remaining_usd: 48.2, modules }, 200);
}

export function get(id: string): Promise<Report> {
  const r = runs.get(id) ?? seeded(id);
  return delay(build(r), 150);
}

/** A report id that is not in memory (a reload, a shared link) plays as an already finished run. */
function seeded(id: string): Run {
  const r: Run = {
    id, t0: Date.now() - 60_000, cancelAt: null, created_by: 'you (sample)',
    req: { vin: '4T1BF1FK2EU336816', modules: MODULES.filter((m) => m.defaultOn || m.id === 'price.methods').map((m) => m.id),
           repair_usd: 1500, refresh: {}, confirm_spend: false, lang: 'en' },
  };
  runs.set(id, r);
  return r;
}

export function list(q: { mine: boolean; vin?: string; page: number; size: number }): Promise<ReportList> {
  if (!runs.size) seeded('mock-golden-camry');
  const items = [...runs.values()].map(build)
    .filter((r) => !q.vin || r.vin.includes(q.vin.toUpperCase()))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((r) => ({ id: r.id, vin: r.vin, status: r.status, created_at: r.created_at, finished_at: r.finished_at,
                   modules: Object.keys(r.modules) as ModuleId[], verdict: r.summary?.verdict?.code ?? null,
                   spend_cents: r.spend_cents, created_by: r.created_by }));
  return delay({ items: items.slice((q.page - 1) * q.size, q.page * q.size), total: items.length, page: q.page, size: q.size });
}

export function cancel(id: string): Promise<{ id: string; status: string }> {
  const r = runs.get(id);
  if (r && r.cancelAt === null) r.cancelAt = Date.now();
  return delay<{ id: string; status: string }>({ id, status: 'cancelled' });
}

export function vehicles(q: string) {
  const all = [
    { vin: '4T1BF1FK2EU336816', year: 2014, make: 'Toyota', model: 'Camry' },
    { vin: '1HGCR2F3XFA027534', year: 2015, make: 'Honda', model: 'Accord' },
  ];
  return delay(all.filter((v) => v.vin.includes(q.toUpperCase())), 120);
}

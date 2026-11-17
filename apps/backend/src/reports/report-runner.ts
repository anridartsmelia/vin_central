import { ForbiddenException, Inject, Injectable, Logger, ConflictException, BadRequestException, OnModuleDestroy } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { AuditEntry } from '../audit/audit.service';
import {
  DEFAULT_REUSE_DAYS,
  MODULES,
  ModuleId,
  ModuleStatus,
  NATIVE_SOURCE_ROLES,
  PaidSource,
  SPEND_SOURCE,
} from './report-catalog';
import { maskForRole } from './report-dealers';
import { GatewayAnswer, ReportActor, ReportStepError } from './report-gateway';
import type { ReportPort } from './report-providers';
import type { ReportParams } from './report-request';
import type { ReportRow, ReportStorePort } from './report-store';
import { buildSummary, finalStatus } from './report-summary';

export const REPORT_STORE = Symbol('REPORT_STORE');
export const REPORT_PORT = Symbol('REPORT_PORT');

/** One module's state as stored and served (vin-report.md section 3.2). */
export interface ModuleState {
  status: ModuleStatus;
  reason: string | null;
  message?: string | null;
  started_at: string | null;
  finished_at: string | null;
  ms: number | null;
  source: string;
  route_id: string;
  data_date: string | null;
  stale: boolean;
  validation: string | null;
  reused: boolean | null;
  cost_cents: number;
}

export function initialState(id: ModuleId): ModuleState {
  const d = MODULES[id];
  return {
    status: 'queued', reason: null, started_at: null, finished_at: null, ms: null, source: d.source, route_id: d.routeId,
    data_date: null, stale: false, validation: d.notValidated ? 'not_validated' : null, reused: null, cost_cents: 0,
  };
}

interface StepOut {
  status?: ModuleStatus;
  reason?: string | null;
  message?: string | null;
  result?: unknown;
  data_date?: string | null;
  stale?: boolean;
  validation?: string | null;
  reused?: boolean | null;
  cost_cents?: number;
}

interface Ctx {
  row: ReportRow;
  id: string;
  vin: string;
  actor: ReportActor;
  params: ReportParams;
  modules: Set<string>;
  states: Record<string, ModuleState>;
  results: Record<string, unknown>;
  snapshots: Set<string>;
  memo: Map<string, Promise<GatewayAnswer>>;
  cancelled: boolean;
  make: string | null;
  model: string | null;
  year: number | null;
  unit: string | null;
  segment: string | null;
  paidRefreshed: boolean;
  persistChain: Promise<void>;
  /** The row was ended by another process (lease recovery): nothing more is written to it. */
  lost?: boolean;
  /** When the cancel flag was last read from the database (cancelSeen). */
  cancelReadAt?: number;
}

/** How often a module waiting for an answer looks for a cancel (ms; REPORT_CANCEL_POLL_MS, 200..10000, default 1000). */
const CANCEL_POLL_MS = (() => {
  const n = Number(process.env.REPORT_CANCEL_POLL_MS);
  return Number.isFinite(n) && n >= 200 && n <= 10_000 ? Math.floor(n) : 1000;
})();

function envSeconds(name: string, dflt: number, min: number, max: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= min && n <= max ? Math.floor(n) : dflt;
}

/** Per-module time limits (section 2.1): light reads, heavy gateway calls incl. a 202 followed for 120 s, CarFax and AI polls. */
const TIMEOUT_MS: Record<ModuleId, number> = {
  'facts.vehicle': 150_000,
  'facts.history': 20_000,
  'facts.nhtsa': 30_000,
  'collect.apiauctions': 60_000,
  'collect.carfax': 8 * 60_000,
  'collect.autohelperbot': 10_000,
  'price.verdict': 150_000,
  'price.bid_limit': 150_000,
  'price.resale': 150_000,
  'price.new': 150_000,
  'price.auction': 150_000,
  'price.time_to_sell': 150_000,
  'price.profit': 150_000,
  'price.methods': 60_000,
  'market.forward': 150_000,
  'market.trend': 60_000,
  'market.signals': 150_000,
  'market.listings': 20_000,
  'dealers.buyers': 30_000,
  'dealers.lots': 30_000,
  'ai.guarantee': 7 * 60_000,
};

const RESULTS_CAP_BYTES = 2 * 1024 * 1024;
const AI_POLL_MS = Number(process.env.REPORT_AI_POLL_MS) > 0 ? Number(process.env.REPORT_AI_POLL_MS) : 3000;
const AI_WAIT_MS = 6 * 60_000;
const VIN_AUDITED_ROUTES = new Set(['vin.answer', 'vin.profile', 'vin.prices', 'lab.vinprice']);

/** Paid calls of the same VIN and source are made once per process at a time; a second report waits for the first (section 2.6). */
const inFlightPaid = new Map<string, Promise<unknown>>();
function singleFlight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const hit = inFlightPaid.get(key) as Promise<T> | undefined;
  if (hit) return hit;
  const p = fn().finally(() => inFlightPaid.delete(key));
  inFlightPaid.set(key, p);
  return p;
}

const iso = (d: unknown): string | null => {
  if (!d) return null;
  const t = d instanceof Date ? d : new Date(String(d));
  return Number.isFinite(t.getTime()) ? t.toISOString() : null;
};
const day = (d: unknown): string | null => {
  if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
  const s = iso(d);
  return s ? s.slice(0, 10) : null;
};
const ageDays = (d: unknown): number => {
  const s = iso(d);
  return s ? (Date.now() - new Date(s).getTime()) / 86_400_000 : Infinity;
};
const num = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
};
const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

/** A shallow copy without the bulky raw documents (photos travel by URL, never bytes). */
function slim(row: unknown): Record<string, unknown> | null {
  if (!row || typeof row !== 'object') return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row as Record<string, unknown>)) {
    if (k === 'raw' || k === 'text' || k === 'filePath') continue;
    if (v instanceof Date) out[k] = v.toISOString();
    else if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) out[k] = v;
  }
  return out;
}

function photosOf(apiRaw: unknown, ahbRaw: unknown): string[] {
  const out: string[] = [];
  const a = Array.isArray(apiRaw) ? (apiRaw[0] as any)?.car_photo?.photo : null;
  if (Array.isArray(a)) for (const u of a) if (typeof u === 'string') out.push(u);
  const h = (ahbRaw as any)?.photos;
  if (Array.isArray(h)) for (const u of h) if (typeof u === 'string') out.push(u);
  return [...new Set(out)].filter((u) => /^https?:\/\//i.test(u)).slice(0, 40);
}

function capResults(results: Record<string, unknown>): Record<string, unknown> {
  let size = Buffer.byteLength(JSON.stringify(results));
  if (size <= RESULTS_CAP_BYTES) return results;
  const out = { ...results };
  const bySize = Object.keys(out)
    .filter((k) => !k.startsWith('_'))
    .map((k) => [k, Buffer.byteLength(JSON.stringify(out[k] ?? null))] as const)
    .sort((a, b) => b[1] - a[1]);
  for (const [k, n] of bySize) {
    if (size <= RESULTS_CAP_BYTES) break;
    out[k] = { truncated: true, reason: 'The stored report is capped at 2 MB; this section was too large.' };
    size -= n;
  }
  return out;
}

/** How long the statistical verdict and bid limit wait for the lab's price answer after stage 3 (statLate). */
const STAT_LATE_MS = 60_000;
const DEAL_VALIDATION = { status: 'not_validated', rests_on: ['resale', 'auction'], unvalidated: ['auction'] };

/** One target's band as the report stores it. The library writes quantiles under q {q05..q95} (at the sale date when it has one), older answers flat. */
export function bandOf(t: any, target: 'resale' | 'new' | 'auction') {
  const ch = t?.champion ?? {};
  const at = ch.at_sale ?? ch.at_arrival ?? ch;
  const pick = (...ks: string[]) => {
    for (const k of ks) {
      const v = num(at?.q?.[k] ?? at?.[k] ?? ch?.q?.[k] ?? ch?.[k]);
      if (v !== null) return Math.round(v);
    }
    return null;
  };
  return {
    p50: pick('median', 'q50', 'p50', 'central'),
    p10: pick('q10', 'p10', 'low', 'lo'),
    p90: pick('q90', 'p90', 'high', 'hi'),
    currency: 'USD',
    expected_sale_date: t?.sale?.date ?? null,
    approach: ch.approach ?? null,
    why: ch.why ?? null,
    backtest: t?.backtest ?? null,
    thin: target === 'new' ? !!(t?.identity?.thin ?? t?.thin) : undefined,
  };
}

// ---- statistical mode: each price module's figure from the answer's `statistical` block (see ReportRunner.statBlock) ----------------
// Shapes are the default figure's, so the web app draws both with the same parts, plus who made the figure (`method`) and its working
// (`math`). {ok:false, reason} when the lab says there is none; null when there is no block at all.

/** The families statistical mode may show (features/car/priceMode.ts STAT_FAMILIES): a figure from any other is never stored. */
export const STAT_FAMILIES: readonly string[] = ['statistical', 'baseline'];
type StatFigure = 'resale' | 'new' | 'auction' | 'time_to_sell' | 'max_bid' | 'deal';
type StatPart = Record<string, unknown> & { ok: boolean };

const statNo = (reason: unknown, dflt: string): StatPart => ({ ok: false, reason: String(reason ?? dflt).slice(0, 300) });

function statOf(s: any, figure: StatFigure): StatPart | null {
  if (!s || typeof s !== 'object') return null;
  if (s.ok !== true) return statNo(s.reason, 'No statistical figures for this car.');
  return { ok: true, method: s.methods?.[figure] ?? null, math: s.math?.[figure] ?? null, acceptance_date: s.acceptance_date ?? null };
}

export function statTarget(s: any, target: 'resale' | 'new' | 'auction'): StatPart | null {
  const base = statOf(s, target);
  if (!base?.ok) return base;
  const st = s.targets?.[target];
  if (!st?.ok) return { ...statNo(st?.reason, `No statistical ${target} figure for this car.`), method: base.method };
  const family = st.champion?.family ?? null;
  if (!STAT_FAMILIES.includes(family)) return statNo(null, 'This figure is not from a statistical method, so it is not shown in statistical mode.');
  return { ...base, ...bandOf(st, target), family, role: st.champion?.role ?? null };
}

/** The statistical bid limit, with the same 'repair not known yet' rule as the default one (priceBidLimit). */
export function statBid(s: any, repair: number | null): StatPart | null {
  const base = statOf(s, 'max_bid');
  if (!base?.ok) return base;
  const m = s.max_bid;
  if (!m || typeof m !== 'object') return statNo(null, 'No statistical bid limit for this car.');
  const comp = m.components && typeof m.components === 'object' ? m.components : {};
  const before = num(m.before_repair);
  const out: StatPart = {
    ...base,
    usable: !!m.usable && num(m.max_bid) !== null,
    max_bid: num(m.max_bid),
    before_repair: before,
    repair_usd: repair,
    basis: m.resale_basis ?? null,
    // the default bid's components name the central resale `resale`; the statistical block calls it `resale_central`
    components: { ...comp, resale: comp.resale ?? comp.resale_central ?? null },
    reason: Array.isArray(m.blocking) && m.blocking.length ? String(m.blocking[0]).slice(0, 300) : null,
  };
  if (repair !== null) return out;
  if (before === null) return { ...out, usable: false };
  return { ...out, usable: true, max_bid: Math.max(0, Math.round(before)), basis: 'before_repairs', repair_known: false };
}

/**
 * The verdict statistical mode gives, in the default verdict's shape: bid up to the statistical limit (before repairs when no repair
 * is entered, as beforeRepairsVerdict), do not bid when even that cannot pay, walk away when a bid the engine used is already above it.
 * The live bid is a fact about the auction, not a price, so it is the default verdict's own.
 */
export function statVerdict(s: any, repair: number | null, liveBid: any): StatPart | null {
  const bid = statBid(s, repair);
  if (!bid?.ok) return bid;
  const limit = bid.usable ? num(bid.max_bid) : null;
  const seen = liveBid?.present && liveBid.decision_use === 'used' ? num(liveBid.amount_seen_usd) : null;
  const head = limit === null ? { call: 'unknown', headline_code: 'cannot_value' }
    : limit <= 0 ? { call: 'no-bid', headline_code: 'no_bid', max_bid: 0 }
    : seen !== null && seen > limit ? { call: 'no-bid', headline_code: 'walk_away', max_bid: limit }
    : { call: 'bid', headline_code: 'bid_up_to', max_bid: limit };
  const reasons: unknown[] = [];
  if (repair === null && limit !== null && limit > 0) reasons.push({ code: 'before_repair', vars: { v: limit }, text: 'This is the most to pay before repairs; every dollar of repair comes off it.' });
  const sentence = s.deal?.verdict?.sentence;
  if (typeof sentence === 'string' && sentence) reasons.push({ code: 'statistical_deal', text: sentence.slice(0, 600) });
  return {
    ok: true,
    method: bid.method,
    verdict: { ...head, reason_codes: reasons, risks: [], live_bid: liveBid ?? null, repair_basis: repair === null ? 'before_repairs' : 'entered',
               validation: { status: 'not_validated' } },
  };
}

export function statTimeToSell(s: any): StatPart | null {
  const base = statOf(s, 'time_to_sell');
  if (!base?.ok) return base;
  const months = num(s.max_bid?.months_to_sell ?? s.math?.time_to_sell?.value);
  if (months === null) return { ...statNo(null, 'No statistical time-to-sell estimate for this car.'), math: base.math };
  return { ...base, months: Math.round(months * 10) / 10, expected_sale_date: s.targets?.resale?.sale?.date ?? null };
}

export function statDeal(s: any): StatPart | null {
  const base = statOf(s, 'deal');
  if (!base?.ok) return base;
  if (!s.deal || typeof s.deal !== 'object' || s.deal.ok === false) return { ...statNo(s.deal?.reason, 'No statistical profit figure for this car.'), math: base.math };
  return { ...base, deal: s.deal, deal_validation: DEAL_VALIDATION };
}

/**
 * The in-process report runner (section 2.1): at most 2 reports run at once per process, each module has a time limit, a cancel
 * skips what has not started (a call in flight finishes, a paid one is booked and stored), and a restart marks unfinished modules
 * failed(interrupted). A paid step is never repeated automatically: a re-run is a new report, and its REUSE picks up the data.
 */
@Injectable()
export class ReportRunner implements OnModuleDestroy {
  private readonly log = new Logger('ReportRunner');
  private readonly queue: string[] = [];
  private readonly running = new Map<string, Ctx>();
  readonly maxConcurrent: number;
  /** Random id of this process on the rows it holds (ops.vin_report.runner_id): no host name, no address. */
  readonly runnerId = `r-${randomBytes(8).toString('hex')}`;
  readonly leaseSeconds = envSeconds('REPORT_LEASE_SECONDS', 90, 10, 3600);
  readonly heartbeatSeconds = Math.min(envSeconds('REPORT_HEARTBEAT_SECONDS', 15, 1, 600), Math.max(1, Math.floor(this.leaseSeconds / 3)));
  private timers: NodeJS.Timeout[] = [];

  constructor(
    @Inject(REPORT_STORE) private readonly store: ReportStorePort,
    @Inject(REPORT_PORT) private readonly port: ReportPort,
  ) {
    const n = Number(process.env.REPORT_CONCURRENCY);
    this.maxConcurrent = Number.isInteger(n) && n > 0 && n <= 8 ? n : 2;
  }

  /**
   * Starts the lease renewal of the reports this process holds and (unless `sweep` is false) the periodic recovery of reports whose
   * holder died. Called once at boot by ReportsService; the unit tests drive heartbeat()/recover() directly.
   */
  startLease(o: { sweep?: boolean; sweepSeconds?: number } = {}): void {
    if (this.timers.length) return;
    const hb = setInterval(() => void this.heartbeat(), this.heartbeatSeconds * 1000);
    hb.unref?.();
    this.timers.push(hb);
    if (o.sweep !== false) {
      const every = Math.max(10, o.sweepSeconds ?? Math.min(60, this.leaseSeconds));
      const sw = setInterval(() => {
        this.recover().then(
          (n) => n && this.log.warn(`${n} report(s) whose runner stopped renewing its lease were marked interrupted`),
          (e) => this.log.warn(`report recovery sweep failed: ${(e as Error)?.message ?? e}`),
        );
      }, every * 1000);
      sw.unref?.();
      this.timers.push(sw);
    }
  }

  onModuleDestroy(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }

  /**
   * Renews the lease of every report this process holds (queued in memory or running). A report the database no longer lists as
   * queued/running was ended elsewhere (recovered after a long database outage, say): this process stops working on it, as on a
   * cancel, so it never writes over the recovered row with a second, different ending. A failed renewal only logs.
   */
  async heartbeat(): Promise<void> {
    const ids = [...new Set([...this.queue, ...this.running.keys()])];
    if (!ids.length || !this.store.heartbeat) return;
    let alive: string[];
    try {
      alive = await this.store.heartbeat(this.runnerId, ids);
    } catch (e) {
      this.log.warn(`report lease not renewed: ${(e as Error)?.message ?? e}`);
      return;
    }
    if (!Array.isArray(alive)) return;
    const keep = new Set(alive);
    for (const id of ids) {
      if (keep.has(id)) continue;
      const i = this.queue.indexOf(id);
      if (i >= 0) this.queue.splice(i, 1);
      const ctx = this.running.get(id);
      if (ctx) {
        ctx.cancelled = true;
        ctx.lost = true;
      }
    }
  }

  /** For tests and the hand-off: what this process is doing. */
  stats() {
    return { queued: this.queue.length, running: this.running.size };
  }

  enqueue(id: string): void {
    if (this.queue.includes(id) || this.running.has(id)) return;
    this.queue.push(id);
    this.pump();
  }

  /** Marks a running report of THIS process cancelled (the database flag covers the other replicas between stages). */
  cancelLocal(id: string): boolean {
    const i = this.queue.indexOf(id);
    if (i >= 0) this.queue.splice(i, 1);
    const ctx = this.running.get(id);
    if (ctx) ctx.cancelled = true;
    return i >= 0;
  }

  /** Resolves when nothing is queued or running (tests). */
  async idle(timeoutMs = 30_000): Promise<void> {
    const end = Date.now() + timeoutMs;
    while (this.queue.length || this.running.size) {
      if (Date.now() > end) throw new Error('runner did not go idle');
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  private pump(): void {
    while (this.running.size < this.maxConcurrent && this.queue.length) {
      const id = this.queue.shift() as string;
      // placeholder so the size check counts it before the row is read
      this.running.set(id, null as unknown as Ctx);
      void this.start(id)
        .catch((e) => this.log.error(`report ${id} crashed: ${(e as Error)?.message ?? e}`))
        .finally(() => {
          this.running.delete(id);
          this.pump();
        });
    }
  }

  private async start(id: string): Promise<void> {
    const row = await this.store.get(id);
    if (!row || row.status !== 'queued') return;
    const states: Record<string, ModuleState> = {};
    for (const m of row.modules) states[m] = { ...initialState(m as ModuleId), ...(row.module_state?.[m] ?? {}) };
    const ctx: Ctx = {
      row,
      id,
      vin: row.vin,
      actor: { id: row.created_by_id, email: row.created_by, role: row.created_role },
      params: { ...row.params, reuse_days: { ...DEFAULT_REUSE_DAYS, ...(row.params.reuse_days ?? {}) } },
      modules: new Set(row.modules),
      states,
      results: {},
      snapshots: new Set(),
      memo: new Map(),
      cancelled: !!row.cancel_requested_at,
      make: null,
      model: null,
      year: null,
      unit: null,
      segment: null,
      paidRefreshed: false,
      persistChain: Promise.resolve(),
    };
    this.running.set(id, ctx);
    await this.store.patch(id, { status: 'running', started: true, module_state: states });
    try {
      await this.execute(ctx);
    } catch (e) {
      this.log.error(`report ${id}: ${(e as Error)?.message ?? e}`);
      for (const s of Object.values(ctx.states)) {
        if (s.status === 'queued' || s.status === 'running') Object.assign(s, { status: 'failed', reason: 'internal_error', finished_at: new Date().toISOString() });
      }
    }
    await this.finish(ctx);
  }

  // ------------------------------------------------------------------------------------------------------------------ stages
  private async execute(ctx: Ctx): Promise<void> {
    // stage 1
    await this.step(ctx, 'facts.vehicle', () => this.factsVehicle(ctx));
    // stage 2 (parallel)
    await Promise.all([
      this.step(ctx, 'collect.apiauctions', () => this.collectApiauctions(ctx)),
      this.step(ctx, 'collect.carfax', () => this.collectCarfax(ctx)),
      this.step(ctx, 'facts.nhtsa', () => this.factsNhtsa(ctx)),
      this.step(ctx, 'collect.autohelperbot', () => this.collectAhb(ctx)),
    ]);
    // a paid collection can change what the Oracle knows: the shared answers are asked again in stage 3
    if (ctx.paidRefreshed) ctx.memo.clear();
    // collection may have created the profile: stage 1 is re-tried once
    if (ctx.states['facts.vehicle'].status !== 'done' && !ctx.cancelled) {
      ctx.states['facts.vehicle'] = initialState('facts.vehicle');
      await this.step(ctx, 'facts.vehicle', () => this.factsVehicle(ctx));
    }
    // stage 3: DB reads in parallel; gateway modules at most 2 at once for this report
    const gw: [ModuleId, () => Promise<StepOut>][] = [
      ['price.verdict', () => this.priceVerdict(ctx)],
      ['price.resale', () => this.priceTarget(ctx, 'resale')],
      ['price.bid_limit', () => this.priceBidLimit(ctx)],
      ['price.auction', () => this.priceTarget(ctx, 'auction')],
      ['price.new', () => this.priceTarget(ctx, 'new')],
      ['price.time_to_sell', () => this.priceTimeToSell(ctx)],
      ['market.forward', () => this.marketForward(ctx)],
      ['market.trend', () => this.marketTrend(ctx)],
      ['market.signals', () => this.marketSignals(ctx)],
      ['price.methods', () => this.priceMethods(ctx)],
    ];
    const db: Promise<void>[] = [
      this.step(ctx, 'facts.history', () => this.factsHistory(ctx)),
      this.step(ctx, 'market.listings', () => this.marketListings(ctx)),
      this.step(ctx, 'dealers.buyers', () => this.dealersBuyers(ctx)),
      this.step(ctx, 'dealers.lots', () => this.dealersLots(ctx)),
    ];
    await Promise.all([...db, this.pool(gw.filter(([id]) => ctx.modules.has(id)), 2, ctx)]);
    await this.step(ctx, 'price.profit', () => this.priceProfit(ctx));
    await this.statLate(ctx);
    // stage 4
    await this.step(ctx, 'ai.guarantee', () => this.aiGuarantee(ctx));
  }

  private async pool(tasks: [ModuleId, () => Promise<StepOut>][], n: number, ctx: Ctx): Promise<void> {
    let i = 0;
    const worker = async () => {
      while (i < tasks.length) {
        const [id, fn] = tasks[i++];
        await this.step(ctx, id, fn);
      }
    };
    await Promise.all(Array.from({ length: Math.min(n, tasks.length) }, worker));
  }

  /** isCancelled for the in-flight watch: the database flag (set by any replica) is read at most once per CANCEL_POLL_MS per report. */
  private async cancelSeen(ctx: Ctx): Promise<boolean> {
    if (ctx.cancelled) return true;
    const now = Date.now();
    if (now - (ctx.cancelReadAt ?? 0) < CANCEL_POLL_MS) return false;
    ctx.cancelReadAt = now;
    return this.isCancelled(ctx);
  }

  private async isCancelled(ctx: Ctx): Promise<boolean> {
    if (ctx.cancelled) return true;
    try {
      if (await this.store.cancelRequested(ctx.id)) ctx.cancelled = true;
    } catch {
      /* a failed read is not a cancel */
    }
    return ctx.cancelled;
  }

  private async step(ctx: Ctx, id: ModuleId, fn: () => Promise<StepOut>): Promise<void> {
    if (!ctx.modules.has(id)) return;
    const st = ctx.states[id];
    if (st.status !== 'queued') return;
    const now = () => new Date().toISOString();
    if (await this.isCancelled(ctx)) {
      Object.assign(st, { status: 'skipped', reason: 'cancelled', finished_at: now() });
      return this.persist(ctx);
    }
    if (id !== 'ai.guarantee') {
      for (const d of MODULES[id].dependsOn) {
        if (!ctx.modules.has(d)) continue;
        if (ctx.states[d].status !== 'done') {
          Object.assign(st, { status: 'skipped', reason: d === 'facts.vehicle' ? 'no_profile' : `dependency:${d}`, finished_at: now() });
          return this.persist(ctx);
        }
      }
    }
    const t0 = Date.now();
    Object.assign(st, { status: 'running', started_at: now() });
    await this.persist(ctx);
    let out: StepOut;
    let timer: NodeJS.Timeout | undefined;
    let watch: NodeJS.Timeout | undefined;
    const racers: Promise<StepOut>[] = [
      fn(),
      new Promise<StepOut>((_, rej) => {
        timer = setTimeout(() => rej(new ReportStepError('upstream_timeout', `No answer within ${Math.round(TIMEOUT_MS[id] / 1000)} s.`)), TIMEOUT_MS[id]);
      }),
    ];
    // A cancel stops a FREE module that is still waiting for its answer (its result is dropped; the read itself may still finish
    // upstream). A PAID module that has started (CarFax, APIAuctions, the AI decision) is never abandoned: the call was made and is
    // booked, so it runs to its end and its result is stored (and reused by a later report).
    if (!MODULES[id].paid) {
      racers.push(
        new Promise<StepOut>((_, rej) => {
          watch = setInterval(() => {
            void this.cancelSeen(ctx).then((c) => {
              if (c) rej(new ReportStepError('cancelled', 'Stopped by the cancel before its answer arrived.', 'skipped'));
            });
          }, CANCEL_POLL_MS);
        }),
      );
    }
    try {
      out = await Promise.race(racers);
    } catch (e) {
      if (e instanceof ReportStepError) {
        // a paid call that failed after it was booked still carries its cost (`cost`, set by paid()/aiGuarantee())
        out = { status: e.state, reason: e.reason, message: e.message, result: e.payload, cost_cents: Number((e as { cost?: number }).cost) || 0 };
      } else {
        this.log.warn(`report ${ctx.id} ${id}: ${(e as Error)?.message ?? e}`);
        out = { status: 'failed', reason: 'internal_error', message: 'The module failed; quote the report id.' };
      }
    } finally {
      if (timer) clearTimeout(timer);
      if (watch) clearInterval(watch);
    }
    if (out.result !== undefined) {
      ctx.results[id] = id.startsWith('dealers.') ? maskForRole(out.result, ctx.actor.role) : out.result;
    }
    Object.assign(st, {
      status: out.status ?? 'done',
      reason: out.reason ?? null,
      message: out.message ?? null,
      finished_at: now(),
      ms: Date.now() - t0,
      data_date: out.data_date ?? st.data_date,
      stale: out.stale ?? false,
      validation: out.validation !== undefined ? out.validation : st.validation,
      reused: out.reused !== undefined ? out.reused : st.reused,
      cost_cents: out.cost_cents ?? 0,
    });
    await this.persist(ctx);
  }

  private persist(ctx: Ctx): Promise<void> {
    // writes are chained so an older snapshot of the state never lands after a newer one
    ctx.persistChain = ctx.persistChain
      .then(() => (ctx.lost ? undefined : this.store.patch(ctx.id, { module_state: ctx.states, results: capResults(ctx.results) })))
      .catch((e) => this.log.warn(`report ${ctx.id}: progress not stored: ${(e as Error)?.message ?? e}`));
    return ctx.persistChain;
  }

  private async finish(ctx: Ctx): Promise<void> {
    if (ctx.lost) {
      await ctx.persistChain;
      this.log.warn(`report ${ctx.id} was ended by another process (lease expired); this process stopped working on it`);
      return;
    }
    const cancelled = ctx.cancelled || (await this.isCancelled(ctx));
    for (const s of Object.values(ctx.states)) {
      if (s.status === 'queued') Object.assign(s, { status: 'skipped', reason: cancelled ? 'cancelled' : 'not_run', finished_at: new Date().toISOString() });
    }
    const snaps = [...ctx.snapshots];
    ctx.results._report = { snapshot_mixed: snaps.length > 1, snapshots: snaps };
    const summary = buildSummary(ctx.results as Record<string, any>, ctx.states, ctx.params);
    const spend = Object.values(ctx.states).reduce((a, s) => a + (s.cost_cents || 0), 0);
    await ctx.persistChain;
    await this.store.patch(ctx.id, {
      status: finalStatus(ctx.states, cancelled),
      module_state: ctx.states,
      results: capResults(ctx.results),
      summary,
      snapshot_set_id: snaps[0] ?? null,
      spend_cents: spend,
      finished: true,
    });
  }

  /**
   * Recovery (boot, then every minute on every replica): a report left queued or running by a process that stopped renewing its lease
   * (ops.vin_report.heartbeat_at older than REPORT_LEASE_SECONDS, default 90) ends; its unfinished modules are failed(interrupted).
   * A report another live replica holds is left alone: its lease is fresh. Nothing is re-run, so a paid step is never repeated
   * automatically; the end is written only while the lease is still expired (patchIfStale), so a holder that renewed meanwhile wins.
   * `leaseSeconds` is for tests (0: every unfinished row not held by THIS process).
   */
  async recover(o: { leaseSeconds?: number } = {}): Promise<number> {
    const lease = o.leaseSeconds ?? this.leaseSeconds;
    const rows = await this.store.unfinished(lease);
    let n = 0;
    for (const row of rows) {
      if (this.running.has(row.id) || this.queue.includes(row.id)) continue;
      const states: Record<string, ModuleState> = {};
      for (const m of row.modules) {
        const s = { ...initialState(m as ModuleId), ...(row.module_state?.[m] ?? {}) } as ModuleState;
        if (s.status === 'queued' || s.status === 'running') Object.assign(s, { status: 'failed', reason: 'interrupted', finished_at: new Date().toISOString() });
        states[m] = s;
      }
      const results = row.results ?? {};
      const summary = buildSummary(results, states, row.params);
      const patch = {
        status: row.cancel_requested_at ? 'cancelled' : finalStatus(states, false),
        module_state: states,
        summary,
        spend_cents: Object.values(states).reduce((a, s) => a + (s.cost_cents || 0), 0),
        finished: true,
      };
      if (this.store.patchIfStale) {
        if (await this.store.patchIfStale(row.id, lease, patch)) n++;
      } else {
        await this.store.patch(row.id, patch);
        n++;
      }
    }
    return n;
  }

  // ------------------------------------------------------------------------------------------------------------------ helpers
  private async audit(ctx: Ctx, action: string, resourceType: string, resourceId: string, detail: Record<string, unknown> = {}): Promise<void> {
    const e: AuditEntry = {
      actor: ctx.actor.email, actorRole: ctx.actor.role, action, resourceType, resourceId, outcome: 'ok',
      detail: { ...detail, report_id: ctx.id, via: 'reports' },
    };
    try {
      await this.port.audit([e]);
    } catch (err) {
      this.log.warn(`report ${ctx.id}: audit row ${action} not stored: ${(err as Error)?.message ?? err}`);
    }
  }

  private async gw(ctx: Ctx, routeId: string, params: Record<string, string | number | boolean | null | undefined>, memoKey?: string): Promise<GatewayAnswer> {
    const run = async () => {
      const a = await this.port.gateway(routeId, params, ctx.actor);
      if (a.meta.snapshotSetId) ctx.snapshots.add(a.meta.snapshotSetId);
      if (VIN_AUDITED_ROUTES.has(routeId)) await this.audit(ctx, routeId, 'vin', ctx.vin);
      return a;
    };
    if (!memoKey) return run();
    let p = ctx.memo.get(memoKey);
    if (!p) {
      p = run();
      ctx.memo.set(memoKey, p);
      p.catch(() => undefined);
    }
    return p;
  }

  private vinAnswer(ctx: Ctx): Promise<GatewayAnswer> {
    return this.gw(ctx, 'vin.answer', { vin: ctx.vin, as_of: ctx.params.as_of, repair: ctx.params.repair_usd ?? undefined, lang: ctx.params.lang }, 'vin.answer');
  }

  private vinprice(ctx: Ctx): Promise<GatewayAnswer> {
    return this.gw(ctx, 'lab.vinprice', { vin: ctx.vin, as_of: ctx.params.as_of, repair: ctx.params.repair_usd ?? undefined, lang: ctx.params.lang }, 'lab.vinprice');
  }

  /**
   * Statistical mode (features/car/priceMode.ts, 2026-10-26): the price answer's `statistical` block, every price figure again from
   * statistical methods only, with the working. Each price module stores its own figure from it beside the default one, so the full
   * report can show either mode without asking the lab again. Never fails a module: null when the lab sent no block (an older lab)
   * or could not be asked (the default figure then carries the error, or does not need this answer).
   */
  private async statBlock(ctx: Ctx, maxMs?: number): Promise<any | null> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const ask = this.vinprice(ctx);
      const a = maxMs === undefined ? await ask
        : await Promise.race([ask, new Promise<null>((r) => { timer = setTimeout(() => r(null), maxMs); })]);
      const s = a?.body?.statistical;
      return s && typeof s === 'object' ? s : null;
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * The verdict and the bid limit read vin.answer, not the lab's price answer, so their statistical counterparts are added once
   * stage 3 is over (the price targets and the profit have usually asked the lab by then: the answer is shared). This never holds up
   * or fails the default figure; a lab that has not answered within STAT_LATE_MS (or sent no block) leaves them null.
   */
  private async statLate(ctx: Ctx): Promise<void> {
    const ids = (['price.verdict', 'price.bid_limit'] as ModuleId[]).filter((id) => ctx.states[id]?.status === 'done' && ctx.results[id]);
    if (!ids.length || ctx.cancelled) return;
    const s = await this.statBlock(ctx, STAT_LATE_MS);
    const repair = ctx.params.repair_usd;
    for (const id of ids) {
      const r = ctx.results[id] as Record<string, any>;
      r.statistical = !s ? null : id === 'price.verdict' ? statVerdict(s, repair, r.verdict?.live_bid ?? null) : statBid(s, repair);
    }
    await this.persist(ctx);
  }

  private roleOk(routeId: string, role: string): boolean {
    const native = NATIVE_SOURCE_ROLES[routeId];
    if (native) return (native as readonly string[]).includes(role);
    return this.port.mayCallGateway(routeId, role);
  }

  private needProfile(ctx: Ctx): void {
    if (!ctx.make || !ctx.model) throw new ReportStepError('no_profile', 'This VIN has no resolved make and model.', 'skipped');
  }

  private needUnit(ctx: Ctx): void {
    if (!ctx.unit && !ctx.segment) throw new ReportStepError('no_profile', 'This car could not be matched to a model unit or segment.', 'skipped');
  }

  // ------------------------------------------------------------------------------------------------------------------ group A
  private async factsVehicle(ctx: Ctx): Promise<StepOut> {
    const rec = await this.port.vehicle(ctx.vin);
    let profile: any = null;
    let answer: any = null;
    try {
      profile = (await this.gw(ctx, 'vin.profile', { vin: ctx.vin })).body?.profile ?? null;
    } catch {
      /* the Oracle profile is optional for this module */
    }
    try {
      answer = (await this.vinAnswer(ctx)).body;
    } catch {
      /* unit and segment stay unknown; price.* will report the reason themselves */
    }
    const v = rec?.vehicle ?? null;
    ctx.make = v?.make ?? profile?.make ?? answer?.profile?.make ?? null;
    ctx.model = v?.model ?? profile?.model ?? answer?.profile?.model ?? null;
    ctx.year = num(v?.year ?? profile?.year ?? answer?.profile?.year);
    ctx.unit = answer?.match?.unit ?? null;
    ctx.segment = answer?.match?.segment ?? null;
    await this.audit(ctx, 'vehicles.get', 'vin', ctx.vin);
    if (!rec && !(profile && profile.found)) {
      throw new ReportStepError('no_profile', 'Neither vin-central nor the VIN Oracle knows this VIN yet.', 'skipped');
    }
    return {
      result: {
        vehicle: slim(v),
        attributes: rec?.attributes ?? null,
        profile,
        unit_key: ctx.unit,
        segment: ctx.segment,
        match: answer?.match ?? null,
        held: rec
          ? {
              copart: (rec.copartLots ?? []).length,
              iaai: (rec.iaaiLots ?? []).length,
              apiauctions: !!rec.apiAuctions,
              nhtsa: !!rec.nhtsa,
              carfax: rec.carfax?.status === 'Success',
              autohelperbot: !!rec.autohelperbot,
            }
          : null,
      },
      data_date: day(v?.lastUpdated) ?? day(answer?.meta?.data_as_of),
    };
  }

  private async factsHistory(ctx: Ctx): Promise<StepOut> {
    const rec = await this.port.vehicle(ctx.vin);
    if (!rec) throw new ReportStepError('no_profile', 'vin-central holds no record of this VIN.', 'skipped');
    let runs: any[] = [];
    try {
      runs = (await this.port.runs(ctx.vin)).map(slim) as any[];
    } catch {
      runs = [];
    }
    const copart = (rec.copartLots ?? []).slice(0, 30).map(slim);
    const iaai = (rec.iaaiLots ?? []).slice(0, 30).map(slim);
    const api = rec.apiAuctions;
    const apiLots = Array.isArray(api?.raw)
      ? (api.raw as any[]).slice(0, 20).map((r) => ({
          auction_name: r?.auction_name ?? null, lot_number: r?.lot_number ?? null, sale_date: r?.sale_date ?? r?.auction_date ?? null,
          location: r?.location ?? null, odometer: r?.odometer ?? null, primary_damage: r?.primary_damage ?? r?.damage ?? null,
          link: typeof r?.link === 'string' ? r.link : typeof r?.url === 'string' ? r.url : null,
        }))
      : [];
    const links = [...copart, ...iaai].map((l: any) => l?.lotUrl ?? l?.lot_url ?? null).filter((u: unknown) => typeof u === 'string');
    const dates = [...(rec.copartLots ?? []), ...(rec.iaaiLots ?? [])].map((l: any) => iso(l?.importedAt)).filter(Boolean) as string[];
    if (api?.fetchedAt) dates.push(iso(api.fetchedAt) as string);
    return {
      result: {
        copart_lots: copart,
        iaai_lots: iaai,
        apiauctions_lots: apiLots,
        photos: photosOf(api?.raw, rec.autohelperbot?.raw),
        auction_links: links,
        runs: runs.slice(0, 20),
      },
      data_date: day(dates.sort().pop() ?? null),
    };
  }

  private async factsNhtsa(ctx: Ctx): Promise<StepOut> {
    let row = await this.port.nhtsaStored(ctx.vin);
    let reused = true;
    if (!row) {
      try {
        row = await this.port.nhtsaDecode(ctx.vin);
        reused = false;
      } catch (e) {
        throw new ReportStepError('upstream_error', `The NHTSA decode failed: ${String((e as Error)?.message ?? e).slice(0, 200)}`);
      }
    }
    const raw = (row.raw ?? {}) as Record<string, unknown>;
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw)) if (v !== null && v !== '' && v !== 'Not Applicable' && Object.keys(fields).length < 80) fields[k] = v;
    return {
      result: {
        body_class: row.bodyClass, displacement_l: litres(row.displacementL), drive_type: row.driveType, fuel_type: row.fuelType,
        plant_country: row.plantCountry, error_code: row.errorCode, fields,
      },
      data_date: day(row.fetchedAt),
      reused,
    };
  }

  // ------------------------------------------------------------------------------------------------------------------ group B
  /**
   * The paid rules of section 1.2, in order: reuse when no refresh is ticked (never spends); else provider configured -> role ->
   * spend cap -> the existing service makes the call and books it. The report stores the cents it can attribute.
   */
  private async paid(
    ctx: Ctx,
    source: PaidSource,
    o: {
      configured: boolean;
      notConfiguredReason: string;
      routeId: string;
      stored: () => Promise<{ date: unknown; payload: unknown } | null>;
      call: () => Promise<void>;
      missingPayload?: () => Promise<unknown>;
    },
  ): Promise<StepOut> {
    const window = ctx.params.reuse_days[source] ?? DEFAULT_REUSE_DAYS[source];
    if (!ctx.params.refresh[source]) {
      const held = await o.stored();
      if (!held) {
        throw new ReportStepError('no_recent_data', `Not collected in the last ${window} days. Tick Refresh (paid) to collect.`, 'skipped', undefined,
          o.missingPayload ? await o.missingPayload() : undefined);
      }
      const stale = ageDays(held.date) > window;
      return { result: held.payload, data_date: day(held.date), stale, reused: true, cost_cents: 0, message: stale ? `older than ${window} days` : null };
    }
    if (!o.configured) {
      const held = await o.stored();
      throw new ReportStepError(o.notConfiguredReason, 'This paid source has no provider key on this instance.', 'not_configured', undefined, held?.payload);
    }
    if (!this.roleOk(o.routeId, ctx.actor.role)) throw new ReportStepError('needs_role', `Your role cannot run ${o.routeId}.`, 'needs_role');
    try {
      await this.port.assertWithinCap(SPEND_SOURCE[source], ctx.actor.email);
    } catch (e) {
      if (e instanceof ForbiddenException) throw new ReportStepError('spend_cap', String((e.getResponse() as any)?.message ?? e.message));
      throw e;
    }
    const since = new Date(Date.now() - 1000);
    try {
      await singleFlight(`${source}|${ctx.vin}`, o.call);
    } catch (e) {
      if (e instanceof ForbiddenException) throw new ReportStepError('spend_cap', String((e.getResponse() as any)?.message ?? e.message));
      const held = await o.stored().catch(() => null);
      const cost = await this.port.spendCents(ctx.vin, ctx.actor.email, since, SPEND_SOURCE[source]).catch(() => 0);
      throw Object.assign(new ReportStepError('upstream_error', String((e as Error)?.message ?? e).slice(0, 300), 'failed', undefined, held?.payload), { cost });
    }
    ctx.paidRefreshed = true;
    const held = await o.stored();
    const cost = await this.port.spendCents(ctx.vin, ctx.actor.email, since, SPEND_SOURCE[source]);
    await this.audit(ctx, o.routeId, 'vin', ctx.vin, { paid: true, cost_cents: cost });
    return { result: held?.payload ?? null, data_date: day(held?.date), reused: false, cost_cents: cost };
  }

  private collectApiauctions(ctx: Ctx): Promise<StepOut> {
    return this.paid(ctx, 'apiauctions', {
      configured: this.port.collectStatus().apiauctions,
      notConfiguredReason: 'paid_off',
      routeId: 'collect.vin',
      stored: async () => {
        const r = await this.port.apiauctionsStored(ctx.vin);
        if (!r) return null;
        const first: any = Array.isArray(r.raw) ? r.raw[0] : null;
        return {
          date: r.fetchedAt,
          payload: {
            fetched_at: iso(r.fetchedAt), auction_name: r.auctionName, lot_number: r.lotNumber, current_bid: r.currentBid,
            record_count: r.recordCount, photo_count: r.photoCount,
            sale_date: first?.sale_date ?? first?.auction_date ?? null, odometer: first?.odometer ?? null,
            primary_damage: first?.primary_damage ?? null, photos: photosOf(r.raw, null).slice(0, 12),
          },
        };
      },
      call: () => this.port.apiauctionsCollect(ctx.vin, ctx.actor.email),
    });
  }

  private collectCarfax(ctx: Ctx): Promise<StepOut> {
    const pdf = `/api/carfax/${encodeURIComponent(ctx.vin)}/pdf`;
    return this.paid(ctx, 'carfax', {
      configured: this.port.collectStatus().carfax,
      notConfiguredReason: 'paid_off',
      routeId: 'carfax.collect',
      stored: async () => {
        const { success, last } = await this.port.carfaxStored(ctx.vin);
        if (!success) return null;
        return {
          date: success.fetchedAt,
          payload: {
            status: 'Success', fetched_at: iso(success.fetchedAt), pdf_url: pdf,
            last_attempt: last && last.id !== success.id ? { status: last.status, fetched_at: iso(last.fetchedAt), message: last.message } : null,
          },
        };
      },
      missingPayload: async () => {
        const { last } = await this.port.carfaxStored(ctx.vin);
        return last ? { status: null, last_attempt: { status: last.status, fetched_at: iso(last.fetchedAt), message: last.message } } : undefined;
      },
      call: () => this.port.carfaxCollect(ctx.vin, ctx.actor.email),
    });
  }

  private async collectAhb(ctx: Ctx): Promise<StepOut> {
    if (!this.port.collectStatus().autohelperbot) {
      throw new ReportStepError('office_vpn_only', 'AutoHelperBot needs the office VPN; it is not available on this instance.', 'not_configured');
    }
    // A report never starts a worker-fleet scrape: it shows what is held.
    const r = await this.port.ahbStored(ctx.vin);
    if (!r) throw new ReportStepError('no_recent_data', 'No AutoHelperBot record is held for this VIN.', 'skipped');
    return {
      result: { fetched_at: iso(r.fetchedAt), url: r.url, photo_count: r.photoCount, photos: photosOf(null, r.raw).slice(0, 12) },
      data_date: day(r.fetchedAt),
      reused: true,
    };
  }

  // ------------------------------------------------------------------------------------------------------------------ group C
  private async priceVerdict(ctx: Ctx): Promise<StepOut> {
    this.needProfile(ctx);
    const a = await this.vinAnswer(ctx);
    const b = a.body ?? {};
    const v0 = b.verdict ?? null;
    if (!v0) throw new ReportStepError('upstream_error', 'The price engine answered without a verdict.');
    const v = ctx.params.repair_usd === null ? beforeRepairsVerdict(v0, num(b.max_bid?.data?.before_repair)) : v0;
    return {
      result: { verdict: v, deal_validation: b.deal_validation ?? null, match: b.match ?? null, meta: b.meta ?? null, served_from: a.meta.servedFrom },
      data_date: day(b.meta?.data_as_of ?? b.asof),
      validation: v.validation?.status ?? null,
    };
  }

  private async priceBidLimit(ctx: Ctx): Promise<StepOut> {
    this.needProfile(ctx);
    const a = await this.vinAnswer(ctx);
    const b = a.body ?? {};
    const mb = b.max_bid ?? {};
    const d = mb.data ?? {};
    const result = {
      usable: !!d.usable && d.max_bid != null,
      max_bid: num(d.max_bid),
      before_repair: num(d.before_repair),
      repair_usd: ctx.params.repair_usd,
      basis: d.basis ?? null,
      components: d,
      reason: mb.reason ?? null,
    };
    const out: StepOut = { result, data_date: day(b.meta?.data_as_of ?? b.asof), validation: d.validation?.status ?? 'validated' };
    if (ctx.params.repair_usd === null) {
      // The repair estimate is not asked for (user decision, 2026-10-21): no repair = 'not known yet' = the bid BEFORE repairs,
      // exactly as the Car page's verdict hero shows it. Every dollar of repair comes off this number; nothing is guessed.
      const before = result.before_repair;
      if (before === null) {
        return { ...out, status: 'skipped', reason: 'no_estimate', message: 'The price engine has no bid limit for this car yet.' };
      }
      return {
        ...out,
        result: { ...result, usable: true, max_bid: Math.max(0, Math.round(before)), basis: 'before_repairs', repair_known: false },
      };
    }
    return out;
  }

  private async priceTarget(ctx: Ctx, target: 'resale' | 'new' | 'auction'): Promise<StepOut> {
    this.needProfile(ctx);
    const a = await this.vinprice(ctx);
    const b = a.body ?? {};
    if (b.ok === false) throw new ReportStepError('no_estimate', String(b.reason ?? 'No estimate for this car.').slice(0, 300));
    const t = b.targets?.[target];
    if (!t || !t.ok) throw new ReportStepError('no_estimate', String(t?.reason ?? `No ${target} estimate for this car.`).slice(0, 300));
    const provisional = !!t.backtest?.provisional;
    const statistical = statTarget(b.statistical, target);
    if (statistical?.ok && target === 'resale') statistical.statuses = Array.isArray(b.statuses) ? b.statuses : [];
    return {
      result: { ...bandOf(t, target), target: t, statistical },
      data_date: day(b.as_of),
      validation: target === 'auction' ? 'not_validated' : provisional ? 'not_validated' : 'validated',
    };
  }

  private async priceTimeToSell(ctx: Ctx): Promise<StepOut> {
    this.needProfile(ctx);
    const a = await this.vinprice(ctx);
    const b = a.body ?? {};
    const months = num(b.max_bid?.months_to_sell ?? b.targets?.resale?.months_to_sell);
    if (months === null) throw new ReportStepError('no_estimate', 'No time-to-sell estimate for this car.');
    let duration: unknown = null;
    if (ctx.unit) {
      try {
        duration = (await this.gw(ctx, 'lab.duration', { unit: ctx.unit, as_of: ctx.params.as_of, lang: ctx.params.lang })).body;
      } catch {
        duration = null;
      }
    }
    return {
      result: { months: Math.round(months * 10) / 10, expected_sale_date: b.targets?.resale?.sale?.date ?? null, duration, statistical: statTimeToSell(b.statistical) },
      data_date: day(b.as_of),
      validation: 'validated',
    };
  }

  private async priceProfit(ctx: Ctx): Promise<StepOut> {
    const a = await this.vinprice(ctx);
    const b = a.body ?? {};
    if (!b.deal) throw new ReportStepError('no_estimate', 'No deal estimate for this car.');
    return {
      result: { deal: b.deal, deal_validation: DEAL_VALIDATION, statistical: statDeal(b.statistical) },
      data_date: day(b.as_of),
      validation: 'not_validated',
    };
  }

  private async priceMethods(ctx: Ctx): Promise<StepOut> {
    const [resale, auction, models] = await Promise.allSettled([
      this.gw(ctx, 'lab.vinprice_leaderboard', { target: 'resale' }),
      this.gw(ctx, 'lab.vinprice_leaderboard', { target: 'auction' }),
      this.gw(ctx, 'models.list', {}),
    ]);
    const ok = <T>(r: PromiseSettledResult<GatewayAnswer>) => (r.status === 'fulfilled' ? (r.value.body as T) : null);
    if (resale.status === 'rejected' && auction.status === 'rejected') {
      throw resale.reason instanceof ReportStepError ? resale.reason : new ReportStepError('upstream_error', 'The method comparison is not available.');
    }
    const m = ok<any>(models);
    const cards = Array.isArray(m?.items ?? m?.models ?? m) ? (m?.items ?? m?.models ?? m).slice(0, 60).map((c: any) => ({ id: c?.id ?? c?.card_id ?? null, name: c?.name ?? c?.title ?? null })) : null;
    return { result: { resale: ok(resale), auction: ok(auction), models: cards }, validation: null };
  }

  // ------------------------------------------------------------------------------------------------------------------ group D
  private async marketForward(ctx: Ctx): Promise<StepOut> {
    this.needUnit(ctx);
    const tries: [string, string][] = [];
    if (ctx.unit) tries.push(['unit', ctx.unit]);
    if (ctx.segment) tries.push(['segment', ctx.segment]);
    let last: unknown = null;
    for (const [grain, key] of tries) {
      try {
        const a = await this.gw(ctx, 'lab.forward', { grain, key });
        const body = a.body;
        if (body && (body.ok !== false)) {
          return { result: { grain, key, forecast: body }, data_date: day(body?.origin ?? body?.asof ?? body?.as_of ?? a.meta.asOf) };
        }
        last = new ReportStepError('no_estimate', String(body?.reason ?? 'No forecast at this level.'));
      } catch (e) {
        last = e;
      }
    }
    throw last instanceof ReportStepError ? last : new ReportStepError('no_estimate', 'No forward forecast for this unit or segment.');
  }

  private async marketTrend(ctx: Ctx): Promise<StepOut> {
    this.needUnit(ctx);
    // the monthly series: the unit's own panel when it has one, else its segment's
    const seriesOf = async (): Promise<{ grain: string; key: string; a: GatewayAnswer } | null> => {
      const tries: [string, string][] = [];
      if (ctx.unit) tries.push(['unit', ctx.unit]);
      if (ctx.segment) tries.push(['segment', ctx.segment]);
      for (const [g, k] of tries) {
        try {
          const a = await this.gw(ctx, 'lab.series', { grain: g, key: k });
          if (Array.isArray(a.body?.month) && a.body.month.length) return { grain: g, key: k, a };
        } catch {
          /* next level */
        }
      }
      return null;
    };
    const calls: Promise<any>[] = [
      seriesOf(),
      ctx.unit ? this.gw(ctx, 'lab.gauge', { unit: ctx.unit, as_of: ctx.params.as_of, lang: ctx.params.lang }).catch(() => null) : Promise.resolve(null),
      ctx.unit ? this.gw(ctx, 'lab.pressure', { unit: ctx.unit, as_of: ctx.params.as_of, lang: ctx.params.lang }).catch(() => null) : Promise.resolve(null),
    ];
    const [series, gauge, pressure] = await Promise.all(calls);
    if (!series && !gauge && !pressure) throw new ReportStepError('upstream_error', 'No demand trend is available for this unit or segment.');
    const months: string[] = series?.a?.body?.month ?? [];
    return {
      result: {
        grain: series?.grain ?? (ctx.unit ? 'unit' : 'segment'),
        key: series?.key ?? ctx.unit ?? ctx.segment,
        series: series?.a?.body ?? null,
        gauge: gauge?.body ?? null,
        pressure: pressure?.body ?? null,
      },
      data_date: day(gauge?.body?.asof ?? pressure?.body?.asof ?? months[months.length - 1] ?? null),
    };
  }

  private async marketSignals(ctx: Ctx): Promise<StepOut> {
    this.needUnit(ctx);
    const [em, ev, rg] = await Promise.all([
      this.gw(ctx, 'lab.emerging', { include_all: 'true', as_of: ctx.params.as_of, lang: ctx.params.lang }).catch(() => null),
      // the events that apply to THIS car (the library filters by unit, segment and year itself)
      this.gw(ctx, 'lab.events', { unit: ctx.unit ?? undefined, segment: ctx.segment ?? undefined, year: ctx.year ?? undefined, as_of: ctx.params.as_of }).catch(() => null),
      this.gw(ctx, 'lab.regime', {}).catch(() => null),
    ]);
    if (!em && !ev && !rg) throw new ReportStepError('upstream_error', 'No signals are available right now.');
    const matches = (x: any) => {
      if (!x || typeof x !== 'object') return false;
      const vals = [x.unit, x.key, x.unit_key, x.segment, x.name].filter((s) => typeof s === 'string');
      return vals.some((s) => s === ctx.unit || s === ctx.segment);
    };
    const findArr = (b: any): any[] => {
      if (Array.isArray(b)) return b;
      for (const k of ['signals', 'items', 'units', 'results', 'rows', 'events', 'applies', 'active']) if (Array.isArray(b?.[k])) return b[k];
      return [];
    };
    const emAll = findArr(em?.body);
    const evAll = findArr(ev?.body);
    return {
      result: {
        unit: ctx.unit,
        segment: ctx.segment,
        // this unit's own line of the scan (flagged or not, include_all) and its segment's flagged units
        emerging: [
          ...emAll.filter((x: any) => x && x.unit === ctx.unit),
          ...emAll.filter((x: any) => x && x.unit !== ctx.unit && x.flagged && matches(x)).slice(0, 10),
        ].slice(0, 20),
        emerging_scan: em?.body
          ? { asof: em.body.asof ?? null, setting: em.body.setting ?? null, tested: em.body.tested ?? emAll.length, flagged: em.body.flagged ?? null, expected_false: em.body.expected_false ?? null }
          : null,
        events: evAll.slice(0, 20),
        events_raw: evAll.length ? null : ev?.body ?? null,
        regime: rg?.body ?? null,
      },
      data_date: day(em?.body?.asof ?? ev?.body?.asof ?? null),
    };
  }

  private async marketListings(ctx: Ctx): Promise<StepOut> {
    if (!ctx.make || !ctx.model) throw new ReportStepError('no_profile', 'This VIN has no resolved make and model.', 'skipped');
    const all = await this.port.myautoListings(ctx.make, ctx.model);
    const items = all.filter((x: any) => ctx.year === null || x.year == null || Math.abs(Number(x.year) - (ctx.year as number)) <= 2).slice(0, 25);
    // myauto: dealer prices carry 18% VAT, private ones do not. Split before any median (memory: myauto VAT split).
    const VAT = 1.18;
    const priced = items.map((x: any) => {
      const p = num(x.priceUsd);
      const dealer = !!(x.dealerTitle && String(x.dealerTitle).trim());
      return { ...x, seller: dealer ? 'dealer' : 'private', price_usd: p, price_ex_vat_usd: p === null ? null : dealer ? Math.round(p / VAT) : p };
    });
    const dealerP = priced.filter((x) => x.seller === 'dealer' && x.price_usd).map((x) => x.price_ex_vat_usd as number);
    const privateP = priced.filter((x) => x.seller === 'private' && x.price_usd).map((x) => x.price_usd as number);
    const dates = priced.map((x: any) => iso(x.orderDate)).filter(Boolean) as string[];
    return {
      result: {
        query: { make: ctx.make, model: ctx.model, year: ctx.year, year_window: 2 },
        n: priced.length,
        medians: {
          private_usd: median(privateP),
          dealer_ex_vat_usd: median(dealerP),
          all_ex_vat_usd: median([...privateP, ...dealerP]),
          n_private: privateP.length,
          n_dealer: dealerP.length,
        },
        vat_rate: 0.18,
        items: priced.map((x: any) => ({
          car_id: x.carId, year: x.year, make: x.make, model: x.model, run_km: x.runKm, seller: x.seller, price_usd: x.price_usd,
          price_ex_vat_usd: x.price_ex_vat_usd, customs_passed: x.customsPassed, order_date: iso(x.orderDate), url: x.url, thumbnail: x.thumbnail,
        })),
      },
      data_date: day(dates.sort().pop() ?? null),
    };
  }

  // ------------------------------------------------------------------------------------------------------------------ group E
  private async dealersBuyers(ctx: Ctx): Promise<StepOut> {
    if (!ctx.unit) throw new ReportStepError('no_profile', 'This car could not be matched to a model unit.', 'skipped');
    let unit: any = null;
    try {
      unit = await this.port.dealerUnit(ctx.unit);
    } catch {
      unit = null; // 404: the unit has no rating
    }
    const buyers = await this.port.buyersForUnit(ctx.unit, 10);
    await this.audit(ctx, 'dealers.unit_buyers', 'unit', ctx.unit.slice(0, 100), { dealers: (buyers?.items ?? []).map((d: any) => d.dealer_id).slice(0, 10) });
    if (buyers?.available === false && (!unit || unit.available === false)) {
      throw new ReportStepError('not_computed', String(buyers.reason ?? 'The dealer tables are not computed yet.'), 'skipped');
    }
    return {
      result: {
        unit: ctx.unit,
        rating: unit?.rating ?? null,
        rank: unit?.rank ?? null,
        who_buys: unit?.who_buys ?? null,
        outcomes: unit?.outcomes ?? null,
        items: buyers?.items ?? [],
        computed_at: buyers?.computed_at ?? null,
      },
      data_date: day(buyers?.computed_at ?? unit?.rating?.computed_at ?? null),
    };
  }

  private async dealersLots(ctx: Ctx): Promise<StepOut> {
    const lots = await this.port.lotsForVin(ctx.vin);
    if (lots?.available === false) throw new ReportStepError('not_computed', String(lots.reason ?? 'Not computed yet.'), 'skipped');
    if ((lots?.items ?? []).length) await this.audit(ctx, 'dealers.lots', 'vin', ctx.vin, { n: lots.items.length });
    return { result: lots, data_date: day(lots?.computed_at ?? null), validation: 'not_validated' };
  }

  // ------------------------------------------------------------------------------------------------------------------ group F
  private aiPayload(a: any) {
    return {
      assessment: {
        id: a.id, status: a.status, verdict: a.verdict ?? null, reason_codes: a.reasonCodes ?? [], doll_confidence: a.dollConfidence ?? null,
        guarantee: a.guarantee ?? null, damage: a.damage ?? null, coverage: a.coverage ?? null, vehicle: a.vehicle ?? null,
        model: a.model ?? null, prompt_version: a.promptVersion ?? null, cost_cents: a.costCents ?? 0,
        created_at: iso(a.createdAt), finished_at: iso(a.finishedAt), error: a.status === 'error' ? (a.error ?? null) : null,
      },
      translation_url: `/api/ai/assessments/${a.id}/translation`,
    };
  }

  private async aiGuarantee(ctx: Ctx): Promise<StepOut> {
    const window = ctx.params.reuse_days.ai_guarantee ?? DEFAULT_REUSE_DAYS.ai_guarantee;
    const latest = await this.port.aiLatest(ctx.vin);
    if (!ctx.params.refresh.ai_guarantee) {
      if (!latest) throw new ReportStepError('no_recent_data', `No AI decision in the last ${window} days. Tick Refresh (paid) to run one.`, 'skipped');
      const factsAt = await this.port.newestFactAt(ctx.vin);
      const finished = latest.finishedAt ?? latest.createdAt;
      const newer = !!(factsAt && finished && factsAt.getTime() > new Date(finished).getTime());
      const stale = ageDays(finished) > window || newer;
      await this.audit(ctx, 'ai.latest', 'vin', ctx.vin);
      return {
        result: { ...this.aiPayload(latest), newer_facts: newer },
        data_date: day(finished), stale, reused: true, cost_cents: 0,
        message: newer ? 'Collected data is newer than this decision.' : stale ? `older than ${window} days` : null,
      };
    }
    if (!this.port.aiConfigured()) throw new ReportStepError('ai_not_configured', 'The AI decision has no API key on this instance.', 'not_configured', undefined, latest ? this.aiPayload(latest) : undefined);
    if (!this.roleOk('ai.assess', ctx.actor.role)) throw new ReportStepError('needs_role', 'Your role cannot run the AI decision.', 'needs_role');
    try {
      await this.port.assertWithinCap(SPEND_SOURCE.ai_guarantee, ctx.actor.email);
    } catch (e) {
      if (e instanceof ForbiddenException) throw new ReportStepError('spend_cap', String((e.getResponse() as any)?.message ?? e.message));
      throw e;
    }
    const since = new Date(Date.now() - 1000);
    let row: any;
    try {
      row = await singleFlight(`ai|${ctx.vin}`, async () => {
        const started = await this.port.aiStart(ctx.vin, ctx.actor.email);
        const end = Date.now() + AI_WAIT_MS;
        for (;;) {
          const r = await this.port.aiGet(started.id);
          if (r && r.status !== 'running') return r;
          if (Date.now() > end) throw new ReportStepError('upstream_timeout', 'The AI decision did not finish within 6 minutes; it keeps running and a later report can reuse it.');
          await new Promise((res) => setTimeout(res, AI_POLL_MS));
        }
      });
    } catch (e) {
      if (e instanceof ConflictException) {
        // assessments are immutable, one per VIN: the existing decision is the answer, nothing new is bought
        const again = await this.port.aiLatest(ctx.vin);
        if (again) return { result: this.aiPayload(again), data_date: day(again.finishedAt), reused: true, cost_cents: 0, message: 'An assessment already exists; assessments are run once per VIN.' };
      }
      if (e instanceof BadRequestException) throw new ReportStepError('ai_not_ready', String((e.getResponse() as any)?.message ?? e.message).slice(0, 300), 'skipped');
      if (e instanceof ForbiddenException) throw new ReportStepError('spend_cap', String((e.getResponse() as any)?.message ?? e.message));
      if (e instanceof ReportStepError) throw e;
      throw new ReportStepError('upstream_error', String((e as Error)?.message ?? e).slice(0, 300));
    }
    const cost = await this.port.spendCents(ctx.vin, ctx.actor.email, since, SPEND_SOURCE.ai_guarantee);
    await this.audit(ctx, 'ai.assess', 'vin', ctx.vin, { paid: true, cost_cents: cost, assessment_id: row.id });
    if (row.status === 'error' && !row.verdict) {
      throw Object.assign(new ReportStepError('upstream_error', String(row.error ?? 'The AI decision failed.').slice(0, 300), 'failed', undefined, this.aiPayload(row)), { cost });
    }
    return { result: this.aiPayload(row), data_date: day(row.finishedAt), reused: false, cost_cents: cost };
  }
}

/** NHTSA writes the displacement with up to 9 decimals ('2.998832712'); a reader wants '3.0'. */
export function litres(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n.toFixed(1) : String(v);
}

/**
 * The verdict when the repair cost is 'not known yet' (the repair field is hidden by the user's decision). The engine answers
 * need_repair; the Car page's hero reads the same answer as "bid up to the price before repairs". The report says the same thing,
 * so the hero and the report never disagree: bid_up_to the before-repair limit (every dollar of repair comes off it), no_bid when
 * even before repairs the car cannot pay, cannot_value when there is no number at all.
 */
export function beforeRepairsVerdict(v: any, before: number | null): any {
  if (!v || (v.headline_code !== 'need_repair' && v.call !== 'unknown')) return v;
  if (v.headline_code && v.headline_code !== 'need_repair') return v;
  const reasons = Array.isArray(v.reason_codes) ? v.reason_codes : [];
  if (before === null) {
    return { ...v, call: 'unknown', headline_code: 'cannot_value', headline: 'The price engine has no bid limit for this car yet', repair_basis: 'before_repairs' };
  }
  if (before <= 0) {
    return { ...v, call: 'no-bid', headline_code: 'no_bid', headline: 'Do not bid: even before repairs it cannot make money', max_bid: 0, repair_basis: 'before_repairs' };
  }
  const usdTxt = `$${Math.round(before).toLocaleString('en-US')}`;
  // The engine's blocking sentence ('No repair figure ... Enter one, or the bid is not usable') asks for the hidden field: dropped.
  const kept = reasons.filter((r: any) => r?.code !== 'server');
  const has = kept.some((r: any) => r?.code === 'before_repair');
  return {
    ...v,
    call: 'bid',
    headline_code: 'bid_up_to',
    headline: `Bid up to ${usdTxt} before repairs`,
    max_bid: Math.round(before),
    repair_basis: 'before_repairs',
    reason_codes: has
      ? kept
      : [...kept, { code: 'before_repair', text: `This is the most to pay before repairs; every dollar of repair comes off it.`, vars: { v: Math.round(before) } }],
  };
}

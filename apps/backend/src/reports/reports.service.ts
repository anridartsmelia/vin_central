import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { AuthUser } from '../auth/decorators';
import { apiError } from '../common/api-error';
import { UNIT_COST_CENTS } from '../settings/settings.service';
import { isAdminUp, MODULES, ModuleId, PaidSource, SOURCE_KA, SPEND_SOURCE } from './report-catalog';
import type { ReportPort } from './report-providers';
import { anyRefresh, idemKey, INVALID_VIN_MESSAGE, isStrictVin, parseReportRequest, reportError, ReportRequest } from './report-request';
import { initialState, REPORT_PORT, REPORT_STORE, ReportRunner } from './report-runner';
import type { ReportRow, ReportStorePort } from './report-store';
import { withCityEn } from './report-dealers';

export const IDEM_WINDOW_MIN = 10;
/**
 * A FREE-only request (no paid refresh) is the Car page opening a VIN: it reuses the caller's own report of the same day and
 * the same ticks (the key holds as_of, so "the same day" is part of the key) instead of starting 19 modules again on every view
 * (verify finding 'Every car page view creates a new persisted report'). A run that ended with a FAILED module is not reused, so
 * a source that was down gets another try.
 */
export const IDEM_WINDOW_FREE_MIN = 24 * 60;
export const MAX_ACTIVE_PER_USER = 3;
/** New (not reused) report starts per user per hour; the next one answers 429 rate_limited (reason too_many_reports). */
export const MAX_STARTS_PER_HOUR = 30;

type Will = 'reuse' | 'paid_call' | 'skip_no_recent_data' | 'not_configured' | 'needs_role';

/** The API side of the VIN report (vin-report.md section 3). The run itself is ReportRunner. */
@Injectable()
export class ReportsService implements OnApplicationBootstrap {
  private readonly log = new Logger('Reports');

  constructor(
    @Inject(REPORT_STORE) private readonly store: ReportStorePort,
    @Inject(REPORT_PORT) private readonly port: ReportPort,
    private readonly runner: ReportRunner,
  ) {}

  /**
   * Restart recovery (section 2.1), lease based: this process renews the lease of the reports it holds, and at boot and every minute
   * it ends only reports whose holder stopped renewing (another replica's running report is left alone). REPORTS_RECOVER=false keeps
   * the renewal but ends nothing. A missing table (migration not applied yet) only logs: the rest of the app must boot.
   */
  async onApplicationBootstrap(): Promise<void> {
    const recover = (process.env.REPORTS_RECOVER ?? 'true').trim().toLowerCase() !== 'false';
    this.runner.startLease?.({ sweep: recover });
    if (!recover) return;
    try {
      const n = await this.runner.recover();
      if (n) this.log.warn(`${n} report(s) whose runner stopped renewing its lease were marked interrupted`);
    } catch (e) {
      this.log.warn(`report recovery skipped: ${(e as Error)?.message ?? e}`);
    }
  }

  /** Retention (section 2.5): 90 days, daily. Every replica may run it; the DELETE is idempotent. */
  @Cron('17 3 * * *', { name: 'reports.purge', timeZone: 'UTC' })
  async purge(): Promise<number> {
    try {
      const n = await this.store.purgeExpired();
      if (n) this.log.log(JSON.stringify({ ev: 'reports.purge', deleted: n }));
      return n;
    } catch (e) {
      this.log.warn(`reports.purge failed: ${(e as Error)?.message ?? e}`);
      return -1;
    }
  }

  // ------------------------------------------------------------------------------------------------------------- estimate
  async estimateFor(user: AuthUser, req: ReportRequest) {
    const cs = this.port.collectStatus();
    const modules: Record<string, { will: Will; held_date: string | null; cost_hint_cents: number; stale?: boolean }> = {};
    const has = (m: ModuleId) => req.modules.includes(m);
    const day = (d: unknown) => (d ? new Date(d as string).toISOString().slice(0, 10) : null);
    const age = (d: unknown) => (d ? (Date.now() - new Date(d as string).getTime()) / 86_400_000 : Infinity);

    const paidLine = (source: PaidSource, configured: boolean, routeOk: boolean, held: unknown | null) => {
      const hint = UNIT_COST_CENTS[SPEND_SOURCE[source]] ?? 0;
      const held_date = day(held);
      if (req.params.refresh[source]) {
        if (!configured) return { will: 'not_configured' as Will, held_date, cost_hint_cents: hint };
        if (!routeOk) return { will: 'needs_role' as Will, held_date, cost_hint_cents: hint };
        return { will: 'paid_call' as Will, held_date, cost_hint_cents: hint };
      }
      if (!held) return { will: 'skip_no_recent_data' as Will, held_date: null, cost_hint_cents: hint };
      return { will: 'reuse' as Will, held_date, cost_hint_cents: hint, stale: age(held) > req.params.reuse_days[source] };
    };
    const role = user.role;
    const anyRole = (r: string) => ['superadmin', 'admin', 'expert'].includes(r);

    if (has('collect.apiauctions')) {
      const r = await this.port.apiauctionsStored(req.vin);
      modules['collect.apiauctions'] = paidLine('apiauctions', cs.apiauctions, anyRole(role), r?.fetchedAt ?? null);
    }
    if (has('collect.carfax')) {
      const r = await this.port.carfaxStored(req.vin);
      modules['collect.carfax'] = paidLine('carfax', cs.carfax, anyRole(role), r.success?.fetchedAt ?? null);
    }
    if (has('ai.guarantee')) {
      const r = await this.port.aiLatest(req.vin);
      modules['ai.guarantee'] = paidLine('ai_guarantee', this.port.aiConfigured(), anyRole(role), r ? (r.finishedAt ?? r.createdAt) : null);
    }
    if (has('collect.autohelperbot')) {
      if (!cs.autohelperbot) modules['collect.autohelperbot'] = { will: 'not_configured', held_date: null, cost_hint_cents: 0 };
      else {
        const r = await this.port.ahbStored(req.vin);
        modules['collect.autohelperbot'] = { will: r ? 'reuse' : 'skip_no_recent_data', held_date: day(r?.fetchedAt ?? null), cost_hint_cents: 0 };
      }
    }
    const estimate_cents = Object.values(modules).filter((m) => m.will === 'paid_call').reduce((a, m) => a + m.cost_hint_cents, 0);
    let spend_remaining_usd: number | null = null;
    try {
      spend_remaining_usd = await this.port.spendRemainingUsd(user.email);
    } catch {
      spend_remaining_usd = null;
    }
    return { vin: req.vin, estimate_cents, spend_remaining_usd, modules };
  }

  async estimate(user: AuthUser, body: unknown) {
    // the estimate is a helper for the Run button: a refresh without confirm is still estimated
    const b = body && typeof body === 'object' ? { ...(body as Record<string, unknown>), confirm_spend: true } : body;
    const req = parseReportRequest(b);
    await this.assertKnownVin(req.vin);
    return this.estimateFor(user, req);
  }

  /**
   * A report runs for a 17-character VIN without I, O or Q. A shorter or older VIN runs only when this platform already holds
   * auction data for it (vehicles keeps short legacy VINs); anything else is 400 invalid_vin, so no vehicles row and no report
   * row is written for a typo (verify finding 'Invalid VIN accepted').
   */
  async assertKnownVin(vin: string): Promise<void> {
    if (isStrictVin(vin)) return;
    let held = false;
    try {
      held = this.port.legacyVinHeld ? await this.port.legacyVinHeld(vin) : false;
    } catch {
      held = false;
    }
    if (!held) throw reportError('vin', 'invalid_vin', INVALID_VIN_MESSAGE);
  }

  // ------------------------------------------------------------------------------------------------------------- create
  async create(user: AuthUser, body: unknown): Promise<{ httpStatus: 200 | 202; body: Record<string, unknown>; req: ReportRequest }> {
    if (!user || !['expert', 'admin', 'superadmin'].includes(user.role)) throw apiError(403, 'forbidden_role', 'Your account has no role that may run reports.');
    const req = parseReportRequest(body);
    await this.assertKnownVin(req.vin);
    const key = idemKey(user.id, req);
    const freeOnly = !anyRefresh(req.params);
    const hit = await this.store.findIdem(user.id, key, freeOnly ? IDEM_WINDOW_FREE_MIN : IDEM_WINDOW_MIN, freeOnly ? { finished: true } : undefined);
    // A free report in the other language would show the engine's sentences (reasons, risks) in that language: a free re-view
    // reuses only the same language (lang stays out of the key itself, so a PAID run is never bought twice for a language switch).
    if (hit && !(freeOnly && hit.params?.lang && hit.params.lang !== req.params.lang)) {
      return { httpStatus: 200, req, body: { id: hit.id, status: hit.status, reused: true, status_url: `/api/reports/${hit.id}`, estimate_cents: 0 } };
    }
    const active = await this.store.countActive(user.id);
    if (active >= MAX_ACTIVE_PER_USER) {
      throw apiError(429, 'too_many_reports', `You already have ${MAX_ACTIVE_PER_USER} reports queued or running. Wait for one to finish.`, {
        retryAfterS: 10,
        params: { reason: 'too_many_reports', limit: MAX_ACTIVE_PER_USER },
      });
    }
    const recent = this.store.countSince ? await this.store.countSince(user.id, 60) : 0;
    if (recent >= MAX_STARTS_PER_HOUR) {
      throw apiError(429, 'too_many_reports', `You started ${MAX_STARTS_PER_HOUR} reports in the last hour. Open one from My reports, or wait a few minutes.`, {
        retryAfterS: 300,
        params: { reason: 'too_many_reports', limit: MAX_STARTS_PER_HOUR, window_s: 3600 },
      });
    }
    const est = anyRefresh(req.params) ? await this.estimateFor(user, req) : { estimate_cents: 0 };
    const module_state: Record<string, unknown> = {};
    for (const m of req.modules) module_state[m] = initialState(m);
    const row = await this.store.insert({
      vin: req.vin,
      created_by_id: user.id,
      created_by: user.email,
      created_role: user.role,
      modules: req.modules,
      params: req.params,
      idem_key: key,
      status: 'queued',
      module_state,
      as_of: req.params.as_of,
    });
    this.runner.enqueue(row.id);
    return {
      httpStatus: 202,
      req,
      body: { id: row.id, status: 'queued', reused: false, status_url: `/api/reports/${row.id}`, estimate_cents: est.estimate_cents },
    };
  }

  // ------------------------------------------------------------------------------------------------------------- read
  private visible(row: ReportRow | null, user: AuthUser): row is ReportRow {
    return !!row && (row.created_by_id === user.id || isAdminUp(user.role));
  }

  private notFound() {
    return apiError(404, 'not_found', 'We could not find that report.');
  }

  shape(row: ReportRow, viewer?: AuthUser): Record<string, unknown> {
    const results = { ...(row.results ?? {}) } as Record<string, unknown>;
    const meta = (results._report ?? {}) as { snapshot_mixed?: boolean };
    delete results._report;
    for (const k of ['dealers.buyers', 'dealers.lots']) if (results[k]) results[k] = withCityEn(results[k]);
    const modules: Record<string, unknown> = {};
    // Readers see plain source names (also on reports stored before the names changed) with a Georgian draft beside them; the
    // internal route id is an admin-only detail (verify finding 'Old brand and internal identifiers shown to readers').
    const admin = isAdminUp(viewer?.role);
    for (const m of row.modules) {
      const st = { ...((row.module_state?.[m] ?? initialState(m as ModuleId)) as Record<string, unknown>) };
      const def = MODULES[m as ModuleId];
      if (def) {
        st.source = def.source;
        st.source_ka = SOURCE_KA[def.source] ?? null;
      }
      if (!admin) delete st.route_id;
      modules[m] = st;
    }
    return {
      id: row.id,
      vin: row.vin,
      status: row.status,
      created_at: row.created_at,
      started_at: row.started_at,
      finished_at: row.finished_at,
      cancel_requested_at: row.cancel_requested_at,
      created_by: row.created_by,
      created_role: row.created_role,
      as_of: row.as_of,
      snapshot_set_id: row.snapshot_set_id,
      snapshot_mixed: !!meta.snapshot_mixed,
      params: row.params,
      spend_cents: row.spend_cents,
      expires_at: row.expires_at,
      modules,
      results,
      summary: row.summary && Array.isArray((row.summary as any).top_dealers)
        ? { ...row.summary, top_dealers: withCityEn({ items: (row.summary as any).top_dealers }).items }
        : row.summary ?? null,
      // D7 on the demo (vin-report.md 4.3): the web app prints dealers as 'Dealer #rank (city)' when this is true.
      print_hide_dealer_names: process.env.VIN_DEMO === '1',
    };
  }

  async get(user: AuthUser, id: string) {
    const row = await this.store.get(id);
    if (!this.visible(row, user)) throw this.notFound();
    return this.shape(row, user);
  }

  async list(user: AuthUser, q: { mine?: string; vin?: string; page?: string; size?: string }) {
    const all = q.mine === '0' && isAdminUp(user.role);
    let vin: string | null = null;
    if (q.vin) {
      vin = String(q.vin).trim().toUpperCase();
      if (!/^[A-Z0-9]{6,17}$/.test(vin)) throw reportError('vin', 'invalid_vin', INVALID_VIN_MESSAGE);
    }
    const page = Math.max(1, Math.floor(Number(q.page) || 1));
    const size = Math.min(100, Math.max(1, Math.floor(Number(q.size) || 25)));
    const { items, total } = await this.store.list({ creatorId: all ? null : user.id, vin, page, size });
    return {
      items: items.map((r) => ({
        id: r.id,
        vin: r.vin,
        status: r.status,
        created_at: r.created_at,
        finished_at: r.finished_at,
        modules: r.modules,
        verdict: (r.summary as any)?.verdict?.code ?? null,
        spend_cents: r.spend_cents,
        created_by: r.created_by,
      })),
      total,
      page,
      size,
    };
  }

  // ------------------------------------------------------------------------------------------------------------- cancel
  async cancel(user: AuthUser, id: string): Promise<{ id: string; status: string; vin: string }> {
    const row = await this.store.get(id);
    if (!this.visible(row, user)) throw this.notFound();
    if (row.status !== 'queued' && row.status !== 'running') {
      throw apiError(409, 'already_finished', 'This report has already finished.', { params: { reason: 'already_finished', status: row.status } });
    }
    const flagged = await this.store.requestCancel(id);
    this.runner.cancelLocal(id);
    if (!flagged) {
      const now = await this.store.get(id);
      return { id, vin: row.vin, status: now?.status ?? row.status };
    }
    if (flagged.status === 'queued') {
      // not started anywhere: every module ends skipped(cancelled) now
      const states: Record<string, unknown> = {};
      const t = new Date().toISOString();
      for (const m of flagged.modules) states[m] = { ...initialState(m as ModuleId), ...(flagged.module_state?.[m] ?? {}), status: 'skipped', reason: 'cancelled', finished_at: t };
      await this.store.patch(id, { status: 'cancelled', module_state: states, summary: null, finished: true });
      return { id, vin: row.vin, status: 'cancelled' };
    }
    return { id, vin: row.vin, status: 'running' };
  }

  /** The module ids and their definitions (for the hand-off and the tests). */
  catalog() {
    return Object.values(MODULES).map((m) => ({ id: m.id, group: m.group, paid: m.paid, default_on: m.defaultOn, depends_on: m.dependsOn }));
  }
}

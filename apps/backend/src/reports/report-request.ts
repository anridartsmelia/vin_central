import { createHash } from 'crypto';
import { apiError } from '../common/api-error';
import { DEFAULT_REUSE_DAYS, MODULE_SET, ModuleId, PAID_SOURCES, PaidSource } from './report-catalog';

/**
 * Validation of POST /api/reports and POST /api/reports/estimate (vin-report.md section 3.1).
 *
 * Error codes (vin-report.md section 3.1). Since 2026-10-21 the five contract codes are in the closed set (common/api-error.ts,
 * error-and-states.md section 2, schemas/common.schema.json) and are sent AS the code; `params.reason` and `details[0].issue`
 * still repeat them, so a client that reads the reason keeps working:
 *   invalid_vin, invalid_module, confirm_required    -> 400 with that code
 *   bad repair/as_of/lang/reuse_days                  -> 400 validation_failed (params.reason names the field rule)
 *   too_many_reports                                  -> 429 too_many_reports
 *   already_finished                                  -> 409 already_finished
 */
export interface ReportParams {
  repair_usd: number | null;
  refresh: Record<PaidSource, boolean>;
  reuse_days: Record<PaidSource, number>;
  as_of: string;
  lang: 'en' | 'ka';
  confirm_spend: boolean;
}

export interface ReportRequest {
  vin: string;
  modules: ModuleId[];
  params: ReportParams;
}

const OWN_CODE = new Set(['invalid_vin', 'invalid_module', 'confirm_required']);

export const reportError = (field: string, reason: string, message: string) =>
  apiError(400, OWN_CODE.has(reason) ? (reason as 'invalid_vin' | 'invalid_module' | 'confirm_required') : 'validation_failed', message, {
    params: { reason },
    details: [{ field, issue: reason, message }],
  });

/** A modern VIN: 17 characters, letters and digits without I, O and Q (ISO 3779). */
export const STRICT_VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
/** What a stored legacy record may look like (vehicles holds short pre-1981 and hand-entered VINs): accepted only when it exists. */
export const LEGACY_VIN_RE = /^[A-Z0-9]{6,17}$/;
export const INVALID_VIN_MESSAGE = 'A VIN is 17 letters and digits, without I, O or Q.';
export const isStrictVin = (vin: string): boolean => STRICT_VIN_RE.test(vin);

export function todayUtc(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

function isCalendarDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const t = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return t.getUTCFullYear() === Number(m[1]) && t.getUTCMonth() === Number(m[2]) - 1 && t.getUTCDate() === Number(m[3]);
}

export function parseReportRequest(body: unknown, now = new Date()): ReportRequest {
  const b = (body && typeof body === 'object' && !Array.isArray(body) ? body : {}) as Record<string, unknown>;

  const vin = typeof b.vin === 'string' ? b.vin.trim().toUpperCase() : '';
  // The strict 17-character check is completed by ReportsService.assertKnownVin: a shorter or I/O/Q VIN passes only when
  // vehicles already holds it (verify finding 'Invalid VIN accepted').
  if (!LEGACY_VIN_RE.test(vin)) throw reportError('vin', 'invalid_vin', INVALID_VIN_MESSAGE);

  if (!Array.isArray(b.modules) || b.modules.length === 0) {
    throw reportError('modules', 'invalid_module', 'Tick at least one module.');
  }
  const mods = new Set<ModuleId>();
  for (const m of b.modules) {
    if (typeof m !== 'string' || !MODULE_SET.has(m)) {
      throw reportError('modules', 'invalid_module', `Unknown module: ${String(m).slice(0, 40)}.`);
    }
    mods.add(m as ModuleId);
  }
  mods.add('facts.vehicle');
  const modules = [...mods].sort();

  let repair: number | null = null;
  if (b.repair_usd !== undefined && b.repair_usd !== null && b.repair_usd !== '') {
    const n = typeof b.repair_usd === 'number' ? b.repair_usd : Number(b.repair_usd);
    if (!Number.isFinite(n) || n < 0 || n > 100000) throw reportError('repair_usd', 'invalid_repair', 'The repair estimate is a number of dollars from 0 to 100000.');
    repair = Math.round(n);
  }

  const refresh = { apiauctions: false, carfax: false, ai_guarantee: false } as Record<PaidSource, boolean>;
  if (b.refresh !== undefined && b.refresh !== null) {
    if (typeof b.refresh !== 'object' || Array.isArray(b.refresh)) throw reportError('refresh', 'invalid_refresh', 'refresh is an object.');
    for (const [k, v] of Object.entries(b.refresh as Record<string, unknown>)) {
      if (!(PAID_SOURCES as readonly string[]).includes(k)) throw reportError('refresh', 'invalid_refresh', `refresh.${k.slice(0, 30)} is not a paid source.`);
      if (typeof v !== 'boolean') throw reportError('refresh', 'invalid_refresh', `refresh.${k} is true or false.`);
      refresh[k as PaidSource] = v;
    }
  }
  // A refresh of a module that is not ticked has no effect; it is dropped so it neither needs a confirm nor changes the key.
  for (const s of PAID_SOURCES) {
    const mod = s === 'apiauctions' ? 'collect.apiauctions' : s === 'carfax' ? 'collect.carfax' : 'ai.guarantee';
    if (!mods.has(mod)) refresh[s] = false;
  }

  const reuse = { ...DEFAULT_REUSE_DAYS };
  if (b.reuse_days !== undefined && b.reuse_days !== null) {
    if (typeof b.reuse_days !== 'object' || Array.isArray(b.reuse_days)) throw reportError('reuse_days', 'invalid_reuse_days', 'reuse_days is an object.');
    for (const [k, v] of Object.entries(b.reuse_days as Record<string, unknown>)) {
      if (!(PAID_SOURCES as readonly string[]).includes(k)) throw reportError('reuse_days', 'invalid_reuse_days', `reuse_days.${k.slice(0, 30)} is not a paid source.`);
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 365) throw reportError('reuse_days', 'invalid_reuse_days', 'reuse_days are whole days from 1 to 365.');
      reuse[k as PaidSource] = v;
    }
  }

  const confirm = b.confirm_spend === true;
  if (Object.values(refresh).some(Boolean) && !confirm) {
    throw reportError('confirm_spend', 'confirm_required', 'A paid refresh is ticked: confirm the spend (confirm_spend: true).');
  }

  let asOf = todayUtc(now);
  if (b.as_of !== undefined && b.as_of !== null && b.as_of !== '') {
    if (typeof b.as_of !== 'string' || !isCalendarDate(b.as_of)) throw reportError('as_of', 'as_of_invalid', 'as_of is a date: YYYY-MM-DD.');
    asOf = b.as_of;
  }

  let lang: 'en' | 'ka' = 'en';
  if (b.lang !== undefined && b.lang !== null) {
    if (b.lang !== 'en' && b.lang !== 'ka') throw reportError('lang', 'invalid_lang', 'lang is en or ka.');
    lang = b.lang as 'en' | 'ka';
  }

  return { vin, modules, params: { repair_usd: repair, refresh, reuse_days: reuse, as_of: asOf, lang, confirm_spend: confirm } };
}

/** JSON with sorted keys (the idempotency key must not depend on key order). */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

/** sha256(creator | vin | modules | params minus lang) (section 2.5). */
export function idemKey(creatorId: number, req: ReportRequest): string {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { lang, ...rest } = req.params;
  return createHash('sha256').update(`${creatorId}|${req.vin}|${req.modules.join(',')}|${stableJson(rest)}`).digest('hex');
}

export function anyRefresh(p: ReportParams): boolean {
  return Object.values(p.refresh).some(Boolean);
}

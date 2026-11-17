import type { Policy } from './sheets/PolicyForm';
import { DEFAULT_POLICY } from './sheets/PolicyForm';
import { CORRECT_KEYS } from './sheets/FactsSheet';

/**
 * The Car page's state in the URL (spec 2.9: every state is a URL).
 *
 *   #/car/vin/<VIN>?repair=1500                       a repair estimate
 *   #/car/vin/<VIN>?repair=unknown                    "I don't know yet": the bid before repairs
 *   #/car/vin/<VIN>                                   no estimate: the answer asks for one
 *   &margin=12&capital=18&buffer=100&contingency=500  the bid settings (percent / dollars)
 *   &make=&model=&year=&mileage_km=&damage=&title=&est_retail_usd=   corrections
 *
 * Defaults are left out of the URL, so a shared link stays short.
 */
export type RepairParam = number | 'unknown' | null;

export const REPAIR_UNKNOWN = 'unknown';

/** The repair-estimate field is hidden for now (user, 2026-10-21): every car is priced with the repair
 *  'not known yet' (the bid before repairs). Set to true to bring the field back. */
export const REPAIR_INPUT = false;

export function readRepair(q: URLSearchParams): RepairParam {
  const s = q.get('repair');
  if (s === REPAIR_UNKNOWN) return 'unknown';
  if (s === null || s.trim() === '') return REPAIR_INPUT ? null : 'unknown';
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

const POLICY_PARAMS: { k: keyof Policy; q: string; api: string; scale: number }[] = [
  { k: 'margin', q: 'margin', api: 'margin_pct', scale: 100 },
  { k: 'capital', q: 'capital', api: 'capital_rate', scale: 100 },
  { k: 'buffer', q: 'buffer', api: 'risk_factor', scale: 100 },
  { k: 'contingency', q: 'contingency', api: 'repair_contingency', scale: 1 },
];

/** The route's settings, falling back to the defaults. */
export function readPolicy(q: URLSearchParams): Policy {
  const out = { ...DEFAULT_POLICY };
  for (const p of POLICY_PARAMS) {
    const s = q.get(p.q);
    const n = s == null ? NaN : Number(s);
    if (Number.isFinite(n) && n >= 0) out[p.k] = n / p.scale;
  }
  return out;
}

/** A settings change as a query patch (a default removes the param). */
export function policyPatch(cur: Policy, change: Partial<Policy>): Record<string, string | null> {
  const next = { ...cur, ...change };
  const out: Record<string, string | null> = {};
  for (const p of POLICY_PARAMS) {
    const v = next[p.k];
    out[p.q] = Math.abs(v - DEFAULT_POLICY[p.k]) < 1e-9 ? null : String(Math.round(v * p.scale * 100) / 100);
  }
  return out;
}

export function readOverrides(q: URLSearchParams): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of CORRECT_KEYS) { const v = q.get(k); if (v) out[k] = v; }
  return out;
}

/** A corrections change as a query patch: every override key is set or removed. */
export function overridesPatch(o: Record<string, string>): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const k of CORRECT_KEYS) out[k] = o[k] ?? null;
  return out;
}

/** The /api/vinprice query for this route. */
export function apiQuery(vin: string, q: URLSearchParams): Record<string, string> {
  const out: Record<string, string> = { vin: vin.trim().toUpperCase() };
  const r = readRepair(q);
  if (typeof r === 'number') out.repair = String(r);
  for (const p of POLICY_PARAMS) {
    const s = q.get(p.q);
    const n = s == null ? NaN : Number(s);
    if (Number.isFinite(n) && n >= 0) out[p.api] = String(n / p.scale);
  }
  Object.assign(out, readOverrides(q));
  return out;
}

/** Clean a typed VIN: upper case, no spaces. */
export const cleanVin = (s: string) => s.replace(/\s+/g, '').toUpperCase();

import { buildHash } from '../../kit/route';
import type { Route } from '../../kit/route';
import { matchPattern } from '../../shell/registry';
import { KEEP_QUERY, OLD_ADDRESSES, VIN_RE } from './table';

/**
 * Pure: the new hash for an old address, or null when the address is not an old one.
 * `answers(path)` says whether some real page (not a redirect, not a "not built yet" page)
 * answers a path; the first candidate it accepts wins, the last candidate is the fallback.
 */
export function targetFor(r: Route, answers: (path: string[]) => boolean): string | null {
  for (const a of OLD_ADDRESSES) {
    const params = matchPattern(a.pattern, r.path);
    if (!params) continue;
    const vin = params.vin && VIN_RE.test(params.vin) ? params.vin.toUpperCase() : (VIN_RE.test(r.query.get('vin') ?? '') ? r.query.get('vin')!.toUpperCase() : null);
    const q = new URLSearchParams();
    for (const k of KEEP_QUERY) { const v = r.query.get(k); if (v) q.set(k, v); }
    const usable = a.to.filter((t) => !t.includes(':vin') || vin);
    const paths = usable.map((t) => t.replace(':vin', vin ?? '').split('/').filter(Boolean));
    const pick = paths.find((p) => answers(p)) ?? paths[paths.length - 1] ?? ['car'];
    return buildHash(pick, q);
  }
  return null;
}

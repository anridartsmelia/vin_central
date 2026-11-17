import type { TranslateVars } from '../../kit/i18n';

/** Cents as dollars with cents: 100 -> "$1.00", 1 -> "$0.01". */
export function cents(c: number): string {
  return '$' + (Math.max(0, c) / 100).toFixed(2);
}

/** Whole days from an ISO date to `now`. */
export function daysBetween(iso: string, now: Date): number {
  const d = new Date(iso.length === 10 ? iso + 'T00:00:00Z' : iso);
  if (Number.isNaN(d.getTime())) return 0;
  return Math.floor((now.getTime() - d.getTime()) / 86_400_000);
}

/** A rough duration for a checklist badge: "about 8 s", "about 1 min", "up to 6 min". */
export function timeHint(secs: number, tp: TranslateVars): string {
  if (secs >= 300) return tp('up to {n} min', { n: Math.round(secs / 60) });
  if (secs >= 60) return tp('about {n} min', { n: Math.round(secs / 60) });
  return tp('about {n} s', { n: secs });
}

/** A measured duration: 812 -> "0.8 s", 64000 -> "1 min 4 s". */
export function took(ms: number | null | undefined, tp: TranslateVars): string {
  if (ms == null) return '';
  if (ms < 60_000) return tp('{n} s', { n: (ms / 1000).toFixed(ms < 10_000 ? 1 : 0) });
  const m = Math.floor(ms / 60_000);
  return tp('{m} min {s} s', { m, s: Math.round((ms % 60_000) / 1000) });
}

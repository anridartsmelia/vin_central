// Vocabulary shared by every AI view: one label per verdict, one tone per
// meaning. Georgian is first-class here — the guarantee decision is read by
// the Tbilisi desk, not only by the analyst who triggered it.
import type { AiVerdict } from '../../api/types';

export const VERDICT_EN: Record<AiVerdict, string> = {
  REJECTED: 'Guarantee refused',
  ELIGIBLE: 'Guarantee approved',
  ELIGIBLE_DOLL_RISK: 'Approved — doll risk',
};

export const VERDICT_KA: Record<AiVerdict, string> = {
  REJECTED: 'არ გაიცემა გარანტია',
  ELIGIBLE: 'გარანტია გაიცემა',
  ELIGIBLE_DOLL_RISK: 'გარანტია გაიცემა — კუკლის რისკი',
};

/** Maps onto the app's status colors — never onto the brand color. */
export const VERDICT_TONE: Record<AiVerdict, 'good' | 'warn' | 'bad'> = {
  REJECTED: 'bad',
  ELIGIBLE: 'good',
  ELIGIBLE_DOLL_RISK: 'warn',
};

export const SEVERITY_TONE: Record<string, 'good' | 'warn' | 'bad'> = {
  minor: 'good',
  moderate: 'warn',
  severe: 'bad',
};

/** FRONT_BUMPER_COVER -> "Front bumper cover". The raw code stays in a title. */
export const humanCode = (s: string): string => {
  const t = s.replace(/_/g, ' ').toLowerCase().trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

export const pct = (n: number | null | undefined): string =>
  n == null ? '—' : `${Math.round(n * 100)}%`;

export const cents = (n: number | null | undefined): string =>
  n == null ? '—' : `$${(n / 100).toFixed(2)}`;

/** "7 Sep 2026, 14:09" — stable across locales, short enough for a table. */
export const stamp = (iso: string | null): string =>
  !iso
    ? '—'
    : new Date(iso).toLocaleString(undefined, {
        day: 'numeric', month: 'short', year: 'numeric',
        hour: '2-digit', minute: '2-digit',
      });

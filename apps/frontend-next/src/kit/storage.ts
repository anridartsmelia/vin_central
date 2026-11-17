/**
 * The one place the app touches localStorage.
 *
 * Why one wrapper: storage can be missing, full, blocked (a private window, a policy) or can
 * throw on access, and the page must still render. Every read and write here is inside
 * try/catch and returns "nothing" on failure; nothing else in src/ may call
 * `localStorage` (npm run tips:check fails on it). Storage holds per-viewer conveniences
 * (language, theme, Explain mode, a dismissed card, a list layout). It never holds the
 * session: the session is the HttpOnly cookie, and a Bearer token is never stored.
 *
 * One key set, all starting with `vp.`:
 *
 *   vp.lang      'en' | 'ka'
 *   vp.theme     'auto' | 'light' | 'dark'
 *   vp.explain   '1' | '0'
 *   vp.coach     '1'   the "Start here" card was dismissed
 *   vp.<area>.<name>   anything a screen wants to remember (vp.vehicles.layout, vp.myauto.layout)
 *
 * `migrateStorage()` runs once, first thing at boot (main.tsx), and moves the keys of the
 * two apps this one replaces onto that set. index.html's pre-paint script reads the new key
 * and then the old ones, because it runs before the migration.
 */

export const KEYS = {
  lang: 'vp.lang',
  theme: 'vp.theme',
  explain: 'vp.explain',
  coach: 'vp.coach',
} as const;

export function storageGet(key: string): string | null {
  try { return window.localStorage.getItem(key); } catch { return null; }
}

/** True when the value was stored. A false is not an error: the preference is a convenience. */
export function storageSet(key: string, value: string): boolean {
  try { window.localStorage.setItem(key, value); return true; } catch { return false; }
}

export function storageRemove(key: string): void {
  try { window.localStorage.removeItem(key); } catch { /* nothing to remove, or no storage */ }
}

/**
 * Old key -> new key, in priority order: for a new key the FIRST old key that has a value
 * wins, and only when the new key is still empty (a choice made in this app is never
 * overwritten by an old one).
 */
export const MIGRATIONS: { to: string; from: string[] }[] = [
  { to: KEYS.lang, from: ['demandlab.lang', 'vc.lang', 'vc.reportLang'] },
  { to: KEYS.theme, from: ['demandlab.theme', 'vc.theme'] },
  { to: KEYS.explain, from: ['demandlab.explain'] },
  { to: KEYS.coach, from: ['demandlab.coach'] },
  { to: 'vp.vehicles.layout', from: ['vc.layout'] },
  { to: 'vp.myauto.layout', from: ['vc.myauto.layout'] },
];

/**
 * Keys that are deleted and never copied. `vc.token` is the old app's JWT in localStorage:
 * script-readable, so it must not outlive the move to the HttpOnly cookie.
 */
export const DROPPED = ['vc.token'];

export interface MigrationReport { moved: string[]; removed: string[] }

/** Idempotent: a second run finds nothing to do. Returns what it did (for tests and the console). */
export function migrateStorage(): MigrationReport {
  const moved: string[] = [];
  const removed: string[] = [];
  for (const { to, from } of MIGRATIONS) {
    const hasNew = storageGet(to) !== null;
    let taken = hasNew;
    for (const old of from) {
      const v = storageGet(old);
      if (v === null) continue;
      if (!taken) {
        if (storageSet(to, v)) { moved.push(`${old} -> ${to}`); taken = true; }
      }
      storageRemove(old);
      removed.push(old);
    }
  }
  for (const k of DROPPED) {
    if (storageGet(k) !== null) { storageRemove(k); removed.push(k); }
  }
  return { moved, removed };
}

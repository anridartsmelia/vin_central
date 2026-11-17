/**
 * The app's Georgian dictionary: one file per package, merged here
 * (spec docs/ux-redesign.md section 9.1), plus the dictionaries the feature folders bring.
 *
 * The English sentence is the key; a missing entry falls back to the English.
 * Each package adds keys ONLY to its own file. A key may live in only one package file;
 * a string two packages need belongs in ka/shared.ts. A package file may
 * override a LEGACY key only for the terminology fixes of section 8.3, and
 * `npm run i18n:check` prints every override so they can be reviewed.
 *
 * Merge order is fixed; later wins: legacy, shared, shell, auth, the Lab packages, then
 * the feature folders in name order.
 *
 * This module is only ever reached through a dynamic import() (lib/i18n.tsx), so Vite puts
 * it, and every dictionary below, in chunks an English reader never downloads.
 *
 * Feature folders (src/features/<name>/) self-register: every file matching
 * `features/<name>/i18n/<name>.ka.ts` that exports `KA` (or a default) is merged without
 * anyone editing this file (slices never edit shared files). The i18n
 * checker reads the same files.
 */
import { LEGACY } from './ka/legacy';
import { SHARED } from './ka/shared';
import { SHELL } from './ka/shell';
import { AUTH } from './ka/auth';
import { CAR } from './ka/car';
import { CARMODEL } from './ka/carmodel';
import { MARKET } from './ka/market';
import { SIGNALS } from './ka/signals';
import { LEARN } from './ka/learn';

type Dict = Record<string, string>;

const FEATURE_DICTS = import.meta.glob<{ KA?: Dict; default?: Dict }>(
  '../features/*/i18n/*.ka.ts', { eager: true },
);

export function buildKa(): Dict {
  const features: Dict = {};
  for (const path of Object.keys(FEATURE_DICTS).sort()) {
    const m = FEATURE_DICTS[path];
    Object.assign(features, m.KA ?? m.default ?? {});
  }
  return { ...LEGACY, ...SHARED, ...SHELL, ...AUTH, ...CAR, ...CARMODEL, ...MARKET, ...SIGNALS, ...LEARN, ...features };
}

export { LEGACY, SHARED, SHELL, AUTH, CAR, CARMODEL, MARKET, SIGNALS, LEARN };

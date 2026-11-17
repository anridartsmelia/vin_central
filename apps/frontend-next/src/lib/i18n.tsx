import type { ReactNode } from 'react';
import { LangProvider as KitLangProvider, missingFrom } from '../kit/i18n';
import type { Dict } from '../kit/i18n';

/**
 * Re-export stub. The provider and hooks live in `kit/i18n`; every existing `../lib/i18n`
 * import keeps working unchanged. New code imports from `kit/i18n` directly.
 *
 * What this file adds is the app's Georgian dictionary, loaded on demand: `import('../i18n')`
 * is a dynamic import, so the dictionaries (about 400 kB of source) are a separate chunk that
 * an English reader never fetches. The merged dictionary is built in
 * src/i18n/index.ts from the legacy file, one file per package and the feature folders'
 * own `i18n/*.ka.ts` files.
 */
export * from '../kit/i18n';

export async function loadKa(): Promise<Dict> {
  const m = await import('../i18n');
  return m.buildKa();
}

export function LangProvider({ children }: { children: ReactNode }) {
  return <KitLangProvider loadDict={loadKa}>{children}</KitLangProvider>;
}

/** Strings the Georgian dictionary has no entry for. Used by the dev check. */
export async function missing(strings: string[]): Promise<string[]> {
  return missingFrom(await loadKa(), strings);
}

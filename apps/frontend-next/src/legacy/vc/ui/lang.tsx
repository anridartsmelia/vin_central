import type { ReactNode } from 'react';
import { useLang as useAppLang } from '../../../kit/i18n';
import type { Lang } from '../api/types';

/**
 * vin-central's language context, bridged to the app's (kit/i18n).
 *
 * The old app kept its own `vc.lang` in localStorage. Inside the platform there is one
 * language: the header toggle (EN / KA) sets it, and every ported screen re-renders with it,
 * because `useLang()` here reads the app's state. `setLang` sets the app's language too, so a
 * ported language switch and the header toggle can never disagree.
 *
 * vin-central's own copy (ui/strings.ts `tr`, lib/glossary.ts, features/ai/labels.ts) stays
 * its bilingual [en, ka] tables; it simply reads this `lang`.
 *
 * `LangProvider` is a pass-through so an old wrapper compiles.
 */
interface LangCtx {
  lang: Lang;
  setLang: (l: Lang) => void;
  /** True when the reader is on Georgian, for the few places that need to know. */
  ka: boolean;
}

export function LangProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

export const useLang = (): LangCtx => {
  const { lang, set } = useAppLang();
  return { lang, setLang: set, ka: lang === 'ka' };
};

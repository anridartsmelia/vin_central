import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { Lang } from '../api/types';

const KEY = 'vc.lang';

interface LangCtx {
  lang: Lang;
  setLang: (l: Lang) => void;
  /** True when the reader is on Georgian — for the few places that need to know. */
  ka: boolean;
}

const Ctx = createContext<LangCtx>({ lang: 'en', setLang: () => {}, ka: false });

/**
 * The reader's language, for the whole application.
 *
 * This used to live inside the report modal, which meant Georgian existed on
 * exactly one screen: the list, the search, the vehicle drawer, every toast and
 * all of admin stayed English. For a desk that reads Georgian that is an
 * English application with one translated island in it — the single biggest
 * obstacle to someone who knows cars but not English.
 *
 * Stored under the same key the report used, so an existing preference carries
 * over rather than resetting to English on first load.
 */
export function LangProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => {
    try {
      const stored = localStorage.getItem(KEY) ?? localStorage.getItem('vc.reportLang');
      return stored === 'ka' ? 'ka' : 'en';
    } catch {
      return 'en';
    }
  });

  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    try {
      localStorage.setItem(KEY, l);
    } catch {
      /* private window — the preference is a convenience, not state */
    }
    // Screen readers and `:lang()` rules both key off this, and Georgian needs
    // its own font stack.
    document.documentElement.lang = l === 'ka' ? 'ka' : 'en';
    document.documentElement.dataset.lang = l;
  }, []);

  const value = useMemo(() => ({ lang, setLang, ka: lang === 'ka' }), [lang, setLang]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useLang = () => useContext(Ctx);

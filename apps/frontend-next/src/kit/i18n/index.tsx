import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { KEYS, storageGet, storageSet } from '../storage';

export type Lang = 'en' | 'ka';
export type Dict = Record<string, string>;

/**
 * Translation keyed by the English sentence itself, not by an invented code.
 *
 * Moved here from lib/i18n.tsx (which now re-exports this). The dictionary is either a
 * prop (`dict`) or, in the unified app, loaded on demand (`loadDict`): the Georgian
 * dictionaries are about 400 kB of source, so an English reader never downloads them (plan
 * section 6). A missing entry still falls back to the English.
 *
 * Language comes from, in order: `?lang=` (in the hash query or the page query), then
 * storage `vp.lang` (kit/storage), then the browser. index.html sets `<html lang>` from the
 * same sources before first paint.
 *
 * With `loadDict`, a reader who starts in Georgian sees nothing (not English) until the
 * dictionary has arrived; a reader who switches to Georgian keeps the page on screen and it
 * re-renders in Georgian when the dictionary lands. A dictionary that fails to load leaves
 * the English on screen and says so on the console; it never blocks the app.
 *
 * `?lang=long` is a development pseudo-locale: English, padded by half its length with
 * Georgian filler, so a layout that only fits English shows up before a translator does.
 */
interface LangState {
  lang: Lang;
  /** `?lang=long`: English padded by 50%. Development only. */
  long: boolean;
  set: (l: Lang) => void;
  dict: Dict;
  /** True while the Georgian dictionary is being fetched (a switch to ka, not yet landed). */
  loading: boolean;
}

const Ctx = createContext<LangState>({ lang: 'en', long: false, set: () => {}, dict: {}, loading: false });

export const LANG_KEY = KEYS.lang;

/** The language the provider last chose. Read by API clients that pass `?lang=` to the server. */
let ACTIVE: Lang = 'en';
export function activeLang(): Lang {
  return ACTIVE;
}

export function normalise(s: string): string {
  // Multi-line JSX strings arrive with the source file's indentation baked in.
  return s.replace(/\s+/g, ' ').trim();
}

/** Query parameters from both the page query and the hash route's query. Hash wins. */
export function urlParams(): URLSearchParams {
  const out = new URLSearchParams();
  if (typeof location === 'undefined') return out;
  new URLSearchParams(location.search).forEach((v, k) => out.set(k, v));
  const h = location.hash;
  const i = h.indexOf('?');
  if (i >= 0) new URLSearchParams(h.slice(i + 1)).forEach((v, k) => out.set(k, v));
  return out;
}

function initial(): { lang: Lang; long: boolean } {
  const q = urlParams().get('lang');
  if (q === 'long') return { lang: 'en', long: true };
  if (q === 'en' || q === 'ka') return { lang: q, long: false };
  const saved = storageGet(LANG_KEY);
  if (saved === 'en' || saved === 'ka') return { lang: saved, long: false };
  if (typeof navigator !== 'undefined' && navigator.language?.startsWith('ka')) {
    return { lang: 'ka', long: false };
  }
  return { lang: 'en', long: false };
}

/** Rewrite a `lang=` already in the URL, so a reload does not undo the reader's choice. */
function rewriteUrlLang(l: Lang) {
  try {
    const h = location.hash;
    const i = h.indexOf('?');
    if (i >= 0) {
      const q = new URLSearchParams(h.slice(i + 1));
      if (q.has('lang')) {
        q.set('lang', l);
        history.replaceState(history.state, '', `${location.pathname}${location.search}${h.slice(0, i)}?${q}`);
      }
    }
    const s = new URLSearchParams(location.search);
    if (s.has('lang')) {
      s.set('lang', l);
      history.replaceState(history.state, '', `${location.pathname}?${s}${location.hash}`);
    }
  } catch {
    /* not worth failing over */
  }
}

export function LangProvider({ dict: fixed, loadDict, children }: {
  /** A dictionary known up front (tests, small apps). */
  dict?: Dict;
  /** Fetches the Georgian dictionary; called at most once, and only when Georgian is shown. */
  loadDict?: () => Promise<Dict>;
  children: ReactNode;
}) {
  const [state, setState] = useState(() => {
    const s = initial();
    ACTIVE = s.lang;
    return s;
  });
  const [loaded, setLoaded] = useState<Dict | null>(null);
  // Only the very first paint is held back; a later switch keeps the page up.
  const [booting, setBooting] = useState(() => !!loadDict && state.lang === 'ka');

  const set = useCallback((l: Lang) => {
    ACTIVE = l;
    // Written synchronously, not in an effect: API clients read it on the very fetch the
    // language change triggers, which runs before an effect would have stored it.
    storageSet(LANG_KEY, l);
    rewriteUrlLang(l);
    setState({ lang: l, long: false });
  }, []);

  useEffect(() => {
    ACTIVE = state.lang;
    if (!state.long) storageSet(LANG_KEY, state.lang);
    document.documentElement.lang = state.lang;
  }, [state]);

  const wantKa = state.lang === 'ka' && !state.long;
  useEffect(() => {
    if (!loadDict || !wantKa || loaded) return;
    let live = true;
    loadDict().then(
      (d) => { if (live) { setLoaded(d); setBooting(false); } },
      (e) => {
        console.error('[i18n] the Georgian dictionary did not load; showing English', e);
        if (live) { setLoaded({}); setBooting(false); }
      },
    );
    return () => { live = false; };
  }, [loadDict, wantKa, loaded]);

  const dict = fixed ?? loaded ?? EMPTY;
  const loading = !!loadDict && wantKa && !loaded;
  const value = useMemo(() => ({ lang: state.lang, long: state.long, set, dict, loading }),
                        [state, set, dict, loading]);
  if (booting) return null;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
const EMPTY: Dict = {};

export function useLang() {
  return useContext(Ctx);
}

/** Georgian filler at half the English length, in words, so it wraps like real text. */
function pad(s: string): string {
  const n = Math.ceil(s.length * 0.5);
  if (n < 2) return s;
  const words: string[] = [];
  let len = 0;
  while (len < n) { words.push('ქართული'); len += 8; }
  return `${s} ${words.join(' ')}`;
}

export type Translate = (s: string) => string;
export type TranslateVars = (key: string, vars: Record<string, string | number>) => string;

/** `t('Time to sell')`: the Georgian when there is one. */
export function useT(): Translate {
  const { lang, long, dict } = useContext(Ctx);
  return useMemo(() => {
    if (long) return (s: string) => pad(s);
    if (lang === 'en') return (s: string) => s;
    return (s: string) => dict[normalise(s)] ?? s;
  }, [lang, long, dict]);
}

export function fill(text: string, vars: Record<string, string | number>): string {
  return Object.entries(vars).reduce(
    (acc, [k, v]) => acc.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v)), text);
}

/**
 * `tp('Worth in {n} months', { n: 6 })`: a translated sentence with values dropped in.
 * The placeholder stays in the key, so the translation can put the value where Georgian
 * grammar wants it. Never glue a case suffix after a placeholder (spec 9.2).
 */
export function useTp(): TranslateVars {
  const t = useT();
  return useMemo(() => (key: string, vars: Record<string, string | number>) => fill(t(key), vars),
                 [t]);
}

/** Everything a pure formatter or a NumberSpec needs to write words: `{ t, tp, lang }`. */
export interface T {
  t: Translate;
  tp: TranslateVars;
  lang: Lang;
}

export function useTx(): T {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  return useMemo(() => ({ t, tp, lang }), [t, tp, lang]);
}

/**
 * Month names, supplied rather than looked up: measured in the browser this runs in,
 * `Intl` resolves `ka-GE` to `en-US`, so asking the runtime for a Georgian month silently
 * returns an English one.
 */
export const KA_MONTHS = ['იანვარი', 'თებერვალი', 'მარტი', 'აპრილი', 'მაისი', 'ივნისი',
                          'ივლისი', 'აგვისტო', 'სექტემბერი', 'ოქტომბერი', 'ნოემბერი',
                          'დეკემბერი'];
export const KA_MONTHS_SHORT = ['იან', 'თებ', 'მარ', 'აპრ', 'მაი', 'ივნ',
                                'ივლ', 'აგვ', 'სექ', 'ოქტ', 'ნოე', 'დეკ'];
export const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
                          'August', 'September', 'October', 'November', 'December'];
export const EN_MONTHS_SHORT = EN_MONTHS.map((m) => m.slice(0, 3));

export function monthYear(d: Date, lang: Lang): string {
  const names = lang === 'ka' ? KA_MONTHS : EN_MONTHS;
  return `${names[d.getMonth()]} ${d.getFullYear()}`;
}

/** Axis-width label: `Jan '25` / `იან '25`. */
export function monthShort(d: Date, lang: Lang): string {
  const yy = String(d.getFullYear()).slice(2);
  const m = (lang === 'ka' ? KA_MONTHS_SHORT : EN_MONTHS_SHORT)[d.getMonth()];
  return `${m} '${yy}`;
}

/** Strings a dictionary has no entry for. */
export function missingFrom(dict: Dict, strings: string[]): string[] {
  return strings.filter((s) => !(normalise(s) in dict));
}

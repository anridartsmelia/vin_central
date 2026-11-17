import { useCallback } from 'react';
import type { ReactNode } from 'react';
import { useLang, useT } from '../../kit/i18n';
import {
  EnglishOnly, pick, useCardIndex, useExplain, useVocabulary,
} from '../../kit/explain';
import type { Bi, CardIndexEntry } from '../../kit/explain';
import { buildHash, useRoute } from '../../kit/route';
import { PageHeader } from '../../kit/ui';
import { methodName } from '../../lib/words';
import './learn.css';

/**
 * Pieces every Learn page shares (WP9, spec 4.15-4.20).
 *
 * Method and family names come from the registry (/api/models), never from a map in this
 * folder (spec 11.3 WP9.4): the registry is what VIN Oracle and the sheets read too, so a
 * name can only change in one place.
 */

/** The registry families that count as "AI" for the question on #/learn/ai. */
export const AI_FAMILIES = ['neural', 'foundation', 'llm'];

/** A cards_index entry as /api/models serves it (WP7 added `shown_on`, the new screen ids). */
export type IndexEntry = CardIndexEntry & { shown_on?: string[] };

/** Registry text in the reader's language, with the "(English only)" marker on a fallback. */
export function Reg({ b }: { b: Bi | null | undefined }) {
  const { lang } = useLang();
  const p = pick(b, lang);
  if (!p.text) return null;
  return <span lang={p.lang}>{p.text}{p.fallback && <EnglishOnly />}</span>;
}

/** A hash link that keeps the reader's language, theme and Explain mode. */
export function useHref(): (path: string | string[], query?: Record<string, string | number | null | undefined>) => string {
  const r = useRoute();
  return (path, query) => {
    const q = new URLSearchParams();
    for (const k of ['lang', 'theme', 'explain']) { const v = r.query.get(k); if (v) q.set(k, v); }
    for (const [k, v] of Object.entries(query ?? {})) if (v !== null && v !== undefined && v !== '') q.set(k, String(v));
    return buildHash(path, q);
  };
}

/** One Learn page: an optional way back, the question as the only h1, then the body. */
export function LearnShell({ page, title, lede, back, wide, children }: {
  page: string;
  title: string;
  lede?: ReactNode;
  back?: { path: string; label: string };
  wide?: boolean;
  children: ReactNode;
}) {
  const href = useHref();
  return (
    <main className={'dl-page dl-learn' + (wide ? ' dl-page--wide' : '')} data-page={`learn.${page}`}>
      <PageHeader title={title} sub={lede}
                  back={back ? { href: href(back.path), label: back.label } : undefined} />
      {children}
    </main>
  );
}

/**
 * A method's reader name: the registry card name, then the /api/models status title, then
 * the legacy word list (only while the registry has not loaded). Never a raw id.
 */
export function useMethodName(): (id: string) => string {
  const t = useT();
  const { lang } = useLang();
  const index = useCardIndex();
  const models = useExplain().registry.models?.models;
  // Stable between renders: results built from it feed useRegisterNumbers, which must not
  // see a new data object on every render.
  return useCallback((id: string) => {
    const e = index?.find((c) => c.id === id);
    if (e) return pick(e.name, lang).text;
    const m = models?.find((x) => x.name === id || x.card === id);
    if (m?.title) return pick(m.title, lang).text;
    return t(methodName(id));
  }, [index, models, lang, t]);
}

/** A method's registry family key ('neural', 'statistical', ...), or null when unknown. */
export function useFamilyOf(): (id: string) => string | null {
  const index = useCardIndex();
  const models = useExplain().registry.models?.models;
  return useCallback((id: string) => index?.find((c) => c.id === id)?.family
    ?? models?.find((x) => x.name === id || x.card === id)?.family
    ?? null, [index, models]);
}

/** A family's reader name from vocabulary.families. */
export function useFamilyName(): (family: string | null) => string {
  const { lang } = useLang();
  const vocab = useVocabulary();
  return useCallback((family: string | null) => (family && vocab?.families?.[family]
    ? pick(vocab.families[family], lang).text : ''), [vocab, lang]);
}

/** The registry is still on its way (neither loaded nor failed). */
export function useRegistryLoading(): boolean {
  const { registry } = useExplain();
  return !registry.models && !registry.error;
}

/** Every entry in cards_index, typed with `shown_on`. */
export function useIndex(): IndexEntry[] | null {
  return useCardIndex() as IndexEntry[] | null;
}

/**
 * English stand-ins for the Learn screen names, used only while the registry has not
 * answered. The names themselves are registry text (vocabulary.screens, en + ka), so the
 * page titles, the hub rows and the header "?" sheet all say the same thing.
 */
const SCREEN_EN: Record<string, string> = {
  'dl.learn.home': 'Learn',
  'dl.learn.methods': 'Methods',
  'dl.learn.method': 'One method',
  'dl.learn.words': 'Words we use',
  'dl.learn.test': 'How we test',
  'dl.learn.ai': 'Did the AI beat simpler methods?',
  'dl.learn.record': 'Track record',
  'dl.learn.data': 'Where the data comes from',
  'dl.learn.walk': 'Presenter walk',
  'dl.learn.calc': 'How the numbers are calculated',
};

/** A registry screen's reader name (e.g. 'dl.learn.test' -> "How we test"). */
export function useScreenName(): (id: string) => string {
  const { lang } = useLang();
  const vocab = useVocabulary();
  return useCallback((id: string) => {
    const s = vocab?.screens?.[id];
    return s ? pick(s.name, lang).text : SCREEN_EN[id] ?? id;
  }, [vocab, lang]);
}

/** The first sentence of a registry paragraph, for one-line summaries. */
export function firstSentence(s: string): string {
  const m = /^(.+?[.?!])(\s|$)/.exec(s.trim());
  return m ? m[1] : s;
}

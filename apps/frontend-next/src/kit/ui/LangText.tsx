import type { ReactNode } from 'react';
import { useLang, useT, type Lang } from '../i18n';

export interface LangPair { en: string | null; ka: string | null }

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

/**
 * A server text pair from a row, whatever shape the API sends it in: `<base>_en` / `<base>_ka`
 * (the recommender's reason_en / reason_ka) or `<base>: { en, ka }`. Several bases are tried in
 * order (e.g. 'reason', 'why'), so a renamed or added field still reads.
 */
export function langPair(row: unknown, ...bases: string[]): LangPair {
  const r = (row && typeof row === 'object' ? row : {}) as Record<string, unknown>;
  let en: string | null = null;
  let ka: string | null = null;
  for (const b of bases) {
    const o = r[b] && typeof r[b] === 'object' ? (r[b] as Record<string, unknown>) : null;
    en ??= text(r[`${b}_en`]) ?? text(o?.en);
    ka ??= text(r[`${b}_ka`]) ?? text(o?.ka);
  }
  return { en, ka };
}

/** The reader's language when the pair has it, else the other one (and which one that is). */
export function pickLang(p: LangPair, lang: Lang): { text: string; lang: Lang; fallback: boolean } | null {
  const own = lang === 'ka' ? p.ka : p.en;
  if (own) return { text: own, lang, fallback: false };
  const other: Lang = lang === 'ka' ? 'en' : 'ka';
  const o = other === 'ka' ? p.ka : p.en;
  return o ? { text: o, lang: other, fallback: true } : null;
}

/**
 * A server sentence in the reader's language. When only the other language exists it is shown
 * with its own `lang` attribute (screen readers and fonts switch) and marked "(English only)" or
 * "(Georgian only)", so a reader knows it is not a missing translation of the page.
 * `fix` is applied to the text whichever language is shown.
 */
export default function LangText({ pair, fix, className, empty = null }: {
  pair: LangPair;
  fix?: (s: string) => string;
  className?: string;
  empty?: ReactNode;
}) {
  const t = useT();
  const { lang } = useLang();
  const p = pickLang(pair, lang);
  if (!p) return <>{empty}</>;
  const s = fix ? fix(p.text) : p.text;
  if (!p.fallback) return <span className={className} lang={p.lang}>{s}</span>;
  return (
    <span className={className}>
      <span lang={p.lang}>{s}</span>{' '}
      <span className="kit-langmark">({p.lang === 'en' ? t('English only') : t('Georgian only')})</span>
    </span>
  );
}

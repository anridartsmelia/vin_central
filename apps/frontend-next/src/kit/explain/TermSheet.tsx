import { useTx } from '../i18n';
import { useExplain, useTerm } from './context';
import { EnglishOnly } from './NumberSheet';
import { pick } from './registry';
import { SheetSection } from './Sheet';
import type { Bi } from './types';

/**
 * A word's sheet (spec 4.18): the short line, the long note, "Statisticians call it: ...",
 * and where it is shown (from the cards that use the word, when the full cards are loaded).
 */
export default function TermSheet({ id }: { id: string }) {
  const x = useTx();
  const term = useTerm(id);
  const { registry, open } = useExplain();
  const P = (b: Bi) => {
    const p = pick(b, x.lang);
    return <span lang={p.lang}>{p.text}{p.fallback && <EnglishOnly />}</span>;
  };
  if (!term) {
    if (!registry.terms && !registry.error) return <p role="status">{x.t('Loading')}…</p>;
    return <p>{x.tp('There is no glossary entry for {id} yet.', { id })}</p>;
  }
  const usedBy = (registry.models?.cards ?? []).filter((c) => c.glossary.includes(id));
  return (
    <div className="dl-termsheet">
      <p className="dl-termsheet-short">{P(term.short)}</p>
      <p>{P(term.long)}</p>
      {term.aka.length > 0 && (
        <p className="dl-termsheet-aka">{x.t('Statisticians call it')}: <span lang="en">{term.aka.join(', ')}</span></p>
      )}
      {usedBy.length > 0 && (
        <SheetSection title={x.t('Methods that use this word')}>
          <p>{usedBy.slice(0, 12).map((c) => (
            <button key={c.id} type="button" className="dl-chip" onClick={(e) => open(`model:${c.id}`, e.currentTarget)}>
              {pick(c.name, x.lang).text}
            </button>
          ))}</p>
        </SheetSection>
      )}
    </div>
  );
}

import type { ReactNode } from 'react';
import { useLang, useT } from '../i18n';
import { useExplain, useTerm } from './context';
import { pick } from './registry';
import { useTip } from './Tip';

/**
 * A word with a dotted underline: the first use of a term per card (spec 5.2).
 * Label defaults to the registry `term` in the current language. Hover / focus / tap shows
 * glossary.short with "More", which opens the term sheet.
 */
export default function GlossaryTerm({ id, children }: { id: string; children?: ReactNode }) {
  const t = useT();
  const { lang } = useLang();
  const term = useTerm(id);
  const { open } = useExplain();
  const short = term ? pick(term.short, lang).text : '';
  const tip = useTip({ desc: short || undefined });
  const label = children ?? (term ? pick(term.term, lang).text : id.replace(/_/g, ' '));

  return (
    <>
      <button type="button" className="dl-term" {...tip.triggerProps}
              onClick={(e) => {
                if (tip.lastPointer() === 'touch') tip.toggle();
                else { tip.hide(); open(`term:${id}`, e.currentTarget); }
              }}>
        {label}
      </button>
      {tip.render(
        <>
          <p>{short || t('No explanation is available for this yet.')}</p>
          <button type="button" className="dl-tip-more"
                  onClick={(e) => { tip.hide(); open(`term:${id}`, tip.trigger() ?? e.currentTarget); }}>
            {t('More')} ›
          </button>
        </>,
        { interactive: true },
      )}
    </>
  );
}

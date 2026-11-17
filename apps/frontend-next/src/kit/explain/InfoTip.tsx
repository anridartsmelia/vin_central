import { useLang, useT } from '../i18n';
import { Info } from '../ui/icons';
import { useCard, useExplain, useTerm } from './context';
import { pick } from './registry';
import { useTip } from './Tip';
import type { SheetRef } from './types';

/**
 * The (i) next to a label, column header, legend item or status badge (spec 5.2).
 * Text comes from, in order: `text` (already translated by the caller), the glossary term's
 * short text, the card's one-liner. `more` (or the term / card) adds a "More" link that
 * opens the sheet. Taps toggle it; hover and focus open it.
 */
export default function InfoTip({ label, text, termId, cardId, more }: {
  /** What the (i) is about, for screen readers: "About repair estimate". */
  label: string;
  text?: string;
  termId?: string;
  cardId?: string;
  more?: SheetRef;
}) {
  const t = useT();
  const { lang } = useLang();
  const term = useTerm(termId ?? '');
  const card = useCard(!text && !termId ? cardId ?? null : null, { live: false });
  const { open } = useExplain();
  const body = text
    ?? (term ? pick(term.short, lang).text : undefined)
    ?? (card.data ? pick(card.data.one_liner, lang).text : undefined)
    ?? '';
  const target: SheetRef | undefined = more
    ?? (termId ? `term:${termId}` : cardId ? `model:${cardId}` : undefined);
  const tip = useTip({ desc: body || undefined });

  return (
    <>
      <button type="button" className="dl-infotip" aria-label={label} {...tip.triggerProps}
              aria-expanded={tip.open} onClick={() => tip.toggle()}>
        <Info size={16} />
      </button>
      {tip.render(
        <>
          <p>{body || t('No explanation is available for this yet.')}</p>
          {target && (
            <button type="button" className="dl-tip-more"
                    onClick={(e) => { tip.hide(); open(target, tip.trigger() ?? e.currentTarget); }}>
              {t('More')} ›
            </button>
          )}
        </>,
        { interactive: !!target },
      )}
    </>
  );
}

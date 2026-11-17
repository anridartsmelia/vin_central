import { useLang, useT } from '../i18n';
import { LEVEL_DOTS, fromAccuracy } from './confidence';
import { useLevelWords } from './ConfidenceBadge';
import { useCard, useCardIndex, useExplain, useModelStatus, useVocabulary } from './context';
import { pick } from './registry';
import { useTip } from './Tip';

/**
 * A method's name anywhere on screen (spec 5.2): name + family pill (+ confidence glyphs).
 * Opens the model sheet. Its tip is the card's one-liner and, with accuracy, its accuracy
 * sentence. Never a raw approach id: an unknown id renders as itself, marked.
 */
export default function MethodChip({ id, showAccuracy = false }: { id: string; showAccuracy?: boolean }) {
  const t = useT();
  const { lang } = useLang();
  const index = useCardIndex();
  const vocab = useVocabulary();
  const status = useModelStatus(id);
  const { open } = useExplain();
  const w = useLevelWords();
  const entry = index?.find((c) => c.id === id) ?? null;
  const live = useCard(showAccuracy ? id : null, { live: true });
  const name = entry ? pick(entry.name, lang).text : id;
  const fam = entry && vocab ? pick(vocab.families[entry.family], lang).text : null;
  const one = entry ? pick(entry.one_liner, lang).text : '';
  const acc = live.data?.accuracy ?? null;
  const conf = showAccuracy && live.data ? fromAccuracy(acc, status?.has_results ?? null) : null;
  const accSentence = acc?.sentence ? pick(acc.sentence, lang).text : '';
  const tip = useTip({ desc: [one, accSentence].filter(Boolean).join(' ') || undefined });

  return (
    <>
      <button type="button" className="dl-chip dl-method" {...tip.triggerProps}
              onClick={(e) => { tip.hide(); open(`model:${id}`, e.currentTarget); }}>
        <span className="dl-method-name">{name}</span>
        {fam && <span className="dl-pill">{fam}</span>}
        {conf && (
          <span className={`dl-conf dl-conf--${conf.level}`}>
            <span className="dl-conf-dots" aria-hidden="true">{LEVEL_DOTS[conf.level]}</span>
            <span className="dl-conf-word">{w.word(conf.level)}</span>
          </span>
        )}
        {!entry && index && <span className="dl-pill dl-pill--muted">{t('not in the methods list')}</span>}
      </button>
      {tip.render(
        <>
          {one && <p>{one}</p>}
          {accSentence && <p>{accSentence}</p>}
          {!one && <p>{t('No explanation is available for this yet.')}</p>}
        </>,
      )}
    </>
  );
}

import { useState } from 'react';
import { useLang, useT, useTp } from '../../kit/i18n';
import { pick, useExplain, useVocabulary } from '../../kit/explain';
import { useRoute } from '../../kit/route';
import { AnswerRow, Field, LoadingState } from '../../kit/ui';
import { LearnShell, firstSentence, useHref, useIndex, useScreenName } from './common';
import { useAiResult } from './aiResult';
import { TermLine, searchTerms, useTerms } from './Glossary';

/**
 * #/learn (spec 4.15): "How does this work?". What each screen answers (one line each, from
 * the registry's screen guides), the presenter walk, the methods by question (counts from
 * cards_index, never hard-coded), the AI answer in one sentence, how we test, the track
 * record, the glossary with a search box, and the data sources.
 */

/** The other three destinations, in nav order, with their registry screen ids. */
const DESTINATIONS = [
  { id: 'dl.car', path: '/car' },
  { id: 'dl.market', path: '/market' },
  { id: 'dl.signals', path: '/signals' },
];

export default function LearnHub() {
  const t = useT();
  const { lang } = useLang();
  const route = useRoute();
  const href = useHref();
  const vocab = useVocabulary();
  const index = useIndex();
  const { registry } = useExplain();
  const ai = useAiResult();
  const screen = useScreenName();
  const go = (path: string) => () => route.go(path);
  const groupName = (g: string) => (vocab?.groups?.[g] ? pick(vocab.groups[g], lang).text : g);
  const groups = index
    ? [...Object.keys(vocab?.groups ?? {}), ...index.map((c) => c.group)]
        .filter((g, i, all) => all.indexOf(g) === i && index.some((c) => c.group === g))
    : [];

  return (
    <LearnShell page="home" title={t('How does this work?')}
                lede={t('How the numbers in this app are made, in plain words. Every page here can be printed or shared as a link.')}>
      <section aria-labelledby="learn-start">
        <h2 id="learn-start">{t('Start here: what each screen answers')}</h2>
        {!vocab && !registry.error && <LoadingState what={t('the list of methods')} lines={4} />}
        {DESTINATIONS.map((d) => {
          const name = vocab?.screens?.[d.id]?.name;
          const guide = vocab?.screen_guide?.[d.id];
          if (!name) return null;
          return (
            <AnswerRow key={d.id} label={pick(name, lang).text} value=""
                       sub={guide ? firstSentence(pick(guide, lang).text) : undefined} open={go(d.path)} />
          );
        })}
        <AnswerRow label={screen('dl.learn.walk')} value="" sub={t('Six steps in large type, for showing the app to others.')}
                   open={go('/learn/walk')} />
      </section>

      <section aria-labelledby="learn-methods">
        <h2 id="learn-methods">{t('Methods, by the question they answer')}</h2>
        {!index && !registry.error && <LoadingState what={t('the list of methods')} lines={2} />}
        {registry.error && !index && <p>{t('The list of methods could not be loaded.')}</p>}
        {index && (
          <nav className="dl-learn-groups" aria-label={t('Questions')}>
            {groups.map((g) => (
              <a key={g} className="dl-chip" href={href(['learn', 'methods', g])}>
                {groupName(g)} <span className="dl-learn-count">{index.filter((c) => c.group === g).length}</span>
              </a>
            ))}
            <a className="dl-chip" href={href('/learn/methods')}>
              {t('All methods')} <span className="dl-learn-count">{index.length}</span>
            </a>
          </nav>
        )}
      </section>

      <section aria-labelledby="learn-more">
        <h2 id="learn-more" className="dl-sr">{t('More about how we work')}</h2>
        {/* Hidden when this data carries no AI comparison (meta.ai_grains empty). */}
        {ai.state !== 'none' && (
          <AnswerRow label={screen('dl.learn.ai')} value=""
                     sub={ai.result ? ai.result.sentence
                       : ai.state === 'error' ? t('The AI result could not be loaded just now.')
                       : t('Loading the AI result…')}
                     open={go('/learn/ai')} />
        )}
        <AnswerRow label={screen('dl.learn.calc')} value=""
                   sub={t('Every model and calculation behind the car page, with the formulas and a worked example.')}
                   open={go('/learn/calc')} />
        <AnswerRow label={screen('dl.learn.test')} value=""
                   sub={t('We hide what happened, let a method forecast, then compare.')} open={go('/learn/test')} />
        <AnswerRow label={screen('dl.learn.record')} value=""
                   sub={t('How the sales forecasts did on past months.')} open={go('/learn/record')} />
        <AnswerRow label={screen('dl.learn.data')} value=""
                   sub={t('Each source, what it holds and how recent it is.')} open={go('/learn/data')} />
      </section>

      <WordSearch />
    </LearnShell>
  );
}

/** The glossary search on the hub: the top matches inline, the rest one tap away. */
function WordSearch() {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  const href = useHref();
  const { terms } = useTerms();
  const [q, setQ] = useState('');
  const hits = terms && q.trim() ? searchTerms(terms, q, lang) : [];
  return (
    <section aria-labelledby="learn-words">
      <h2 id="learn-words">{useScreenName()('dl.learn.words')}</h2>
      <Field label={t('Look up a word')} hint={t('In English or Georgian, or by the technical name, for example CRPS or MAPE.')}>
        <input type="search" value={q} autoComplete="off" spellCheck={false} onChange={(e) => setQ(e.target.value)} />
      </Field>
      {q.trim() && terms && (
        <>
          {hits.length
            ? <ul className="dl-learn-terms">{hits.slice(0, 5).map((h) => <TermLine key={h.term.id} hit={h} />)}</ul>
            : <p role="status">{t('No word matches. Try fewer letters, or the English name.')}</p>}
          {hits.length > 5 && (
            <a className="dl-link" href={href('/learn/words', { q })}>{tp('See all {n} matches', { n: hits.length })}</a>
          )}
        </>
      )}
      <p><a className="dl-link" href={href('/learn/words')}>{t('Every word, in one list')}</a></p>
    </section>
  );
}

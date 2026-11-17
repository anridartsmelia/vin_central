import { useMemo } from 'react';
import { useLang, useT, useTp } from '../../kit/i18n';
import {
  ConfidenceBadge, GlossaryTerm, LEVEL_ORDER, MethodChip, Num, RULE_TEXT, pick, useCard,
  useExplain, useRegisterNumbers,
} from '../../kit/explain';
import type { Level } from '../../kit/explain';
import { useApi } from '../../kit/useApi';
import { LoadingState } from '../../kit/ui';
import { api } from '../../api/client';
import type { VinPriceMeta } from '../../api/client';
import { LearnShell, useHref, useMethodName, useScreenName } from './common';
import { CAUGHT_80, TESTED, TEST_SPECS, TYPICAL_MISS } from './numbers';
import type { TestFacts } from './numbers';

/**
 * #/learn/test (spec 4.20): how a method is tested before it is trusted, in five steps,
 * the four confidence words with their printed rules, and what is NOT tested.
 *
 * The worked example reads the live test line of the resale method that currently comes
 * first (/api/vinprice/meta targets.resale.leader -> registry card resale.<leader>), so its
 * numbers are the ones the Car page's resale sheet shows. Without the live API (baked copy)
 * the example is the words alone, and says so.
 */
export default function HowWeTest() {
  const screen = useScreenName();
  const t = useT();
  const href = useHref();
  return (
    <LearnShell page="test" title={screen('dl.learn.test')} back={{ path: '/learn', label: t('Learn') }}
                lede={t('Before a number is shown, the method behind it is tested on the past: we hide what happened, let it forecast, then compare.')}>
      <ol className="dl-learn-steps">
        <li>
          <h2>{t('We pretend it is the past')}</h2>
          <p>
            {t('We pick a past month, or a car that already sold, and hide what happened next. The method forecasts with only what was known then, and we compare its answer with what really happened.')}{' '}
            {t('The word for it')}: <GlossaryTerm id="backtest" />.
          </p>
        </li>
        <li>
          <h2>{t('"8 in 10"')}</h2>
          <p>
            {t('Every forecast comes with a range that should catch 8 of every 10 real results. We count how many it really caught, and print that count next to it.')}{' '}
            {t('The word for it')}: <GlossaryTerm id="coverage" />.{' '}
            {t('Too few means the range is too narrow; far more means it is wider than it needs to be.')}
          </p>
        </li>
        <li>
          <h2>{t('"Could not be told apart"')}</h2>
          <p>
            {t('Two methods are compared over many separate blocks of time. When the range that should catch 95 in 100 of their differences includes no difference at all, the gap could be luck, and we say so.')}{' '}
            {t('The word for it')}: <GlossaryTerm id="told_apart" />.{' '}
            {t('A first place that could not be told apart is not a win.')}
          </p>
        </li>
        <li>
          <h2>{t('A worked example: the resale price')}</h2>
          <WorkedExample />
        </li>
        <li>
          <h2>{t('What is not tested')}</h2>
          <ul>
            <li>
              {t('The live forecast for the coming months: those months have not happened, so no test has seen them.')}{' '}
              {t('The word for it')}: <GlossaryTerm id="unseen_months" />.{' '}
              <a className="dl-link" href={href('/learn/record')}>{t('See how the same methods did on past months')}</a>
            </li>
            <li>
              {t('The auction price: its test is not valid yet, so it is never called the best.')}{' '}
              {t('The word for it')}: <GlossaryTerm id="not_tested_yet" />.
            </li>
            <li>
              {t('The profit on a deal: the simulated profit has never been checked against deals that really happened.')}
            </li>
          </ul>
        </li>
      </ol>

      <section aria-labelledby="words-for-sure">
        <h2 id="words-for-sure">{t('The four words for how sure we are')}</h2>
        <p>{t('Every figure carries one of these words. Each word has a rule, printed with it, so you can check the word against the numbers.')}</p>
        <Levels />
      </section>
    </LearnShell>
  );
}

function Levels() {
  // Strongest first.
  const order = [...LEVEL_ORDER].reverse() as Level[];
  return (
    <ul className="dl-learn-levels">
      {order.map((l) => (
        <li key={l}><ConfidenceBadge level={l} reasons={[]} rule={RULE_TEXT[l]} size="md" /></li>
      ))}
    </ul>
  );
}

function WorkedExample() {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  const nameOf = useMethodName();
  const { source } = useExplain();
  const meta = useApi<VinPriceMeta>(() => api.vinpriceMeta(), []);
  const leader = meta.data?.targets?.resale?.leader ?? null;
  const cardId = leader ? `resale.${leader}` : null;
  const card = useCard(cardId, { live: true });
  const facts = useMemo<TestFacts | null>(
    () => (card.data && cardId ? { card: card.data, name: nameOf(cardId) } : null), [card.data, cardId, nameOf]);
  useRegisterNumbers(TEST_SPECS, facts);
  const a = facts?.card.accuracy ?? null;

  const words = (
    <p>
      {t('The resale line on the Car page reads, for example: tested on so many sales, a typical miss of so much, and so many caught by its 8-in-10 range. Word by word:')}
    </p>
  );
  const waiting = meta.loading || card.loading || (!!cardId && !card.data && !card.error);
  if (waiting) return <>{words}<LoadingState what={t('the test results')} lines={3} /></>;
  if (!facts || !a) {
    return (
      <>
        {words}
        <p className="dl-learn-note">
          {source.baked() ? t('Test results are not in this saved copy.') : t('The test results could not be loaded.')}
        </p>
        <ExampleWords />
      </>
    );
  }
  return (
    <>
      <p>
        {t('The resale method that comes first now')}: <MethodChip id={facts.card.id} />{' '}
        {a.sentence ? <span lang={pick(a.sentence, lang).lang}>{pick(a.sentence, lang).text}</span> : null}
      </p>
      <dl className="dl-learn-example">
        <div>
          <dt><GlossaryTerm id="backtest">{t('Tested on')}</GlossaryTerm></dt>
          <dd><Num value={a.tested ?? null} fmt="count" explain={TESTED} data={facts} missing="not available" />{' '}
            {t('sales that already happened. It priced each car without seeing its real price.')}</dd>
        </div>
        <div>
          <dt><GlossaryTerm id="mape" /></dt>
          <dd><Num value={a.typical_miss ?? null} fmt="pct" explain={TYPICAL_MISS} data={facts} missing="not available" />{' '}
            {t('Half of its prices were closer to the real price than this, half further away.')}</dd>
        </div>
        <div>
          <dt><GlossaryTerm id="coverage" /></dt>
          <dd><Num value={a.coverage_80 ?? null} fmt="pct" explain={CAUGHT_80} data={facts} missing="not available" />{' '}
            {t('Its 8-in-10 range should catch 80 of every 100 real prices; this is how many it did.')}</dd>
        </div>
      </dl>
      <p className="dl-learn-note">{tp('Tap any number to see how it was measured. Method: {name}.', { name: facts.name })}</p>
    </>
  );
}

/** The example without numbers, for a copy that has no live test results. */
function ExampleWords() {
  const t = useT();
  return (
    <dl className="dl-learn-example">
      <div><dt><GlossaryTerm id="backtest">{t('Tested on')}</GlossaryTerm></dt>
        <dd>{t('How many sales that already happened the method was tested on.')}</dd></div>
      <div><dt><GlossaryTerm id="mape" /></dt>
        <dd>{t('Half of its prices were closer to the real price than this, half further away.')}</dd></div>
      <div><dt><GlossaryTerm id="coverage" /></dt>
        <dd>{t('Its 8-in-10 range should catch 80 of every 100 real prices; this is how many it did.')}</dd></div>
    </dl>
  );
}

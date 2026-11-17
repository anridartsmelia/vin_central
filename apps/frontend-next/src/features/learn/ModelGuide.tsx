import { api, type ModelInfo } from '../../api/client';
import { useAsync } from '../../hooks/useAsync';
import Card, { Failed, Loading } from '../../ui/Card';
import { METHOD_HINT, methodName } from '../../lib/words';
import { useT, useTp } from '../../lib/i18n';

/**
 * What every method is, in order of how much it assumes.
 *
 * This page exists because the AI models are the part people ask about and the
 * part hardest to be honest about. They are implemented and not one of them has
 * run here — the libraries were never installed, deliberately, because training
 * them on a laptop is what the server is for. A page that lists them next to
 * the working models without saying so invites a reader to believe there are AI
 * results. Each row therefore carries its real status, read from the server
 * rather than written into this file, so it cannot drift from the truth.
 */

interface Family {
  key: string;
  title: string;
  lede: string;
  learns: string;
  good: string;
  bad: string;
  cost: string;
}

const FAMILIES: Family[] = [
  {
    key: 'baseline',
    title: 'Simple rules',
    lede: 'No model at all — a rule you could apply with a pencil. "Next month '
        + 'looks like this month." "This March looks like last March."',
    learns: 'Nothing. It just repeats something that already happened.',
    good: 'They are the bar. A method that cannot beat "repeat last month" is not '
        + 'earning its electricity, and it is surprisingly common for complicated '
        + 'methods to lose to this.',
    bad: 'Blind to everything — a rule change, a new tax, a supply glut. It repeats '
       + 'the past until the past stops repeating.',
    cost: 'Instant.',
  },
  {
    key: 'statistical',
    title: 'Statistics',
    lede: 'A formula fitted to this market\'s own history: a long-run trend, a '
        + 'repeating pattern through the year, and an allowance for how many cars '
        + 'are actually on the lot to be sold.',
    learns: 'From roughly four years of Rustavi sales — a few numbers estimated from '
          + 'our own data, and nothing else.',
    good: 'Honest about how unsure it is, and every number it produces can be traced '
        + 'to a reason you can argue with. On this data it is currently the most '
        + 'accurate thing we have.',
    bad: 'It can only express the shapes the formula allows. It cannot notice '
       + 'something genuinely new in the way a person reading the news would.',
    cost: 'Seconds on any computer.',
  },
  {
    key: 'ml',
    title: 'Machine learning',
    lede: 'Hundreds of small decision trees, each correcting the last one\'s '
        + 'mistakes. It is given the recent history, the time of year and how full '
        + 'the lot is, and finds patterns across every car type at once.',
    learns: 'From our data, all models pooled together, so a rare car borrows what '
          + 'was learned from common ones.',
    good: 'Finds combinations a formula would miss — for instance that a full lot in '
        + 'winter behaves differently from a full lot in summer.',
    bad: 'Needs a reasonable amount of data per car, and it will happily learn a '
       + 'pattern that was a coincidence. It also cannot say why in a sentence.',
    cost: 'A few minutes.',
  },
  {
    key: 'neural',
    title: 'Neural networks',
    lede: 'Networks built for forecasting — N-HiTS, N-BEATS, PatchTST, TFT, LSTM. '
        + 'One network is trained across every car type at once and then asked '
        + 'about each in turn.',
    learns: 'From our data. These are the only AI models here that learn anything '
          + 'about Rustavi specifically rather than arriving already trained.',
    good: 'They can represent shapes no formula can, and they get better with more '
        + 'history. Of the AI options, these are the ones most likely to be worth it '
        + 'here, and they are also the cheapest to try.',
    bad: 'Our panel is about 700 car types with roughly 50 months each. That is '
       + 'small for a neural network; there is a real chance they simply memorise '
       + 'the past four years, including the 2022 disruption, and forecast worse '
       + 'than the formula.',
    cost: 'Minutes on a normal computer, seconds on a graphics card.',
  },
  {
    key: 'foundation',
    title: 'Pretrained AI',
    lede: 'Large models — Chronos and TimesFM — trained by Amazon and Google on '
        + 'enormous collections of unrelated time series: electricity demand, web '
        + 'traffic, weather, retail. They have never seen a car market.',
    learns: 'Nothing from us. You hand over the recent history and they continue it, '
          + 'the way a language model continues a sentence. No training step at all.',
    good: 'Nothing to fit, so nothing to overfit. Where a car type has too little '
        + 'history to estimate anything, a model that already knows what "a series '
        + 'that dips every winter" looks like can still say something sensible.',
    bad: 'They see two columns of numbers and nothing else — not the make, not the '
       + 'mileage, not the customs rules. And they are built for long, frequent '
       + 'series; ours are short and monthly, which is their weakest case. Recorded '
       + 'before running them: we expect these to lose to the statistics here, and '
       + 'being wrong about that would be worth knowing.',
    cost: 'Downloads a few hundred megabytes, then minutes on a graphics card or '
        + 'about an hour on a processor.',
  },
  {
    key: 'llm',
    title: 'Language models',
    lede: 'An outside AI service, or a language model running on our own server, shown the recent '
        + 'numbers in words and asked for a forecast — and, more usefully, asked '
        + 'which registered event explains a change in the market.',
    learns: 'Nothing from us. It reasons over what it is shown in the moment.',
    good: 'The one job here it is clearly better at than statistics: reading a tariff '
        + 'change or an import ban out of the event register and saying whether it '
        + 'explains what the numbers did. Statistics can detect that something broke; '
        + 'it cannot read the news.',
    bad: 'As a forecaster of numbers it is the weakest option and the most expensive '
       + 'per answer. It can also produce a confident, fluent, wrong explanation, '
       + 'which is worse than no explanation.',
    cost: 'Cents per answer through an API, or a 24 GB graphics card to run in-house.',
  },
];

function Status({ m }: { m: ModelInfo }) {
  const t = useT();
  const tp = useTp();
  if (m.degraded) {
    return <span className="badge badge-warn" title={m.degraded}>{t('fell back — not itself')}</span>;
  }
  if (m.has_results) return <span className="badge badge-ok">{t('has results')}</span>;
  if (!m.registered && m.installed === false) {
    return (
      <span className="badge badge-off" title={tp('needs {dep}', { dep: m.requires })}>
        {t('not installed')}
      </span>
    );
  }
  if (!m.registered) return <span className="badge badge-off">{t('not switched on')}</span>;
  return <span className="badge badge-off">{t('no results yet')}</span>;
}

export default function ModelGuide() {
  const t = useT();
  const tp = useTp();
  const cat = useAsync(() => api.models(), []);
  if (cat.error) return <Failed error={cat.error} />;
  if (!cat.data) return <Loading what="the model list" />;

  const byFamily = (k: string) => cat.data!.models.filter((m) => m.family === k);
  const anyResults = cat.data.models.some((m) => m.has_results);
  const aiRun = cat.data.models
    .filter((m) => ['neural', 'foundation', 'llm'].includes(m.family))
    .some((m) => m.has_results);

  return (
    <>
      <p className="intro">
        {t('Every forecast on this site comes from one of the methods below. They are '
           + 'listed in order of how much they assume: the first assumes almost nothing, '
           + 'the last assumes a great deal. More complicated is not better — on this '
           + 'data the simplest statistics are currently winning, and the page exists '
           + 'partly to show you that rather than claim otherwise.')}
      </p>

      {!aiRun && anyResults && (
        <div className="howto" style={{ borderLeftColor: 'var(--s4)' }}>
          {t('None of the AI models has run here yet. They are built and ready, but '
             + 'their libraries are not installed on this machine — training them needs '
             + 'the server, not a laptop. Everything you see scored on the other tabs '
             + 'comes from the simple rules, the statistics and the machine-learning '
             + 'model. The AI rows below are marked accordingly, and that marking is '
             + 'read from the server, so it cannot go stale.')}
        </div>
      )}

      {FAMILIES.map((f) => {
        const models = byFamily(f.key);
        return (
          <Card key={f.key} title={t(f.title)} style={{ marginTop: 16 }}>
            <p className="guide-lede">{t(f.lede)}</p>

            <div className="guide-grid">
              <div><span className="guide-k">{t('What it learns from')}</span>{t(f.learns)}</div>
              <div><span className="guide-k">{t('Where it is strong')}</span>{t(f.good)}</div>
              <div><span className="guide-k">{t('Where it is weak')}</span>{t(f.bad)}</div>
              <div><span className="guide-k">{t('What it costs to run')}</span>{t(f.cost)}</div>
            </div>

            <div className="guide-models">
              {models.map((m) => (
                <div className="guide-model" key={m.name}>
                  <div>
                    <span className="guide-name">{t(methodName(m.name))}</span>
                    {METHOD_HINT[m.name] && (
                      <span className="guide-hint"> — {t(METHOD_HINT[m.name])}</span>
                    )}
                    {m.requires && (
                      <span className="guide-dep"> {tp('needs {dep}', { dep: m.requires })}</span>
                    )}
                  </div>
                  <Status m={m} />
                </div>
              ))}
            </div>
          </Card>
        );
      })}
    </>
  );
}

import { useMemo } from 'react';
import { useT, useTp } from '../../kit/i18n';
import {
  GlossaryTerm, InfoTip, MethodChip, Num, useRegisterNumbers,
} from '../../kit/explain';
import type { NumberSpec } from '../../kit/explain';
import { count } from '../../kit/fmt';
import { FailState, Fold, ReadAsTable, LoadingState, VerdictCard } from '../../kit/ui';
import type { TableCol } from '../../kit/ui';
import type { Row } from '../../api/client';
import { LearnShell, useScreenName } from './common';
import { useAiResult } from './aiResult';
import type { AiResult } from './aiResult';
import { scoreConfidence, scoreSpec } from './numbers';
import type { AiBoard, ScoreMetric } from './numbers';

/**
 * #/learn/ai: "Did the AI beat simpler methods?" (spec 4.19).
 *
 * The answer sentence comes first, then the three best-of lines, then the window caveat,
 * then the full table behind a fold. Every score is a <Num> with its own sheet.
 *
 * The scores come from a separate rescoring: an AI method here needs 28 months of a car
 * model's history, so every method was retested together on the shorter, later window
 * where the AI methods can run. That is why the numbers differ from the Track record, and
 * the page says so above the table rather than in a footnote.
 *
 * Replaces features/ai/AiTab.tsx. Family labels come from the registry (vocabulary.families),
 * not from AiTab's FAM_LABEL map (spec 11.3 WP9.4).
 */
export default function AiPage() {
  const t = useT();
  const ai = useAiResult();
  const title = useScreenName()('dl.learn.ai');

  if (ai.state === 'none') {
    return (
      <LearnShell page="ai" title={title} back={{ path: '/learn', label: t('Learn') }}>
        <p>{t('The AI methods have no test results in this copy of the data, so there is nothing to compare yet. This page says so rather than showing an empty table.')}</p>
      </LearnShell>
    );
  }
  if (ai.state === 'error') {
    return (
      <LearnShell page="ai" title={title} back={{ path: '/learn', label: t('Learn') }}>
        <FailState what={t('the AI test results')} onRetry={ai.retry} error={ai.error} />
      </LearnShell>
    );
  }
  if (ai.state === 'loading' || !ai.result) {
    return (
      <LearnShell page="ai" title={title} back={{ path: '/learn', label: t('Learn') }}>
        <LoadingState what={t('the AI test results')} lines={4} />
      </LearnShell>
    );
  }
  return <AiAnswer title={title} r={ai.result} />;
}

const METRICS: ScoreMetric[] = ['crps', 'mase', 'wape', 'dir_hit'];

function AiAnswer({ title, r }: { title: string; r: AiResult }) {
  const t = useT();
  const tp = useTp();
  const b = r.board;
  const ev = b.ev;

  // Register every cell's spec, so ?sheet=number:ai.<metric>.<method> reopens on reload.
  const specs = useMemo(() => {
    const out: Record<string, NumberSpec<AiBoard>> = {};
    for (const row of b.rows) for (const m of METRICS) out[`${m}.${row.approach}`] = scoreSpec(m, row.approach);
    return out;
  }, [b.rows]);
  useRegisterNumbers(specs, b);

  const leaderConf = scoreConfidence(b, b.leader);
  const lvl = ev?.leader_vs_last_value;
  const reasons: string[] = [];
  if (ev?.n_keys != null) {
    reasons.push(tp('Every method was tested on the same {k} car models over the same {o} forecast months.',
                    { k: count(ev.n_keys), o: count(ev.origins) }));
  }
  if (lvl && lvl.rel_hi != null && lvl.rel_lo != null) {
    reasons.push(lvl.rel_hi < 0
      ? tp('The method that came first is clearly better than repeating last month: {a}% to {b}% less overall error.', {
          a: Math.round(-100 * lvl.rel_hi), b: Math.round(-100 * lvl.rel_lo) })
      : t('The method that came first could not be told apart from repeating last month.'));
  }
  const tone = r.kind === 'yes' ? 'good' : r.kind === 'no' ? 'neutral' : 'warn';

  return (
    <LearnShell page="ai" title={title} back={{ path: '/learn', label: t('Learn') }}>
      <VerdictCard kicker={t('The answer')} value={r.word} level={leaderConf.level} tone={tone}
                   reasons={[r.detail, ...reasons].slice(0, 2)} tourId="learn.ai.verdict" />
      {reasons.length > 1 && <p className="dl-learn-after">{reasons[1]}</p>}

      <section className="dl-learn-best" aria-label={t('The best of each kind')}>
        <Best label={t('Most accurate overall')} id={b.leader} b={b} />
        {r.bestNeural && r.bestNeural !== b.leader && <Best label={t('Best method trained here')} id={r.bestNeural} b={b} />}
        {/* Only methods actually scored, and not the one already shown first: an empty or repeated slot would read as a result. */}
        {r.bestPretrained && r.bestPretrained !== b.leader && <Best label={t('Best pretrained AI')} id={r.bestPretrained} b={b} />}
        {r.bestSimple && r.bestSimple !== b.leader && <Best label={t('Best simpler method')} id={r.bestSimple} b={b} />}
      </section>

      <p className="dl-learn-note">
        {t('Why these scores differ from the Track record: they use a 28-month window (18 months to learn, 4 to forecast, 6 held back).')}{' '}
        <InfoTip label={t('About the 28-month window')}
                 text={t('An AI method here needs 28 months of a car model’s history before it can be trained: 18 to learn from, 4 to forecast and 6 held back to check itself. Our records start in mid-2022, so every method was retested on this shorter, later set of months. Compare these scores with each other, not with the Track record. They are for one car model at a time: for the whole market or one body type there are too few separate histories to learn from.')} />
      </p>
      <p className="dl-learn-note">
        {t('The AI methods were trained and tested on our training computer. This page shows their stored test results; they are not run again for each question.')}
      </p>

      <Fold title={t('See the full table')} count={b.rows.length}>
        <ScoreTable b={b} />
      </Fold>
    </LearnShell>
  );
}

function Best({ label, id, b }: { label: string; id: string; b: AiBoard }) {
  const t = useT();
  const tp = useTp();
  const row = b.rows.find((x) => x.approach === id);
  const rank = b.rows.findIndex((x) => x.approach === id) + 1;
  const spec = scoreSpec('crps', id);
  return (
    <div className="dl-learn-best-item">
      <p className="dl-learn-best-k">{label}</p>
      <MethodChip id={id} />
      <p className="dl-learn-best-v">
        <span>{t('Overall error, cars a month per model')}: </span>
        <Num value={row?.crps ?? null} fmt="plain" explain={spec} data={b} size="row" missing="not available" />
      </p>
      {rank > 1 && <p className="dl-learn-best-rank">{tp('Ranked {r} of {n}', { r: rank, n: b.rows.length })}</p>}
    </div>
  );
}

function ScoreTable({ b }: { b: AiBoard }) {
  const t = useT();
  const cols: TableCol[] = [
    { key: 'method', label: t('method') },
    { key: 'kind', label: t('kind') },
    { key: 'crps', label: t('overall error, cars a month per model'), numeric: true },
    { key: 'mase', label: t('against repeating last month'), numeric: true },
    { key: 'wape', label: t('typical miss'), numeric: true },
    { key: 'dir_hit', label: t('direction right'), numeric: true },
  ];
  const cell = (row: Row, m: ScoreMetric) => {
    const v = row[m];
    return (
      <Num value={typeof v === 'number' ? v : null} fmt={m === 'wape' || m === 'dir_hit' ? 'pct' : 'plain'}
           explain={scoreSpec(m, row.approach)} data={b} size="cell" missing="not available" />
    );
  };
  const rows = b.rows.map((row) => ({
    method: <MethodChip id={row.approach} />,
    kind: b.families[row.approach] || '',
    crps: cell(row, 'crps'),
    mase: cell(row, 'mase'),
    wape: cell(row, 'wape'),
    dir_hit: cell(row, 'dir_hit'),
  }));
  return (
    <>
      <p className="dl-learn-note">
        {t('Best first. What the columns mean:')}{' '}
        <GlossaryTerm id="crps" />, <GlossaryTerm id="mase">{t('against repeating last month')}</GlossaryTerm>,{' '}
        <GlossaryTerm id="mape" />, <GlossaryTerm id="direction_hit" />.
      </p>
      <p className="dl-learn-note">
        {t('Against repeating last month divides each miss by how much sales usually move from one month to the next. Four months ahead every method is above 1, so compare the rows with each other.')}
      </p>
      <ReadAsTable cols={cols} rows={rows} caption={t('Every method, the same months')} />
    </>
  );
}

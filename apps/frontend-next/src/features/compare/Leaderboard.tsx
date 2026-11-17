import type { Row } from '../../api/client';
import { useTx } from '../../kit/i18n';
import InfoTip from '../../kit/explain/InfoTip';
import MethodChip from '../../kit/explain/MethodChip';
import Num from '../../kit/explain/Num';
import Fold from '../../kit/ui/Fold';
import { scoreHint, scoreLabel } from '../../lib/words';
import { RECORD_SCORE, SCORE_FMT, scoreText } from '../market/numbers';
import type { ScoreData } from '../market/numbers';

/** Columns in reading order, each with the glossary term behind its header. */
const COLS: { metric: ScoreData['metric']; field: keyof Row; term: string }[] = [
  { metric: 'crps', field: 'crps', term: 'crps' },
  { metric: 'mase', field: 'mase', term: 'mase' },
  { metric: 'wape', field: 'wape', term: 'mape' },
  { metric: 'cov80', field: 'cov80', term: 'coverage' },
  { metric: 'dir', field: 'dir_hit', term: 'direction_hit' },
];

/** A Brier score of 0.25 is what always saying "50 in 100" earns. */
const COIN_TOSS_BRIER = 0.25;

/**
 * "How the methods compare" (spec 4.13): every method on exactly the same months. Every
 * score shows its unit ("about 62 cars a month", "0.7x - better"), never a bare decimal;
 * each cell is a Num whose sheet says what the score means. The raw decimals are in the
 * "For technical readers" fold. Under 768px the table becomes stacked cards (shared CSS).
 */
export default function Leaderboard({ rows, highlight, since }: { rows: Row[]; highlight: string; since?: string }) {
  const x = useTx();
  const cell = (r: Row, c: (typeof COLS)[number]) => {
    const v = r[c.field] as number | null;
    const d: ScoreData = { approach: r.approach, metric: c.metric, value: v ?? null, scope: 'board', since,
                           wape: r.wape, cov80: r.cov80, mase: r.mase };
    return <Num value={v ?? null} fmt={SCORE_FMT[c.metric]} explain={RECORD_SCORE} data={d} size="cell"
                display={scoreText(d, x)} />;
  };
  return (
    <div className="mk-board">
      <p className="mk-note">
        {x.t('All of them were tested on exactly the same months, so the comparison is fair. Best at the top. Tap a heading to see what it measures, or a score to see how it was worked out.')}
      </p>
      <div className="dl-table-wrap">
        <table className="dl-table mk-table">
          <caption className="dl-sr">{x.t('How the methods compare')}</caption>
          <thead>
            <tr>
              <th scope="col">{x.t('Method')}</th>
              {COLS.map((c) => (
                <th key={c.metric} scope="col" className="num">
                  {scoreLabel(c.metric, x.t)}{' '}
                  <InfoTip label={scoreLabel(c.metric, x.t)} text={scoreHint(c.metric, x.t)} termId={c.term} />
                </th>
              ))}
              <th scope="col">
                {scoreLabel('brier', x.t)}{' '}
                <InfoTip label={scoreLabel('brier', x.t)} text={scoreHint('brier', x.t)} />
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.approach} className={r.approach === highlight ? 'mk-on' : ''}
                  aria-current={r.approach === highlight ? 'true' : undefined}>
                <th scope="row">
                  <MethodChip id={r.approach} />
                  {r.approach === highlight && <span className="mk-chosen">{x.t('chosen above')}</span>}
                </th>
                {COLS.map((c) => (
                  <td key={c.metric} data-label={scoreLabel(c.metric, x.t)} className="num">{cell(r, c)}</td>
                ))}
                <td data-label={scoreLabel('brier', x.t)}>
                  {r.brier == null ? x.t('not available')
                    : r.brier < COIN_TOSS_BRIER ? x.t('better than a coin toss') : x.t('no better than a coin toss')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Fold title={x.t('For technical readers')}>
        <table className="dl-table mk-table mk-table--raw">
          <thead>
            <tr>{['approach', 'crps', 'mase', 'wape', 'cov50', 'cov80', 'brier', 'dir_hit'].map((h) => (
              <th key={h} scope="col" lang="en">{h}</th>
            ))}</tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.approach}>
                <th scope="row" lang="en">{r.approach}</th>
                <td>{r.crps.toFixed(2)}</td><td>{r.mase.toFixed(3)}</td><td>{r.wape.toFixed(4)}</td>
                <td>{r.cov50.toFixed(3)}</td><td>{r.cov80.toFixed(3)}</td>
                <td>{r.brier?.toFixed(3) ?? '-'}</td><td>{r.dir_hit?.toFixed(3) ?? '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Fold>
    </div>
  );
}

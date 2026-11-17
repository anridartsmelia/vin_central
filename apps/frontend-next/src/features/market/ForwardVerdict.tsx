import { useTx } from '../../kit/i18n';
import { count, pctDelta } from '../../kit/fmt';
import Num from '../../kit/explain/Num';
import InfoTip from '../../kit/explain/InfoTip';
import MethodChip from '../../kit/explain/MethodChip';
import { useLevelWords } from '../../kit/explain/ConfidenceBadge';
import { CHANCE_LIKELY, CHANCE_UNLIKELY } from '../../kit/ui/ChanceMeter';
import VerdictCard from '../../kit/ui/VerdictCard';
import RangeBar from '../../kit/ui/RangeBar';
import { WarnBox } from '../../kit/ui/WarnBox';
import {
  DIRECTION_ARROW, DIRECTION_WORD, change, direction, directionShown, forwardConfidence,
  monthlyRange, perMonth, warningText,
} from './forward';
import type { ForwardView } from './forward';
import { CHANCE_RISING, FORWARD_CHANGE, FORWARD_TOTAL } from './numbers';

/**
 * The forward verdict (spec 4.11): direction word with an arrow, the confidence word,
 * at most two reasons (cars a month; against the last 4 months), then the one range bar,
 * the chance that sales climb, the fixed honesty line, and every decision-changing
 * warning, unfolded. Five numbers, all Nums.
 *
 * A probability is never printed beside a statement that it is unreliable (spec 8.5):
 * when the up-or-down call tested no better than a coin toss the chance is withheld and
 * the warning says why.
 */
export default function ForwardVerdict({ view, kicker, onChart, tourPrefix = 'market' }: {
  view: ForwardView;
  kicker: string;
  onChart?: () => void;
  tourPrefix?: string;
}) {
  const x = useTx();
  const w = useLevelWords();
  const f = view.f;
  const n = f.months.length;
  const dir = direction(view);
  const conf = forwardConfidence(view);
  const range = monthlyRange(f);
  const ch = change(f);
  const showChance = directionShown(view.test) !== false;
  const warnings = warningText(view, x.tp);
  const p = f.p_rising;
  const word = p >= CHANCE_LIKELY ? x.t('likely') : p <= CHANCE_UNLIKELY ? x.t('unlikely') : x.t('too close to call');
  const why = (conf.reasons.length
    ? x.tp('{level} because: {reasons}.', { level: w.word(conf.level), reasons: conf.reasons.map(w.reason).join('; ') }) + ' '
    : '') + x.tp('Rule: {rule}', { rule: w.rule(conf.rule) });

  const reasons = [
    <span key="lvl">
      {x.t('About')}{' '}
      <Num value={perMonth(f)} fmt="count" explain={FORWARD_TOTAL} data={view} size="row" />{' '}
      {x.t('cars a month')}
    </span>,
  ];
  if (ch != null) {
    reasons.push(
      <span key="chg">
        <Num value={ch} fmt="pct_delta" explain={FORWARD_CHANGE} data={view} size="row" display={pctDelta(ch)} />{' '}
        {x.tp('against the last {n} months', { n })}
      </span>,
    );
  }

  return (
    <VerdictCard
      tourId={`${tourPrefix}.verdict`}
      kicker={kicker}
      level={conf.level}
      value={<span className="mk-dir"><span aria-hidden="true">{DIRECTION_ARROW[dir]}</span> {x.t(DIRECTION_WORD[dir])}</span>}
      reasons={reasons}
      action={onChart ? { label: x.t('See the forecast chart'), onClick: onChart } : undefined}
      extra={
        <div className="mk-verdict-extra">
          <p className="mk-why-level">
            {x.t('Why this level?')} <InfoTip label={x.t('Why this level?')} text={why} termId="confidence" />
          </p>
          {range && (
            <RangeBar lo={range.lo} mid={perMonth(f)} hi={range.hi} fmt="count"
                      label={x.tp('8 in 10: {lo} - {hi} a month', { lo: count(range.lo), hi: count(range.hi) })} />
          )}
          {showChance && (
            <div className="dl-chance mk-chance" data-tour={`${tourPrefix}.chance`}>
              <p>
                <Num value={p} fmt="chance" explain={CHANCE_RISING} data={view} size="row" />{' '}
                {x.t('that sales climb:')} <b>{word}</b>
              </p>
              <div className="dl-chance-cells" aria-hidden="true">
                {Array.from({ length: 10 }, (_, i) => <span key={i} className={i < Math.round(p * 10) ? 'on' : ''} />)}
              </div>
            </div>
          )}
          <p className="mk-unseen">
            {x.t('This is about months no test has seen yet.')}{' '}
            <InfoTip label={x.t('This is about months no test has seen yet.')} termId="unseen_months" />
          </p>
          {warnings.length > 0 && (
            <WarnBox><ul>{warnings.map((s, i) => <li key={i}>{s}</li>)}</ul></WarnBox>
          )}
          <p className="mk-madeby">
            {x.t('Made by')}{' '}
            {(f.members?.length ? f.members : [f.approach]).map((id) => <MethodChip key={id} id={id} />)}
          </p>
        </div>
      }
    />
  );
}

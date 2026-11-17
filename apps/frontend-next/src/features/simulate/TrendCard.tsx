import type { Replay } from '../../api/client';
import { useTx } from '../../kit/i18n';
import Num from '../../kit/explain/Num';
import { CHANCE_LIKELY, CHANCE_UNLIKELY, chanceWord } from '../../kit/ui/ChanceMeter';
import { RECORD_TOTAL } from '../market/numbers';
import { count } from '../../kit/fmt';

const signedCount = (v: number) => (Math.round(v) > 0 ? '+' : '') + count(v);

/* i18n:keys */
const CALL = { rising: 'rising', falling: 'falling', flat: 'flat' } as const;
/* i18n:end */
const ARROW = { rising: '↑', falling: '↓', flat: '→' } as const;

/**
 * The trend call a past forecast made, as a chance rather than an arrow, and whether it
 * came true (spec 4.13: "matched - it rose").
 *
 * Four months is too few points to declare a direction from a point forecast, so the call
 * comes from the share of sampled paths that climb, and the 35-65 band in the middle
 * refuses to guess. Words, arrows and shapes carry the meaning; colour only repeats it.
 */
export default function TrendCard({ r }: { r: Replay }) {
  const x = useTx();
  const p = r.trend?.p_rising;
  if (p == null) return null;
  const call = p >= CHANCE_LIKELY ? 'rising' : p <= CHANCE_UNLIKELY ? 'falling' : 'flat';
  const truth = r.trend.actual_direction;
  const known = truth !== 0;
  const hit = (p > 0.5) === (truth > 0);

  return (
    <div className="mk-trend">
      <h3>{x.t('Which way sales are heading')}</h3>
      <p className="mk-note">
        {x.t('Out of every possible future the method played out, this is how many saw sales climb.')}
      </p>
      <p className="mk-trend-call"><span aria-hidden="true">{ARROW[call]}</span> {x.t(CALL[call])}</p>
      <div className="dl-chance">
        <p>{x.tp('{n} in 100 that {event}', { n: Math.round(p * 100), event: x.t('sales rise') })} <b>{x.t(chanceWord(p))}</b></p>
        <div className="dl-chance-cells" aria-hidden="true">
          {Array.from({ length: 10 }, (_, i) => <span key={i} className={i < Math.round(p * 10) ? 'on' : ''} />)}
        </div>
      </div>
      {known ? (
        <p className={'mk-hit ' + (hit ? 'mk-hit--ok' : 'mk-hit--no')}>
          {/* Four whole sentences rather than fragments glued together, so
              Georgian can order the words its own way. */}
          {hit
            ? (truth > 0 ? x.t('✓ matched — it actually rose') : x.t('✓ matched — it actually fell'))
            : (truth > 0 ? x.t('✗ missed — it actually rose') : x.t('✗ missed — it actually fell'))}
        </p>
      ) : (
        <p className="mk-hit">{x.t('actual was flat — not scored')}</p>
      )}
      <dl className="mk-scores">
        <div>
          <dt>{x.t('cars we expected to sell in 4 months')}</dt>
          <dd><Num value={r.trend.total_forecast} fmt="count" explain={RECORD_TOTAL} data={{ r, kind: 'total' }} /></dd>
        </div>
        <div>
          <dt>{x.t('cars that actually sold')}</dt>
          <dd><Num value={r.trend.total_actual} fmt="count" explain={RECORD_TOTAL} data={{ r, kind: 'actual' }} /></dd>
        </div>
        <div>
          <dt>{x.t('how far off we were')}</dt>
          <dd><Num value={r.trend.total_forecast - r.trend.total_actual} fmt="plain" explain={RECORD_TOTAL}
                   data={{ r, kind: 'miss' }} display={signedCount(r.trend.total_forecast - r.trend.total_actual)} /></dd>
        </div>
      </dl>
    </div>
  );
}

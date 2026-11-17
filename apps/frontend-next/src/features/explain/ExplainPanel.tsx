import type { Explanation } from '../../api/client';
import { month as monthOf } from '../../kit/fmt';
import { useTx } from '../../kit/i18n';
import type { T } from '../../kit/i18n';
import { useExplain } from '../../kit/explain/context';
import Num from '../../kit/explain/Num';
import Fold from '../../kit/ui/Fold';
import SignalBadge from '../../ui/SignalBadge';
import { methodName } from '../../lib/words';
import { RECORD_STEP, isEnglishOn } from '../market/numbers';
import NarrateBox from './NarrateBox';

/**
 * A driver's feature name in plain words (spec 11.3 WP5.3). The raw name and its value
 * are kept for the technical fold. Names come from the methods themselves:
 *   negbin_glm  "trend", "sin 1/yr", "cos 2/yr", ...  (yearly cycles, as sine/cosine pairs)
 *   hazard      "0-1 months on lot", "12+ months on lot" (where the sales come from)
 * Anything not recognised is shown as it came, marked English.
 */
export function driverLabel(feature: string, x: T): { text: string; raw: boolean } {
  if (feature === 'trend') return { text: x.t('the long-run trend'), raw: false };
  const cyc = /^(sin|cos) (\d+)\/yr$/.exec(feature);
  if (cyc) {
    const k = Number(cyc[2]);
    return {
      text: k === 1 ? x.t('the time of year (a once-a-year pattern)')
        : k === 2 ? x.t('the time of year (a twice-a-year pattern)')
        : x.tp('the time of year (a pattern {n} times a year)', { n: k }),
      raw: false,
    };
  }
  const band = /^(\d+)-(\d+) months on lot$/.exec(feature);
  if (band) return { text: x.tp('cars on the lot {a} to {b} months', { a: band[1], b: band[2] }), raw: false };
  const open = /^(\d+)\+ months on lot$/.exec(feature);
  if (open) return { text: x.tp('cars on the lot {a} months or more', { a: open[1] }), raw: false };
  return { text: feature, raw: true };
}

/**
 * Why the number is the number (spec 4.13: "What pushed the number", inside a fold).
 *
 * Every figure here was computed by the backend and passed through; nothing on this
 * screen is derived in the browser. The server writes the step sentences and the
 * confidence line: on a Georgian page they are marked "(English)" when they are, never
 * passed off as Georgian (spec 8.6). "Ask in plain words" renders only when the server
 * reports a narrator (spec 4.21).
 */
export default function ExplainPanel({ e, narrateQuery }:
  { e: Explanation; narrateQuery?: Record<string, string> }) {
  const x = useTx();
  const { narrator } = useExplain();
  const en = (s: string) => (isEnglishOn(x.lang, s) ? <span className="dl-english-only"> {x.t('(English)')}</span> : null);
  const drivers = e.drivers.slice(0, 5).map((d) => ({ d, ...driverLabel(d.feature, x) }));
  return (
    <div className="mk-explain">
      <p className="mk-note">
        {x.tp('Worked out with {method}, using everything known as of {date}. Every '
            + 'line below comes from the calculation itself — nothing here is written '
            + 'after the fact.',
            { method: x.t(methodName(e.approach)), date: monthOf(e.origin, x.lang) })}
      </p>
      {e.signal && e.signal !== 'strong' && <SignalBadge signal={e.signal} />}

      <ol className="mk-steps">
        {e.steps.map((s, i) => (
          <li key={i}>
            <span className="mk-step-head">
              <span>{monthOf(s.label, x.lang) || s.label}</span>
              <Num value={s.value} fmt="count" explain={RECORD_STEP} data={{ e, i }} size="row" />
            </span>
            <span className="mk-step-say"><span lang={isEnglishOn(x.lang, s.sentence) ? 'en' : undefined}>{s.sentence}</span>{en(s.sentence)}</span>
          </li>
        ))}
      </ol>

      {drivers.length > 0 && (
        <div className="mk-drivers">
          <h4>{x.t('what pushed the number up or down')}</h4>
          <ul>
            {drivers.map(({ d, text, raw }) => (
              <li key={d.feature}>
                <span lang={raw ? 'en' : undefined}>{text}</span>{' '}
                <b>{d.direction === 'raises' ? x.t('pushes it up') : x.t('pushes it down')}</b>
              </li>
            ))}
          </ul>
          <Fold title={x.t('For technical readers')}>
            <ul className="dl-mono">
              {e.drivers.map((d) => <li key={d.feature} lang="en">{d.feature}: {d.direction} {d.contribution}</li>)}
            </ul>
          </Fold>
        </div>
      )}

      {e.confidence && <p className="mk-conf"><span lang={isEnglishOn(x.lang, e.confidence) ? 'en' : undefined}>{e.confidence}</span>{en(e.confidence)}</p>}

      {e.caveats.length > 0 && (
        <ul className="mk-caveats">
          {e.caveats.map((c, i) => <li key={i}><span lang={isEnglishOn(x.lang, c) ? 'en' : undefined}>{c}</span>{en(c)}</li>)}
        </ul>
      )}

      {narrator && narrateQuery && <NarrateBox q={narrateQuery} />}
    </div>
  );
}

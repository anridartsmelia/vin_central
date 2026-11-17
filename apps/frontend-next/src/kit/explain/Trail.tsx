import { MINUS, formatValue } from '../fmt';
import { useTx } from '../i18n';
import { Warn } from '../ui/icons';
import GlossaryTerm from './GlossaryTerm';
import Num from './Num';
import type { TrailStep } from './types';

/**
 * "How it is built" (spec 4.5, 5.3): one line per step, each value a Num whose own sheet can
 * be pushed (stack max 3). '-' lines print a true minus; the '=' line is the total.
 * A null value prints its `missing` text with a (!) mark, never "$0".
 */
export default function Trail({ steps }: { steps: TrailStep[] }) {
  const x = useTx();
  return (
    <ol className="dl-trail">
      {steps.map((s, i) => {
        const missing = s.missing ? x.t(s.missing) : undefined;
        const signTxt = s.sign === '-' ? MINUS : s.sign === '+' ? '+' : '';
        const value = s.value == null
          ? <span className="dl-trail-missing">{missing ?? x.t('not available')} <Warn size={14} /></span>
          : s.child
            ? <Num value={s.value} fmt={s.fmt} explain={s.child.spec} data={s.child.data} size="row"
                   display={signTxt + formatValue(Math.abs(s.value), s.fmt, x)} />
            : <span className="dl-trail-v">{signTxt + formatValue(s.sign ? Math.abs(s.value) : s.value, s.fmt, x)}</span>;
        return (
          <li key={i} className={'dl-trail-step' + (s.sign === '=' ? ' dl-trail-total' : '') + (s.warn ? ' dl-trail-warn' : '')}>
            <span className="dl-trail-label">
              {s.sign && s.sign !== '=' && <span className="dl-trail-sign" aria-hidden="true">{signTxt} </span>}
              {s.term ? <GlossaryTerm id={s.term}>{x.t(s.label)}</GlossaryTerm> : x.t(s.label)}
              {s.note && <span className="dl-trail-note">{x.t(s.note)}</span>}
            </span>
            {value}
          </li>
        );
      })}
    </ol>
  );
}

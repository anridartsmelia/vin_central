import { chanceCount } from '../fmt';
import { useTx } from '../i18n';

/* i18n:keys */
/** "likely" at 65+, "unlikely" at 35-, "too close to call" between (spec 8.2). */
export const CHANCE_LIKELY = 0.65;
export const CHANCE_UNLIKELY = 0.35;

export function chanceWord(p: number): 'likely' | 'too close to call' | 'unlikely' {
  if (p >= CHANCE_LIKELY) return 'likely';
  if (p <= CHANCE_UNLIKELY) return 'unlikely';
  return 'too close to call';
}
/* i18n:end */

/**
 * "41 in 100 that sales rise" + 10 cells + the word (spec 6). Never shown next to a statement
 * that the figure is unreliable (section 8.5): the caller withholds it instead.
 */
export default function ChanceMeter({ p, event }: {
  p: number;
  /** The event, already translated, used in "{n} in 100 that {event}". */
  event: string;
}) {
  const x = useTx();
  const n = chanceCount(p, x.tp);
  const filled = Math.round(p * 10);
  const word = chanceWord(p);
  return (
    <div className="dl-chance">
      <p>{x.tp('{n} in 100 that {event}', { n, event })} <b>{x.t(word)}</b></p>
      <div className="dl-chance-cells" aria-hidden="true">
        {Array.from({ length: 10 }, (_, i) => <span key={i} className={i < filled ? 'on' : ''} />)}
      </div>
    </div>
  );
}

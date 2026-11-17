import type { Regime, Series } from '../../api/client';
import { month as monthOf } from '../../kit/fmt';
import { useTx } from '../../kit/i18n';
import { useRoute } from '../../kit/route';
import { useApi } from '../../kit/useApi';
import AnswerRow from '../../kit/ui/AnswerRow';
import { regimeShared, useInView } from './load';

/** A detector state other than "quiet" is an alert or a confirmed change. */
const QUIET = 'quiet';

export interface RegimeStatus {
  /** A detector is not quiet in its latest month. */
  changing: boolean;
  /** changing: the month the current run of alerts began; quiet: the month the quiet began. */
  since: string | null;
}

/** The current run for one series: is its last month quiet, and since when. */
function run(s: Series): { quiet: boolean; since: string | null } {
  const st = s.state ?? [];
  if (!st.length) return { quiet: true, since: null };
  const lastQuiet = st[st.length - 1] === QUIET;
  let i = st.length - 1;
  while (i > 0 && (st[i - 1] === QUIET) === lastQuiet) i--;
  return { quiet: lastQuiet, since: s.month[i] ?? null };
}

/**
 * The market-status line (spec 4.11): "no sign of a change since <month>" while both
 * detectors are quiet, else "a possible change since <month>". The quiet month is the
 * later of the two series' quiet runs, so the line never claims more calm than either
 * detector saw.
 */
export function regimeStatus(r: Regime): RegimeStatus {
  const a = run(r.funnel_rate);
  const b = run(r.sell_through);
  if (!a.quiet || !b.quiet) {
    const s = [!a.quiet ? a.since : null, !b.quiet ? b.since : null].filter(Boolean) as string[];
    return { changing: true, since: s.sort()[0] ?? null };
  }
  const s = [a.since, b.since].filter(Boolean) as string[];
  return { changing: false, since: s.sort().reverse()[0] ?? null };
}

/** The row itself: opens the Signals sheet "Has the market changed?" (WP6's regime number). */
export default function RegimeRow({ armed = true }: { armed?: boolean }) {
  const x = useTx();
  const { go } = useRoute();
  const [ref, near] = useInView<HTMLDivElement>('0px', armed);
  const reg = useApi(() => regimeShared(), [], { enabled: near });
  const open = () => go(['signals'], { sheet: 'number:regime' });
  if (!reg.data) {
    return (
      <div ref={ref}>
      <AnswerRow label={x.t('Market status')} open={open} tone="muted"
                 value={reg.loading || !near ? x.t('Checking…') : x.t('not available')}
                 sub={reg.error ? x.t('Could not load the market-change detector.') : undefined} />
      </div>
    );
  }
  const st = regimeStatus(reg.data);
  const value = st.changing
    ? (st.since ? x.tp('a possible change since {m}', { m: monthOf(st.since, x.lang) }) : x.t('a possible change'))
    : (st.since ? x.tp('no sign of a change since {m}', { m: monthOf(st.since, x.lang) }) : x.t('no sign of a change'));
  return (
    <AnswerRow label={x.t('Market status')} value={value} tone={st.changing ? 'warn' : 'normal'} open={open}
               sub={x.t('Two detectors watch for the market shifting to a new level. Tap for how they work and how late they are.')} />
  );
}

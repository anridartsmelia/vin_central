import { count, pctDelta } from '../../kit/fmt';
import { useTx } from '../../kit/i18n';
import { useRoute } from '../../kit/route';
import AnswerRow from '../../kit/ui/AnswerRow';
import { Skeleton } from '../../kit/ui/FailState';
import { segmentLabel } from '../../lib/words';
import {
  DIRECTION_ARROW, DIRECTION_ROW, change, direction, directionShown, forwardConfidence, perMonth,
} from './forward';
import { useForwardView } from './useForward';
import { useInView } from './load';

/**
 * "By body type" (spec 4.11): one line per body type /api/forward covers, each a whole-row
 * button to its own page. Value: the direction word with its arrow; sub-line: cars a
 * month, the change against the last months, and the chance of a climb (withheld when the
 * up-or-down call tested no better than a coin toss). Under 768px the rows already stack.
 */
export default function BodyTypeList({ segments, armed = true }: { segments: string[]; armed?: boolean }) {
  const x = useTx();
  if (!segments.length) {
    return <p className="mk-note">{x.t('This copy of the data has no forecast by body type.')}</p>;
  }
  return <BodyTypeRows segments={segments} armed={armed} />;
}

/** The rows start their requests together when the list first comes on screen (not on page load). */
function BodyTypeRows({ segments, armed }: { segments: string[]; armed: boolean }) {
  const [ref, on] = useInView<HTMLDivElement>('0px', armed);
  return (
    <div className="mk-list" data-tour="market.types" ref={ref}>
      {segments.map((s) => <BodyTypeRow key={s} seg={s} on={on} />)}
    </div>
  );
}

function BodyTypeRow({ seg, on }: { seg: string; on: boolean }) {
  const x = useTx();
  const { go } = useRoute();
  const label = segmentLabel(seg, x.t);
  // Asked for only once the list is on screen; forwardShared runs at most 3 at once.
  const { fw, view } = useForwardView('segment', seg, label, on);
  const open = () => go(['market', 'segment', seg]);
  if (!view) {
    if (fw.loading || !on) return <div className="mk-row-skel"><Skeleton lines={1} label={label} /></div>;
    return (
      <AnswerRow label={label} value={x.t('not available')} tone="muted" open={open}
                 sub={x.t('Could not load this forecast. Open it to try again.')} />
    );
  }
  const dir = direction(view);
  const conf = forwardConfidence(view);
  const ch = change(view.f);
  const parts = [x.tp('about {n} cars a month', { n: count(perMonth(view.f)) })];
  if (ch != null) parts.push(x.tp('{c} against the last {n} months', { c: pctDelta(ch), n: view.f.months.length }));
  if (directionShown(view.test) !== false) {
    parts.push(x.tp('{n} in 100 that sales climb', { n: Math.round(view.f.p_rising * 100) }));
  }
  return (
    <AnswerRow label={label} level={conf.level} open={open}
               value={<span className="mk-dir-row"><span aria-hidden="true">{DIRECTION_ARROW[dir]}</span> {x.t(DIRECTION_ROW[dir])}</span>}
               sub={parts.join(' · ')} />
  );
}

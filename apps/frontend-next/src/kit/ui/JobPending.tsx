import { useT, useTp } from '../i18n';
import type { PendingInfo } from '../http';
import { Clock, Warn } from './icons';

/**
 * "Preparing the price": what a page shows while a compute route has answered 202
 * (docs/contracts/error-and-states.md section 4, jobs-202.md).
 *
 *   pending   a job exists. A bar when the fraction is known, "about {eta} s" when the
 *             estimate is known, "{n} ahead of you" when something is queued before it.
 *   warming   the system cannot price yet (after a restart or an update). The page says so
 *             and shows the date of the last data. It NEVER shows a verdict, a zero or
 *             "cannot value": this component is the whole answer while it lasts.
 *   stillWorking   polling reached its cap (90 s). The job goes on; the page stops asking
 *             and offers "Check again".
 *
 * A polite live region (role="status"), an icon and words: never colour alone.
 * `useApi` hands the PendingInfo over as `state.pending`.
 */
export default function JobPending({ pending, title, dataDate, onCheckAgain }: {
  pending: PendingInfo;
  /** What is being prepared, already translated. Default: "Preparing the price". */
  title?: string;
  /** 'YYYY-MM-DD' of the last data, shown while warming. */
  dataDate?: string | null;
  /** Shown when polling gave up. */
  onCheckAgain?: () => void;
}) {
  const t = useT();
  const tp = useTp();
  const frac = pending.fraction;
  const ahead = pending.queuePosition !== null && pending.queuePosition > 0 ? pending.queuePosition : 0;

  if (pending.stillWorking) {
    return (
      <div className="dl-pending" role="status">
        <Clock size={20} />
        <div>
          <p>{t('Still working. You can leave this page; the result will be ready when you come back.')}</p>
          {onCheckAgain && <button type="button" className="dl-btn" onClick={onCheckAgain}>{t('Check again')}</button>}
        </div>
      </div>
    );
  }

  if (pending.status === 'warming') {
    return (
      <div className="dl-pending dl-pending--warming" role="status">
        <Warn size={20} />
        <div>
          <p>{t('The price models are warming up. This can take a few minutes after an update.')}</p>
          {dataDate && <p className="dl-pending-meta">{tp('Latest data: {date}', { date: dataDate })}</p>}
          {pending.etaS !== null && <p className="dl-pending-meta">{tp('about {eta} s', { eta: pending.etaS })}</p>}
        </div>
      </div>
    );
  }

  return (
    <div className="dl-pending" role="status">
      <Clock size={20} />
      <div>
        <p className="dl-pending-title">{title ?? t('Preparing the price')}</p>
        {frac !== null && (
          <div className="dl-pending-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100}
               aria-valuenow={Math.round(frac * 100)} aria-label={title ?? t('Preparing the price')}>
            <span style={{ width: `${Math.round(Math.min(1, Math.max(0, frac)) * 100)}%` }} />
          </div>
        )}
        {pending.etaS !== null && <p className="dl-pending-meta">{tp('about {eta} s', { eta: pending.etaS })}</p>}
        {ahead > 0 && <p className="dl-pending-meta">{tp('{n} ahead of you', { n: ahead })}</p>}
      </div>
    </div>
  );
}

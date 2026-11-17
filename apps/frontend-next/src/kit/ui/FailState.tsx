import { useT, useTp } from '../i18n';
import { failKind } from '../http';
import Fold from './Fold';
import { Warn } from './icons';

/**
 * A panel that could not load (spec 4.21): says what is missing, why, that it is missing
 * and not zero, and offers Retry. The technical error is folded, never the headline.
 * Never render a failure as a blank or a zero.
 */
export default function FailState({ what, onRetry, error }: {
  /** What could not be loaded, already translated: "the bid". */
  what: string;
  onRetry?: () => void;
  /** The raw error, if any; shown folded for technical readers. */
  error?: string | null;
}) {
  const t = useT();
  const tp = useTp();
  const kind = error ? failKind(error) : 'unreachable';
  const why = kind === 'timeout' ? t('the server took longer than 15 seconds')
    : kind === 'http' ? t('the server answered with an error')
    : kind === 'unreachable' ? t('server unreachable')
    : kind === 'unavailable' ? t('the price service is not reachable right now')
    : kind === 'busy' ? t('the system is busy')
    : kind === 'forbidden' ? t('this is not available for your role')
    : kind === 'notfound' ? t('it was not found')
    : kind === 'auth' ? t('your session has ended')
    : kind === 'warming' || kind === 'pending' ? t('it is still being prepared')
    : t('something went wrong');
  return (
    <div className="dl-fail" role="status">
      <Warn size={20} />
      <div>
        <p>{tp('Could not load {what}: {why}. This is missing, not zero.', { what, why })}</p>
        {onRetry && <button type="button" className="dl-btn" onClick={onRetry}>{t('Try again')}</button>}
        {error && <Fold title={t('For technical readers')}><p className="dl-mono">{error}</p></Fold>}
      </div>
    </div>
  );
}

/** Loading placeholder for up to 15 s (useApi turns a longer wait into a FailState). */
export function Skeleton({ lines = 3, label }: { lines?: number; label?: string }) {
  const t = useT();
  return (
    <div className="dl-skeleton" role="status" aria-label={label ?? t('Loading')}>
      {Array.from({ length: lines }, (_, i) => <span key={i} style={{ width: `${90 - i * 15}%` }} />)}
    </div>
  );
}

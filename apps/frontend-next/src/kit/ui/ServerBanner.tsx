import { useT } from '../i18n';
import { useExplain } from '../explain/context';
import { Warn } from './icons';

/**
 * Under the header when the API cannot be reached at all (spec 4.21). Polite live region.
 * Driven by ExplainProvider's health check, which re-checks every 60 s while down.
 */
export default function ServerBanner() {
  const t = useT();
  const { serverDown, recheck } = useExplain();
  return (
    <div aria-live="polite" className="dl-banner-slot">
      {serverDown && (
        <div className="dl-banner" role="status">
          <Warn size={18} />
          <span>{t('Cannot reach the price server. Nothing on this screen is current.')}</span>
          <button type="button" className="dl-btn dl-btn--small" onClick={recheck}>{t('Try again')}</button>
        </div>
      )}
    </div>
  );
}

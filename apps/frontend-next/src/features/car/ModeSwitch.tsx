import { useTx } from '../../kit/i18n';
import Segmented from '../../kit/ui/Segmented';
import type { PriceMode } from './priceMode';

/**
 * "Figures from: AI blend | Statistical (formula only)" on the Car page (2026-10-26). The choice is
 * the reader's own and is remembered for them (priceMode.ts); AI blend stays the default for everyone
 * who never switches. Switching re-draws the answer from the same response: nothing is fetched again.
 */
export default function ModeSwitch({ mode, onMode }: { mode: PriceMode; onMode: (m: PriceMode) => void }) {
  const x = useTx();
  return (
    <div className="car-mode" data-tour="car.mode">
      <span className="car-mode-label">{x.t('Figures from')}</span>
      <Segmented<PriceMode> ariaLabel={x.t('Figures from')} value={mode} onChange={onMode}
                            options={[{ id: 'blend', label: x.t('AI blend') },
                                      { id: 'statistical', label: x.t('Statistical (formula only)') }]} />
      <a className="dl-link car-mode-learn" href="#/learn/calc">{x.t('How the numbers are calculated')} ›</a>
      <p className="car-mode-hint">{mode === 'statistical'
        ? x.t('Every figure comes from a formula fitted on past sales: no machine learning. Each one shows its working.')
        : x.t('The default: the most accurate methods in our tests, including machine learning for the resale.')}</p>
    </div>
  );
}

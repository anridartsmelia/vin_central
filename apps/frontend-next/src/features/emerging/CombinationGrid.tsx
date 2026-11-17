import { api } from '../../api/client';
import { useT, useTp } from '../../lib/i18n';
import { carName, count } from '../../kit/fmt';
import { useApi } from '../../kit/useApi';
import FailState from '../../kit/ui/FailState';
import { LoadingState } from '../../kit/ui';
import { SETTING_LABEL, kindWords, oneDecimal } from '../signals/words';

/**
 * Every meaning of "new" against every setting, in one grid (the Signals sheet
 * "How the 9 combinations look", spec 4.14).
 *
 * This is here to stop a single number being read as the answer. "New" has three
 * defensible definitions and the threshold is a commercial judgement, so nine cells are the
 * honest output and one cell is a choice made on the reader's behalf without telling them.
 *
 * Deliberately not a heatmap. Colour would rank the cells, and the cells are not on one
 * scale: a flag found by the loosest setting and a flag found by the strictest mean different
 * things, so shading them the same green would say something untrue. The counts carry it,
 * with the noise estimate under each so no count is read bare.
 *
 * A real table (dl-table): under 768px each row becomes a stacked card with the setting
 * as the label of each cell, so nothing hides off to the right.
 */
export default function CombinationGrid() {
  const t = useT();
  const tp = useTp();
  const r = useApi(() => api.emergingMatrix(), []);
  if (r.error) return <FailState what={t('the nine combinations')} error={r.error} onRetry={r.retry} />;
  if (!r.data) return <LoadingState what={t('the nine combinations')} lines={4} onRetry={r.retry} />;
  const d = r.data;

  return (
    <div className="sig-grid">
      <p>
        {t('Three ways a car can be new, at three levels of caution. Each cell is how many models were flagged out of how many had enough sales to check, with a rough count of how many of those would look that way by chance.')}
      </p>
      <div className="dl-table-wrap">
        <table className="dl-table sig-grid-table">
          <caption className="dl-sr">{t('How the 9 combinations look')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('kind of car')}</th>
              {d.settings.map((s) => <th key={s} scope="col">{t(SETTING_LABEL[s] ?? s)}</th>)}
            </tr>
          </thead>
          <tbody>
            {d.rows.map((row) => (
              <tr key={row.kind}>
                <th scope="row">{kindWords(row.kind, t).label}</th>
                {row.cells.map((c) => (
                  <td key={c.setting} data-label={t(SETTING_LABEL[c.setting] ?? c.setting)}
                      className={c.flagged ? 'sig-grid-hit' : ''}>
                    {c.tested === 0 ? (
                      <span className="sig-grid-none">{t('none to check')}</span>
                    ) : (
                      <>
                        <b>{tp('{i} of {n}', { i: count(c.flagged), n: count(c.tested) })}</b>
                        <span className="sig-grid-noise">
                          {tp('about {e} by chance', { e: oneDecimal(c.expected_false) })}
                        </span>
                        {c.units.map((u) => <span key={u} className="sig-grid-unit">{carName(u)}</span>)}
                      </>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="sig-note">
        {t('An empty row is a real answer: those cars were checked and none of them stood out. A row saying “none to check” means something different — there were no cars of that kind with enough sales behind them yet.')}
      </p>
    </div>
  );
}

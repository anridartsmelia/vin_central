import type { VpApproach, VpTarget } from '../../api/client';
import { useT, useTp } from '../../lib/i18n';
import { famLabel, pct, usd, vpName } from './names';

const AI = new Set(['neural', 'foundation']);

/**
 * Every model's number for this car, beside how that model did in testing.
 *
 * Ordered by the test, not by the price: a reader scanning for the number they
 * like should meet the track record first. The AI rows stay in the table with
 * their test score and no price, because leaving them out would hide that
 * they were tried, and inventing a price for them would be worse.
 */
export default function ApproachTable({ x }: { x: VpTarget }) {
  const t = useT();
  const rows = x.approaches ?? [];
  const champ = x.champion?.approach;
  const newCars = new Map((x.backtest_new_cars ?? []).map((r) => [r.approach, r]));
  return (
    <div className="grid-scroll">
      <table className="cgrid ai-table vp-table">
        <thead><tr>
          <th scope="col">{t('method')}</th>
          <th scope="col">{t('kind')}</th>
          <th scope="col">{x.target === 'new' ? t('new, this car') : t('this car')}</th>
          <th scope="col">{t('8 in 10 between')}</th>
          {x.target === 'resale' && <th scope="col">{t('at expected sale')}</th>}
          <th scope="col" title={t('Average error over every tested car, in dollars. Lower is better.')}>
            {t('tested error')}</th>
          <th scope="col">{t('typical miss')}</th>
          <th scope="col">{t('8 in 10 caught')}</th>
          <th scope="col">{t('against the winner')}</th>
          {x.target === 'new' && newCars.size > 0 && (
            <th scope="col" title={t('Tested error on the held-out listings at 100 km or less.')}>
              {t('error on new cars')}</th>
          )}
        </tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.approach}
                className={(r.approach === champ ? 'best' : '') + (AI.has(r.family) ? ' ai-row' : '')}>
              <th scope="row">{t(vpName(r.approach))}</th>
              <td><span className={'pill fam-' + r.family}>{t(famLabel(r.family))}</span></td>
              <Price r={r} />
              {x.target === 'resale' && (
                <td>{r.at_sale ? usd(r.at_sale.median) : r.at_arrival ? usd(r.at_arrival.median) : '—'}</td>
              )}
              <td>{r.backtest ? usd(r.backtest.crps) : '—'}</td>
              <td>{r.backtest ? pct(r.backtest.mape) : '—'}</td>
              <td>{r.backtest ? pct(r.backtest.cov80) : '—'}</td>
              <VsLeader r={r} lead={x.leader?.approach} />
              {x.target === 'new' && newCars.size > 0 && (
                <td>{newCars.get(r.approach) ? usd(newCars.get(r.approach)!.crps) : '—'}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Price({ r }: { r: VpApproach }) {
  const t = useT();
  if (!r.runs_here) {
    return <td colSpan={2} className="cgrid-none">{t('runs on the GPU server: test score only')}</td>;
  }
  if (r.median == null || !r.ranges) {
    return (
      <td colSpan={2} className="cgrid-none">
        {r.approach.startsWith('myauto')
          ? t('needs a myauto.ge listing’s own estimate, which a VIN does not have')
          : t('could not price this car here')}
      </td>
    );
  }
  return (
    <>
      <td title={r.note}>
        <b className="vp-num">{usd(r.median)}</b>
        {r.approach.endsWith('_retail') && r.note && (
          <span className="cgrid-noise">{t('assumes a typical retail estimate')}</span>
        )}
      </td>
      <td>{usd(r.ranges['80'][0])} – {usd(r.ranges['80'][1])}</td>
    </>
  );
}

function VsLeader({ r, lead }: { r: VpApproach; lead?: string }) {
  const t = useT();
  const tp = useTp();
  if (!r.backtest) return <td>—</td>;
  if (r.approach === lead) return <td><b className="vp-num">{t('winner')}</b></td>;
  const c = r.backtest.vs_leader;
  if (!c || c.diff == null) return <td>—</td>;
  const d = `${c.diff >= 0 ? '+' : ''}${usd(c.diff)}`;
  return (
    <td title={c.lo != null && c.hi != null
      ? tp('95% range: {lo} to {hi} per car', { lo: usd(c.lo), hi: usd(c.hi) }) : undefined}>
      {d}
      <span className="cgrid-noise">
        {c.separated == null ? t('no interval') : c.separated ? t('clearly behind') : t('within noise')}
      </span>
    </td>
  );
}

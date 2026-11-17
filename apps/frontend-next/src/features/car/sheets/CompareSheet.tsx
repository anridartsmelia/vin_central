import { useState } from 'react';
import InfoTip from '../../../kit/explain/InfoTip';
import MethodChip from '../../../kit/explain/MethodChip';
import { count, pct, usd, usdDelta } from '../../../kit/fmt';
import { useTx } from '../../../kit/i18n';
import Segmented from '../../../kit/ui/Segmented';
import { WarnBox } from '../../../kit/ui/WarnBox';
import type { BuyView, MethodRow } from '../buyView';

type Target = 'resale' | 'new' | 'auction';

/**
 * "Compare every method" (spec 4.9): one target at a time. Under 768px each method is a
 * stacked card (the dl-table CSS), at 768px and wider a table. Methods that cannot price
 * this car come after the ranked ones, with the reason, never ranked "#2" without a price.
 * A provisional target never says "winner" or "best".
 */
export default function CompareSheet({ v, initial = 'resale' }: { v: BuyView; initial?: Target }) {
  const x = useTx();
  const [target, setTarget] = useState<Target>(initial);
  const rows = v.methods[target];
  const provisional = target === 'auction' && v.auction.provisional;
  const priced = rows.filter((r) => r.price != null);
  const unpriced = rows.filter((r) => r.price == null);
  const head = target === 'resale'
    ? x.tp('Resale in Rustavi - {n} methods tested', { n: rows.length })
    : target === 'new'
    ? x.tp('New price in Georgia - {n} methods tested', { n: rows.length })
    : x.tp('Auction price - {n} methods tested', { n: rows.length });

  return (
    <div className="car-compare">
      <Segmented<Target> ariaLabel={x.t('Which price')} value={target} onChange={setTarget}
                         options={[{ id: 'resale', label: x.t('Resale') }, { id: 'new', label: x.t('New price') },
                                   { id: 'auction', label: x.t('Auction') }]} />
      <h3 className="car-h3">{head}</h3>
      {provisional && (
        <WarnBox>{x.t('No auction method has a valid test yet. The order below is the highest-scoring so far - test not valid yet.')}</WarnBox>
      )}
      {target === 'resale' && (
        <p className="car-muted">{x.t('Each method’s price is for today; the column “when it sells” is the figure at the expected sale date, which the bid uses.')}</p>
      )}
      {rows.length === 0 ? <p>{x.t('No method could price this car for this target.')}</p> : (
        <div className="dl-table-wrap">
          <table className="dl-table car-compare-table">
            <thead>
              <tr>
                <th scope="col">{x.t('Method')}</th>
                <th scope="col" className="num">{x.t('Price')}</th>
                <th scope="col" className="num">{x.t('8 in 10')} <InfoTip label={x.t('About 8 in 10')} termId="ranges" /></th>
                {target === 'resale' && <th scope="col" className="num">{x.t('When it sells')}</th>}
                <th scope="col" className="num">{x.t('Typical miss')} <InfoTip label={x.t('About typical miss')} termId="mape" /></th>
                <th scope="col" className="num">{x.t('Test cases')} <InfoTip label={x.t('About tested on')} termId="backtest" /></th>
                <th scope="col">{x.t('Against the chosen one')} <InfoTip label={x.t('About could not be told apart')} termId="told_apart" /></th>
              </tr>
            </thead>
            <tbody>
              {[...priced, ...unpriced].map((r) => <Row key={r.id} r={r} target={target} provisional={provisional} />)}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Row({ r, target, provisional }: { r: MethodRow; target: Target; provisional: boolean }) {
  const x = useTx();
  const l = {
    price: x.t('Price'), range: x.t('8 in 10'), sale: x.t('When it sells'), miss: x.t('Typical miss'),
    n: x.t('Test cases'), vs: x.t('Against the chosen one'),
  };
  const why = r.noPrice === 'gpu' ? x.t('Test score only - runs on our training computer, cannot price this car')
    : r.noPrice === 'needs_listing' ? x.t('Needs a myauto.ge listing’s own estimate, which a VIN does not have')
    : r.noPrice === 'cannot_price' ? x.t('Could not price this car') : null;
  const vs = r.chosen ? (provisional ? x.t('chosen (highest-scoring so far)') : x.t('chosen'))
    : !r.vsChosen || r.vsChosen.diff == null ? '—'
    : r.vsChosen.separated == null ? x.tp('{d} more error per car; no interval yet', { d: usdDelta(r.vsChosen.diff) })
    : r.vsChosen.separated ? x.tp('{d} more error per car: clearly behind', { d: usdDelta(r.vsChosen.diff) })
    : x.tp('{d} more error per car: could not be told apart', { d: usdDelta(r.vsChosen.diff) });
  return (
    <tr className={r.chosen ? 'car-chosen' : r.price == null ? 'car-unpriced' : undefined}>
      <th scope="row"><MethodChip id={r.id} /></th>
      {why ? (
        <td data-label={l.price} colSpan={target === 'resale' ? 3 : 2} className="car-why">{why}</td>
      ) : (
        <>
          <td data-label={l.price} className="num">{usd(r.price!)}</td>
          <td data-label={l.range} className="num">{r.lo80 != null && r.hi80 != null ? `${usd(r.lo80)} - ${usd(r.hi80)}` : '—'}</td>
          {target === 'resale' && <td data-label={l.sale} className="num">{r.atSale != null ? usd(r.atSale) : '—'}</td>}
        </>
      )}
      <td data-label={l.miss} className="num">{r.test?.typicalMiss != null ? pct(r.test.typicalMiss) : '—'}</td>
      <td data-label={l.n} className="num">{r.test?.n != null ? count(r.test.n) : '—'}</td>
      <td data-label={l.vs}>{vs}</td>
    </tr>
  );
}

import type { VpTarget } from '../../api/client';
import { useT, useTp } from '../../lib/i18n';
import { famLabel, pct, usd, vpName } from './names';

const TITLE: Record<string, string> = {
  resale: 'Resale in Rustavi',
  new: 'New, in Georgia',
  auction: 'At the US auction',
};
/** Logic 8's statuses under which the price engine gives no number. */
const ENGINE_BLOCKING = ['invalid_input', 'thin_data', 'map_needs_update'];
const NOTE: Record<string, string> = {
  resale: 'What it sells for once it is here, learned from the company’s own sales.',
  new: 'The same model at 0 km, this model year, customs cleared, from a private seller (no VAT), from myauto.ge asking prices.',
  auction: 'What it should cost to win, learned from Copart bids read after the sale.',
};

/**
 * One target's answer: the champion's number, its ranges, and how far to trust it.
 *
 * The trust line is the point of the card. A number with no track record next
 * to it reads as a fact; the same number beside "provisional test on 249 bids
 * read while their sale was running" reads as what it is.
 */
export default function TargetCard({ x }: { x: VpTarget }) {
  const t = useT();
  const tp = useTp();
  const ch = x.champion;
  if (!x.ok || !ch) {
    return (
      <div className="card">
        <h2>{t(TITLE[x.target])}</h2>
        <p className="note">{t(NOTE[x.target])}</p>
        <div className={x.warming ? 'flag flag-warn' : 'flag flag-block'}>
          {x.warming
            ? t('These models are being fitted in the background after a restart or a code change. Ask again in a few minutes.')
            : x.reason ?? t('no forecast for this car')}
        </div>
      </div>
    );
  }
  const big = x.target === 'new' && x.new_price ? x.new_price.median_gross : ch.median;
  const [lo, hi] = ch.ranges['50'];
  const pos = hi > lo ? ((ch.median - lo) / (hi - lo)) * 100 : 50;
  const bt = ch.backtest;
  const lead = x.leader;
  const provisional = !!x.backtest?.provisional;

  return (
    <div className="card vp-target">
      <div>
        <h2>{t(TITLE[x.target])}</h2>
        <p className="note">{t(NOTE[x.target])}</p>
        <div className="verdict" style={{ paddingBottom: 4 }}>
          <div className="big">{usd(big)}</div>
          <div className="lab">
            {t(vpName(ch.approach))}{' '}
            <span className={'pill fam-' + ch.family}>{t(famLabel(ch.family))}</span>
          </div>
        </div>
        <div className="rangebar">
          <div className="rangebar-track"><i style={{ left: `${pos}%` }} /></div>
          <div className="rangebar-ends">
            <span>{usd(lo)}</span>
            <span className="muted">{t('half of outcomes in here')}</span>
            <span>{usd(hi)}</span>
          </div>
        </div>
        <div style={{ marginTop: 8 }}>
          <div className="stat"><span className="k">{t('8 in 10 between')}</span>
            <span className="v">{usd(ch.ranges['80'][0])} – {usd(ch.ranges['80'][1])}</span></div>
          <div className="stat"><span className="k">{t('9 in 10 between')}</span>
            <span className="v">{usd(ch.ranges['90'][0])} – {usd(ch.ranges['90'][1])}</span></div>
          {x.target === 'resale' && ch.at_sale && x.sale && (
            <div className="stat"><span className="k">
              {tp('resale at expected sale, {date} (the bid uses this)', { date: x.sale.date })}</span>
              <span className="v">{usd(ch.at_sale.median)}</span></div>
          )}
          {x.target === 'resale' && ch.at_arrival && x.arrival && (
            <div className="stat"><span className="k">
              {ch.at_sale ? tp('when it arrives ({date}), for information', { date: x.arrival.date })
                : tp('when it arrives ({date})', { date: x.arrival.date })}</span>
              <span className="v">{usd(ch.at_arrival.median)}</span></div>
          )}
          {x.target === 'resale' && x.price_engine && (
            <div className="stat" title={x.price_engine.source}><span className="k">
              {tp('price-engine formula, at 6 months ({date})', { date: x.price_engine.date })}</span>
              <span className="v">{x.price_engine.issued && x.price_engine.central != null
                ? usd(x.price_engine.central)
                : tp('no number ({code})',
                     { code: x.price_engine.flags.find((f) => ENGINE_BLOCKING.includes(f)) ?? '—' })}</span></div>
          )}
          {x.target === 'new' && x.new_price?.median_dealer != null && (
            <div className="stat"><span className="k">
              {t('as a dealer would list it (VAT not stated; no dealer listing is new, so this carries over what dealers ask for used cars)')}</span>
              <span className="v">{usd(x.new_price.median_dealer)}</span></div>
          )}
          {x.target === 'auction' && x.current_bid && x.current_bid.value != null && (
            <div className="stat"><span className="k">
              {x.current_bid.kind === 'truth' ? t('bid after the sale, which the models learned from')
                : x.current_bid.kind === 'live' ? t('live bid, read before the sale')
                : x.current_bid.kind === 'after_sale_not_truth' && x.current_bid.reason === 'read_during_sale'
                ? t('bid read while its sale was running, not a final price')
                : x.current_bid.kind === 'after_sale_not_truth' ? t('bid read after the sale')
                : t('last bid seen')}</span>
              <span className="v">{usd(x.current_bid.value)}</span></div>
          )}
        </div>
        <TargetFacts x={x} />
      </div>

      <div className="vp-trust">
        {!ch.is_leader && (
          <p className="note warn-note">
            {lead && !lead.runs_here
              ? tp('The test winner, {name}, runs on the GPU server; this is the best model that runs here.',
                   { name: t(vpName(lead.approach)) })
              : x.target === 'auction' && x.variant === 'noretail'
              ? t('This car has no Copart retail estimate, so this is the best model that never reads one.')
              : t('The best-ranked model that could price this car.')}
          </p>
        )}
        {provisional && (
          <p className="note warn-note">
            {t('No auction model has a valid test yet: every bid the models learn from was read in one sale slot, and the only later bids were read while their sale was still running, some of them not final prices. The scores below are provisional, on those bids.')}
          </p>
        )}
        {!provisional && x.backtest?.note && !x.backtest.scored_per_approach && (
          <p className="note warn-note">{x.backtest.note}</p>
        )}
        {bt && (
          <p className="note">
            {provisional
              ? tp('Provisional test on {n} bids read while their sale was running: typical miss {m}, and its 8-in-10 range caught {c} of them.',
                   { n: bt.n.toLocaleString('en'), m: pct(bt.mape), c: pct(bt.cov80) })
              : tp('Tested on {n} forecasts of cars that already sold: typical miss {m}, and its 8-in-10 range caught {c} of them.',
                   { n: bt.n.toLocaleString('en'), m: pct(bt.mape), c: pct(bt.cov80) })}
          </p>
        )}
        {ch.is_leader && lead && <Separation x={x} />}
      </div>
    </div>
  );
}

/** Whether first place in the test can be told apart from second. */
function Separation({ x }: { x: VpTarget }) {
  const t = useT();
  const tp = useTp();
  const lead = x.leader!;
  if (!lead.next) return null;
  const name = t(vpName(lead.next));
  if (lead.separated_from_next == null) {
    return (
      <p className="note">
        {tp('Tested on {n} block of time only, so there is no interval: it cannot be told apart from {name} or from any other model.',
            { n: lead.n_blocks ?? 1, name })}
      </p>
    );
  }
  if (lead.separated_from_next) {
    return (
      <p className="note">
        {tp('Clearly ahead of the next best, {name}: {lo} to {hi} less error per car (95% range over {n} blocks of time).',
            { name, lo: usd(lead.next_lo), hi: usd(lead.next_hi), n: lead.n_blocks ?? 0 })}
      </p>
    );
  }
  return (
    <p className="note">
      {tp('Not clearly ahead of {name}: the gap of {d} per car is within the noise of {n} blocks of time.',
          { name, d: usd(lead.next_diff), n: lead.n_blocks ?? 0 })}
    </p>
  );
}

/** The one or two facts about this target that change how its number reads. */
function TargetFacts({ x }: { x: VpTarget }) {
  const t = useT();
  const tp = useTp();
  if (x.target === 'resale' && x.identity) {
    const id = x.identity;
    const rough = !id.unit || id.unit_sales === 0;
    return (
      <p className={'note' + (rough ? ' warn-note' : '')} style={{ marginTop: 8 }}>
        {id.unit
          ? tp('Priced as {unit}: {n} company sales of it before this date.',
               { unit: id.unit, n: id.unit_sales.toLocaleString('en') })
          : t('This model is not in the generation map, so it is priced from its make and age.')}
        {id.unit && !id.engine_fits_unit && (
          <> {t('Too few sales for the price engine itself; the engine’s number is the regression’s.')}</>
        )}
        {rough && <> {t('The company has never sold this model, so this price is borrowed from other models: treat it as a rough figure.')}</>}
      </p>
    );
  }
  if (x.target === 'new' && x.support) {
    const s = x.support;
    return (
      <p className={'note' + (s.basis === 'model' && !s.extrapolated ? '' : ' warn-note')} style={{ marginTop: 8 }}>
        {s.basis === 'model'
          ? tp('{n} myauto.ge listings of this model, {k} of them new.',
               { n: s.model_listings, k: s.model_new_listings })
          : s.basis === 'series'
          ? t('myauto.ge has no listing of this exact model; priced from its class.')
          : s.basis === 'make'
          ? t('myauto.ge has no listing of this model; priced from other models of the make.')
          : t('myauto.ge has no listing of this make; priced from the whole market.')}
        {s.extrapolated && (
          <> {t('So this is an extrapolation, not a market price: no new listing of this model, or none of a recent model year.')}
            {s.model_newest_year != null && <> {tp('The newest model year listed is {y}.', { y: String(s.model_newest_year) })}</>}</>
        )}
      </p>
    );
  }
  if (x.target === 'auction') {
    const b = x.current_bid;
    return (
      <>
        <p className="note" style={{ marginTop: 8 }}>
          {x.variant === 'retail'
            ? tp('Reads Copart’s retail estimate for this lot: {v}.', { v: usd(x.retail_estimate) })
            : t('No Copart retail estimate for this car.')}
        </p>
        {b?.kind === 'truth' && (
          <p className="note warn-note">
            {t('This car is one of those the auction models learned from, so this is not a test of them: they have seen its price.')}
          </p>
        )}
        {b?.kind === 'live' && b.above_forecast_median && (
          <p className="note warn-note">
            {t('The live bid is already above this forecast’s median, and live bids end below the final price: the forecast is likely low for this car.')}
          </p>
        )}
        {(b?.kind === 'after_sale_not_truth' || b?.kind === 'unknown') && b.above_forecast_median && (
          <p className="note warn-note">
            {b.kind === 'after_sale_not_truth'
              ? tp('A bid of {v} was read after this lot’s sale, above this forecast’s median: the forecast is below a price already seen. The deal below takes the auction price as at least {v}.', { v: usd(b.value) })
              : tp('A bid of {v} has already been seen on this lot, above this forecast’s median. The deal below takes the auction price as at least {v}.', { v: usd(b.value) })}
          </p>
        )}
      </>
    );
  }
  return null;
}

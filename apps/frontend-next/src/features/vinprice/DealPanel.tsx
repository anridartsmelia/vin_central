import type { VinPrice } from '../../api/client';
import Card from '../../ui/Card';
import { useT, useTp } from '../../lib/i18n';
import { pct, usd, vpName } from './names';

/**
 * The two answers a buyer acts on: the most to bid, and whether the car pays.
 *
 * The max bid is the price engine's formula (demandlab.maxbid): the resale at
 * the expected sale date, less landed cost, repair plus a $500 contingency,
 * the margin and the whole risk buffer. The deal is the same prices read as a
 * distribution: resale at sale minus auction minus landed cost minus repair
 * and contingency. The holding cost is a line of its own, not in the bid.
 * Neither invents a repair cost; without one they say what repair the car can
 * afford.
 */
export default function DealPanel({ r }: { r: VinPrice }) {
  const t = useT();
  const tp = useTp();
  const b = r.max_bid;
  const d = r.deal;
  const res = r.targets?.resale;
  if (!b || !d) return null;
  const rough = d.rough ?? [];
  const c = b.components;
  const atSale = b.resale_basis === 'sale' && b.resale_at_sale;
  const cont = c?.repair_contingency ?? 0;
  const holding = c?.holding_cost ?? b.holding?.cost ?? 0;
  // The holding cost is charged over auction -> sale, or the time on the lot
  // when that span cannot be measured. With neither, the server sends a cost of
  // 0 and months null. That is "not estimated", never "$0": printed as $0 it
  // reads as a car that costs nothing to hold, and when the policy puts the
  // holding cost in the bid, the bid is then too high by exactly that much.
  const holdUnknown = !!b.holding && b.holding.months == null;
  const carryInBid = !!(b.holding?.in_bid ?? b.policy?.carry_in_bid);
  const lines: { k: string; v: number | null; say?: string }[] = c ? [
    { k: atSale ? tp('resale at expected sale, {date}', { date: b.resale_at_sale!.date })
                : t('what it sells for when it arrives'), v: c.resale_central },
    { k: t('cost of getting it here'), v: -c.landed_cost },
    { k: t('repairs'), v: c.repair == null ? null : -c.repair },
    ...(cont ? [{ k: tp('repair contingency (the price engine’s {v})', { v: usd(cont) }), v: -cont }] : []),
    ...(carryInBid && holdUnknown
      ? [{ k: t('holding cost (in the bid)'), v: null,
           say: t('not estimated - the bid is optimistic') }]
      : c.carrying_cost ? [{ k: t('holding cost (in the bid)'), v: -c.carrying_cost }] : []),
    { k: tp('the profit you want ({p} of resale, an assumption)',
            { p: pct(b.policy?.margin_pct ?? 0.12) }), v: -c.margin },
    { k: t('risk buffer: held back in case it sells low'), v: -c.risk_buffer },
  ] : [];

  return (
    <div className="cols" style={{ marginTop: 0 }}>
      <Card title="Maximum bid"
            note="The most you can pay at auction and still make your money. Start from what the car should sell for, take off what the price engine’s formula counts (landed cost, repair and its contingency, margin and risk buffer), and what is left is the bid. The holding cost is shown separately and not taken off.">
        <div className="verdict" style={{ paddingBottom: 8 }}>
          {b.usable && b.max_bid != null ? (
            <>
              <div className="big">{usd(b.max_bid)}</div>
              <div className="lab">{t('bid no more than this')}</div>
            </>
          ) : (
            <>
              <div className="big" style={{ color: 'var(--muted)', fontSize: 22 }}>{t('no bid')}</div>
              <div className="lab">
                {(b.blocking && b.blocking.length) ? b.blocking.join(' ') : b.reason ?? ''}
              </div>
            </>
          )}
        </div>
        {!b.usable && b.before_repair != null && c && (
          <p className="note" style={{ textAlign: 'center' }}>
            {b.before_repair > 0
              ? tp('Before repairs the most you could bid is {v}. Take your repair estimate off that, or enter it above.',
                   { v: usd(b.before_repair) })
              : t('Even before repairs the costs exceed the resale price.')}
            {b.before_repair > 0 && cont > 0 && (
              <>{' '}{tp('The {v} repair contingency is already off.', { v: usd(cont) })}</>
            )}
          </p>
        )}
        {c && (
          <div className="waterfall">
            {lines.map((l) => (
              <div className="wf" key={l.k}>
                <span className="wf-k">{l.k}</span>
                <span className="wf-v" style={{ color: l.v == null ? 'var(--s5)' : undefined }}>
                  {l.v == null ? (l.say ?? t('not supplied')) : usd(l.v)}
                </span>
              </div>
            ))}
            {b.usable && b.max_bid != null && (
              <div className="wf wf-total">
                <span className="wf-k">{t('maximum bid')}</span>
                <span className="wf-v">{usd(b.max_bid)}</span>
              </div>
            )}
            {holding > 0 && !c.carrying_cost && (
              <div className="wf" style={{ opacity: 0.75 }}>
                <span className="wf-k">
                  {tp('holding cost over auction to sale at {r} a year (not in max bid)',
                      { r: pct(b.holding?.rate ?? b.policy?.capital_rate ?? 0.18) })}</span>
                <span className="wf-v">{usd(-holding)}</span>
              </div>
            )}
            {holdUnknown && !carryInBid && (
              <div className="wf" style={{ opacity: 0.75 }}>
                <span className="wf-k">{t('holding cost (not in max bid)')}</span>
                <span className="wf-v" style={{ color: 'var(--s5)' }}>
                  {t('not estimated: no holding time is known')}</span>
              </div>
            )}
          </div>
        )}
        {atSale && res?.sale && res.champion ? (
          <p className="note" style={{ marginTop: 10 }}>
            {!res.sale.auction_date
              ? tp('The resale price is taken at the expected sale date, {date}: {days} days after the auction, the median auction-to-sale time of the {n} cars the company sold in the 12 months to {end}. The price engine prices at 6 months. Model: {name}.',
                   { date: res.sale.date, days: Math.round(res.sale.days),
                     n: res.sale.n.toLocaleString('en'), end: res.sale.window_end ?? '',
                     name: t(vpName(res.champion.approach)) })
              : res.sale.anchor?.basis === 'as_of'
              ? tp('The resale price is taken at the expected sale date, {date}: {days} days after {auction}, taken as the auction day because this car has no auction still ahead of its sale; {days} days is the median auction-to-sale time of the {n} cars the company sold in the 12 months to {end}. The price engine prices at 6 months. Model: {name}.',
                   { date: res.sale.date, days: Math.round(res.sale.days), auction: res.sale.auction_date,
                     n: res.sale.n.toLocaleString('en'), end: res.sale.window_end ?? '',
                     name: t(vpName(res.champion.approach)) })
              : tp('The resale price is taken at the expected sale date, {date}: {days} days after the car’s auction on {auction}, the median auction-to-sale time of the {n} cars the company sold in the 12 months to {end}. The price engine prices at 6 months. Model: {name}.',
                   { date: res.sale.date, days: Math.round(res.sale.days), auction: res.sale.auction_date,
                     n: res.sale.n.toLocaleString('en'), end: res.sale.window_end ?? '',
                     name: t(vpName(res.champion.approach)) })}
            {b.resale_at_arrival && (
              <>{' '}{tp('At arrival ({date}, {days} days after the auction) it would be {v}; shown for information only.',
                         { date: b.resale_at_arrival.date, days: Math.round(b.resale_at_arrival.days),
                           v: usd(b.resale_at_arrival.median) })}</>
            )}
          </p>
        ) : res?.arrival && res.champion && (
          <p className="note" style={{ marginTop: 10 }}>
            {tp('The resale price is taken at arrival, {days} days after the auction: the median for the {n} cars the company sold in the 12 months to {end}. Model: {name}.',
                { days: Math.round(res.arrival.days), n: res.arrival.n.toLocaleString('en'),
                  end: res.arrival.window_end, name: t(vpName(res.champion.approach)) })}
          </p>
        )}
        {b.policy && (
          <p className="note" style={{ marginTop: 6 }}>
            {tp('Margin {m} of resale is an assumption: the price engine’s spec gives no value, and the company’s realised gross margin is a median 30.3% before repair. The risk buffer is {k} of the gap to the lower quartile and repair carries a {c} contingency, both the price engine’s defaults.',
                { m: pct(b.policy.margin_pct), k: pct(b.policy.risk_factor),
                  c: usd(b.policy.repair_contingency ?? 0) })}
            {b.landed_destination && !b.landed_placeholder && (
              <>{' '}{b.landed_destination === 'all destinations'
                ? tp('Landed cost: the median of {n} records of every destination (too few bound for Georgia).',
                     { n: String(b.landed_records ?? 0) })
                : tp('Landed cost: the median of {n} records bound for Georgia.',
                     { n: String(b.landed_records ?? 0) })}</>
            )}
          </p>
        )}
        {b.assumptions && b.assumptions.length > 0 && (
          <ul className="caveats">{b.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
        )}
      </Card>

      <Card title="Is it worth it?"
            note="What is left after the auction price, getting it here and repairs, drawn from the ranges of the resale and auction forecasts.">
        {!d.ok ? (
          <div className="flag flag-warn">
            {t('Not enough to judge the deal: one of the resale and auction forecasts is missing.')}
          </div>
        ) : (
          <>
            <div className="verdict" style={{ paddingBottom: 6 }}>
              <div className="big" style={{ color: (d.profit_median ?? 0) < 0 ? 'var(--s5)' : undefined }}>
                {usd(d.profit_median)}
              </div>
              <div className="lab">
                {d.repair_known ? t('typical profit') : t('typical profit before the repair estimate')}
              </div>
            </div>
            {d.resale_basis === 'sale' && d.resale_at_sale ? (
              <div className="stat"><span className="k">
                {tp('sells for at the expected sale ({date})', { date: d.resale_at_sale.date })}</span>
                <span className="v">{usd(d.resale_at_sale.median)}</span></div>
            ) : (
              <div className="stat"><span className="k">{t('sells for when it arrives')}</span>
                <span className="v">{usd(d.resale_at_arrival?.median)}</span></div>
            )}
            <div className="stat"><span className="k">{t('expected auction price')}</span>
              <span className="v">{usd(d.auction?.median)}</span></div>
            {d.auction?.bid_floor != null && (
              <div className="stat"><span className="k">
                {d.auction.bid_kind === 'truth' ? t('its price after the sale, used as the auction price')
                  : t('bid already seen, the least the auction will take')}</span>
                <span className="v">{usd(d.auction.bid_floor)}</span></div>
            )}
            <div className="stat"><span className="k">{t('cost of getting it here')}</span>
              <span className="v">{usd(d.landed_cost)}</span></div>
            <div className="stat"><span className="k">{t('repairs')}</span>
              <span className="v">{d.repair == null ? t('not supplied') : usd(d.repair)}</span></div>
            {(d.repair_contingency ?? 0) > 0 && (
              <div className="stat"><span className="k">{t('repair contingency')}</span>
                <span className="v">{usd(d.repair_contingency)}</span></div>
            )}
            <div className="stat"><span className="k">{t('chance of any profit')}</span>
              <span className="v">{rough.length ? t('not reliable here') : pct(d.p_profit)}</span></div>
            <div className="stat"><span className="k">{t('profit, 8 in 10 between')}</span>
              <span className="v">{usd(d.profit_q10)} – {usd(d.profit_q90)}</span></div>
            <div className="stat"><span className="k">{t('average profit')}</span>
              <span className="v">{usd(d.expected_profit)}</span></div>
            {(d.holding_cost ?? 0) > 0 ? (
              <>
                <div className="stat"><span className="k">{t('holding cost (not in the price engine’s formula)')}</span>
                  <span className="v">{usd(d.holding_cost)}</span></div>
                <div className="stat"><span className="k">{t('typical profit after holding cost')}</span>
                  <span className="v">{usd(d.profit_median_after_holding)}</span></div>
              </>
            ) : d.holding && d.holding.months == null && (
              <div className="stat"><span className="k">{t('holding cost (not in the price engine’s formula)')}</span>
                <span className="v" style={{ color: 'var(--s5)' }}>
                  {t('not estimated - the profit is optimistic')}</span></div>
            )}
            {/* A rough deal prints its reasons inside the verdict, never a
                probability beside them: "91% chance of profit" next to "treat
                this as rough" is the exact pairing the copy rules forbid. */}
            <p className={'vp-verdict vp-' + d.verdict.code}>
              <Verdict r={r} />
            </p>
            <p className="note" style={{ marginTop: 8 }}>
              {t('The resale and auction prices are drawn as if independent. In fact a better car costs more and sells for more, so the real spread of profit is narrower and the true chance is further from even than shown.')}
            </p>
          </>
        )}
      </Card>
    </div>
  );
}

/** What each reason a deal is rough says, by its code. */
const ROUGH: Record<string, string> = {
  unit_unknown: 'a model the price engine does not know',
  no_sales: 'a model the company has never sold',
  no_mileage: 'an unknown mileage',
  landed_placeholder: 'a landed cost assumed at 22% of resale, with no record for this model',
};

/** The verdict, composed here so it can be translated with its numbers in place. */
function Verdict({ r }: { r: VinPrice }) {
  const t = useT();
  const tp = useTp();
  const d = r.deal!;
  const v = d.verdict;
  const m = usd(d.profit_median);
  const p = pct(d.p_profit);
  const rough = d.rough ?? [];
  // Rough: the chance of profit is not printed (it is not reliable here), and
  // the reasons it is rough take its place, worded by the ROUGH map.
  const head = rough.length > 0 ? (
    (v.code === 'needs_repair'
      ? tp('Before repairs this car typically makes {m}: repairs must cost less than that for it to pay.', { m })
      : v.code === 'profit'
      ? tp('Likely profitable: typical profit {m}.', { m })
      : v.code === 'marginal'
      ? tp('Marginal: typical profit {m}; the ranges overlap too much to call.', { m })
      : v.code === 'loss' && !d.repair_known
      ? tp('Even before repairs this car typically loses {m}.', { m: usd(-(d.profit_median ?? 0)) })
      : v.code === 'loss'
      ? tp('Likely to lose money: typical result {m}.', { m })
      : t('Not enough to judge the deal: one of the resale and auction forecasts is missing.'))
    + ' ' + tp('The chance of profit is not reliable here: this is a rough figure that rests on {why}.',
               { why: rough.map((x) => t(ROUGH[x.code] ?? x.text)).join('; ') })
  ) : v.code === 'needs_repair'
    ? tp('Before repairs this car typically makes {m} ({p} chance of any profit): repairs must cost less than that for it to pay more often than not.',
         { m, p })
    : v.code === 'profit'
    ? tp('Likely profitable: typical profit {m}, a {p} chance of making money if it is bought at the expected auction price.', { m, p })
    : v.code === 'marginal'
    ? tp('Marginal: typical profit {m} and a {p} chance of making money; the ranges overlap too much to call.', { m, p })
    : v.code === 'loss' && !d.repair_known
    ? tp('Even before repairs this car typically loses {m} ({p} chance of any profit).',
         { m: usd(-(d.profit_median ?? 0)), p })
    : v.code === 'loss'
    ? tp('Likely to lose money: typical result {m}, only a {p} chance of profit.', { m, p })
    : t('Not enough to judge the deal: one of the resale and auction forecasts is missing.');
  const a = d.auction;
  const bv = { v: usd(a?.bid_floor) };
  const bid = a?.bid_floor == null ? ''
    : ' ' + (a.bid_kind === 'truth'
      ? tp('This car’s auction price is already known: {v}, the last bid after its sale, and the deal uses it.', bv)
      : a.bid_kind === 'live'
      ? tp('A live bid of {v} was read before the sale, so the deal takes the auction price as at least that.', bv)
      : a.bid_kind === 'after_sale_not_truth'
      ? tp('A bid of {v} was read after the sale, so the deal takes the auction price as at least that.', bv)
      : tp('A bid of {v} has already been seen on this lot, so the deal takes the auction price as at least that.', bv));
  const mb = r.max_bid?.max_bid;
  const vars = { a: usd(a?.median), m: usd(mb) };
  const tail = !v.auction_vs_max_bid || mb == null ? ''
    : ' ' + (v.auction_vs_max_bid === 'above'
      ? tp('The auction is expected to clear at {a}, above the {m} maximum bid.', vars)
      : tp('The auction is expected to clear at {a}, below the {m} maximum bid.', vars));
  return <>{head}{bid}{tail}</>;
}

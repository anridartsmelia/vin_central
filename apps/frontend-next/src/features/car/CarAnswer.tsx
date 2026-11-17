import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { LEVEL_WORD } from '../../kit/explain/confidence';
import { useLevelWords } from '../../kit/explain/ConfidenceBadge';
import { useExplain, useRegisterNumbers, useRegisterScreens } from '../../kit/explain/context';
import type { ScreenDef } from '../../kit/explain/context';
import type { ReasonCode } from '../../kit/explain/types';
import Num from '../../kit/explain/Num';
import { chanceCount, date as fmtDate, months as fmtMonths, usd } from '../../kit/fmt';
import { useTx } from '../../kit/i18n';
import AnswerRow from '../../kit/ui/AnswerRow';
import Field from '../../kit/ui/Field';
import MoreDivider from '../../kit/ui/MoreDivider';
import NumberInput from '../../kit/ui/NumberInput';
import VerdictCard from '../../kit/ui/VerdictCard';
import type { VerdictTone } from '../../kit/ui/VerdictCard';
import { WarnBox } from '../../kit/ui/WarnBox';
import { TimeToSellSheetBody } from '../carmodel/index';
import type { BuyView } from './buyView';
import { CAR_NUMBERS, MAX_BID, ROOM_LEFT } from './numbers';
import type { CarNum } from './numbers';
import CompareSheet from './sheets/CompareSheet';
import FactsSheet from './sheets/FactsSheet';
import type { Policy } from './sheets/PolicyForm';
import { englishInKa, reasonText, statusText } from './words';
import { REPAIR_INPUT } from './carRoute';
import { useMethodName } from './methods';
import { StatMathSheet, TimeToSellMath, accuracyLine, fallbackText, methodLine, ttsLine } from './StatMath';
import { flagWords } from '../../ui/FlagList';
import './car.css';

export interface CarAnswerExtras {
  /** Inside the verdict card, under the reasons. */
  verdict?: ReactNode;
  /** More main rows, after "Is this the right car?" (Demand Lab: where the body type is heading). */
  rows?: ReactNode;
  /** More rows after the "more" divider (VIN Oracle: the pipeline sheet). */
  moreRows?: ReactNode;
  footer?: ReactNode;
  /** More screen sheets this answer can open (screen:<id>). */
  screens?: Record<string, ScreenDef>;
  /** Replaces the time-to-sell sheet body (VIN Oracle, whose API has no /api/duration). */
  timeToSell?: ReactNode;
}

/**
 * The bid answer for one car (spec 4.2), rendered from a BuyView. Shared by Demand Lab
 * (`#/car/vin/<VIN>`) and VIN Oracle, so both apps show the same figures and words.
 *
 * Import rule (VIN Oracle imports this through `@dl`): only `shared/`, `features/car/` and
 * `features/carmodel/index.ts`. No fetch: everything comes in through `view`; changes go out
 * through the callbacks, and the page re-prices.
 *
 * Above the fold: the verdict and at most 5 numbers (bid, resale, its range, time to sell,
 * profit). Everything else is one tap deeper.
 */
export default function CarAnswer({ view, onRepair, onPolicy, onCorrect, overrides, busy, extras, askRepair = true }: {
  view: BuyView;
  /** Show a repair field inside the verdict when no estimate was given (false: the page has its own). */
  askRepair?: boolean;
  /** A repair figure, or 'unknown' for "I don't know yet - show the price before repairs". */
  onRepair?: (v: number | 'unknown' | null) => void;
  onPolicy?: (p: Partial<Policy>) => void;
  /** Corrections from "Is this the right car?". Absent: the sheet shows the facts only. */
  onCorrect?: (o: Record<string, string>) => void;
  /** The corrections now in force, to prefill the form. */
  overrides?: Record<string, string>;
  /** A re-price is running: the answer stays, dimmed, with "Updating..." on the verdict. */
  busy?: boolean;
  extras?: CarAnswerExtras;
}) {
  const x = useTx();
  const ex = useExplain();
  const lw = useLevelWords();
  const name = useMethodName();
  const v = view;
  const ctl = useMemo(() => ({ onPolicy }), [onPolicy]);
  const data: CarNum = useMemo(() => ({ v, ctl }), [v, ctl]);
  useRegisterNumbers(CAR_NUMBERS, data);

  // Statistical mode (priceMode.ts): every row says which method made its figure and how it scored.
  const st = v.stat;
  const by = (figure: 'resale' | 'new' | 'auction') => (st ? methodLine(st.methods[figure], (a) => name(figure, a), x) : null);
  const withBy = (sub: ReactNode, line: string | null): ReactNode => (line
    ? <>{sub}{sub ? <br /> : null}<span className="car-stat-by">{line}</span></> : sub);

  const screens = useMemo<Record<string, ScreenDef>>(() => ({
    car_facts: { title: x.t('Is this the right car?'),
                 render: () => <FactsSheet v={v} onCorrect={onCorrect} overrides={overrides} /> },
    compare_methods: { title: x.t('Compare every method'), render: () => <CompareSheet v={v} /> },
    time_to_sell: { title: x.t('Time to sell'), render: () => (
      <div className="car-tts">
        <p className="car-tts-head">
          {v.timeToSell.months != null
            ? x.tp('On average {m} once it is on the lot, counting only the cars that do sell (about {d} days).',
                   { m: fmtMonths(v.timeToSell.months, x.tp), d: Math.round(v.timeToSell.months * 30.4) })
            : x.t('No time-to-sell estimate for this model.')}
        </p>
        {v.stat?.math.time_to_sell && (
          <section className="car-math-in-sheet" aria-label={x.t('Show the math')}>
            <h3 className="car-h3">{x.t('Show the math')}</h3>
            <TimeToSellMath m={v.stat.math.time_to_sell} />
          </section>
        )}
        {extras?.timeToSell ?? (v.car.unit
          ? <TimeToSellSheetBody unit={v.car.unit} months={v.timeToSell.months} />
          : <p>{x.t('This model is not in our model list, so there is no time-to-sell history for it.')}</p>)}
      </div>
    ) },
    ...(v.stat ? { stat_math: { title: x.t('Show the math'), render: () => <StatMathSheet v={v} /> } } : {}),
    ...(extras?.screens ?? {}),
  }), [v, x, onCorrect, overrides, extras?.screens, extras?.timeToSell]);
  useRegisterScreens(screens);

  // Polite announcement once per answer: "Priced. Bid up to $X, rough".
  const [said, setSaid] = useState('');
  const k = v.verdict.kind;
  const level = x.t(LEVEL_WORD[v.verdict.level]);
  const announce = k === 'bid' && v.verdict.maxBid != null
    ? x.tp('Priced. Bid up to {v}, {level}.', { v: usd(v.verdict.maxBid), level: level.toLowerCase() })
    : k === 'before_repairs' && v.verdict.beforeRepairs != null
    ? x.tp('Priced. Bid up to {v} before repairs.', { v: usd(v.verdict.beforeRepairs) })
    : k === 'need_repair' ? (REPAIR_INPUT ? x.t('Priced. Enter a repair estimate to get a bid.') : x.t('Priced. No bid limit could be worked out for this car.'))
    : x.t('Priced. No bid for this car.');
  useEffect(() => { if (!busy) setSaid(announce); }, [announce, busy]);

  // Warn only when a bid actually seen on the lot (live, or the final one after the sale) has
  // passed the limit; the auction forecast is not tested yet, so it never colours the verdict.
  const seen = v.verdict.current ?? (v.deal.bidKind === 'truth' || v.deal.bidKind === 'live' ? v.deal.bidFloor : null);
  const sold = v.deal.bidKind === 'truth';
  const tone: VerdictTone = k === 'bid' ? (seen != null && v.verdict.maxBid != null && seen > v.verdict.maxBid ? 'warn' : 'good')
    : k === 'no_bid' || k === 'unknown' ? 'bad' : 'neutral';
  const kicker = k === 'bid' ? x.t('Bid up to') : k === 'before_repairs' ? x.t('Bid up to, before repairs')
    : k === 'need_repair' ? x.t('Bid up to') : x.t('No bid');
  const value = k === 'bid'
    ? <Num value={v.verdict.maxBid} fmt="usd" explain={MAX_BID_HERO} data={data} size="hero" />
    : k === 'before_repairs'
    ? <Num value={v.verdict.beforeRepairs} fmt="usd" explain={MAX_BID_HERO} data={data} size="hero" />
    : <span className="car-verdict-word">{k === 'need_repair' ? (REPAIR_INPUT ? x.t('Enter a repair estimate to get a bid') : x.t('No bid limit could be worked out for this car.'))
        : k === 'no_bid' ? x.t('No bid makes money on this car') : x.t('This car could not be priced')}</span>;
  // VIN Oracle prints the live bid on its own line below, so the same bid is not said twice.
  const shownReasons = v.verdict.current != null
    ? v.verdict.reasons.filter((r) => !/^v\.(bid|sold)_(above|below)$/.test(r.code)) : v.verdict.reasons;
  const reasons = shownReasons.map((r, i) => (
    <span key={i}>{reasonText(r, x, v)}{englishInKa(r, x) && <span className="dl-english-only"> ({x.t('English')})</span>}</span>
  ));

  const sale = v.resale.sale;
  const r80 = sale?.ranges?.r80;
  const dl = v.deal;
  const profitSub = dl.chance != null
    ? x.tp('{n} in 100 chance of any profit', { n: chanceCount(dl.chance, x.tp) })
    : dl.ok ? (dl.rough.length ? x.t('Chance of profit: not given - this deal is rough')
                               : x.t('Chance of profit: not given - the auction price is not tested yet'))
    : undefined;
  const n = v.newPrice;
  const newWarn = n.extrapolated || (n.basis && n.basis !== 'model');
  const a = v.auction;
  const blocking = v.coverage?.covered === false;
  const advisory = v.statuses.filter((s) => !s.blocking);
  const pol = v.policy;

  return (
    <div className="car-answer">
      <p className="dl-sr" aria-live="polite">{said}</p>
      <VerdictCard kicker={kicker} value={value} level={v.verdict.level} reasons={reasons}
                   busy={busy} tone={tone} tourId="car.verdict"
                   extra={<>
                     {k === 'need_repair' && onRepair && askRepair && <RepairAsk onRepair={onRepair} />}
                     {v.verdict.current != null && (
                       <p className="car-live">
                         {sold ? x.tp('It sold at {c}.', { c: usd(v.verdict.current) })
                               : x.tp('Bidding stands at {c}.', { c: usd(v.verdict.current) })}{' '}
                         {v.verdict.room != null && !sold && <>{x.t('Room left')}{' '}
                           <Num value={v.verdict.room} fmt="usd_delta" explain={ROOM_LEFT} data={data} size="inline" /></>}
                       </p>
                     )}
                     <p className="car-howsure">
                       <button type="button" className="dl-link" data-tour="car.confidence"
                               onClick={(e) => ex.open('number:max_bid', e.currentTarget)}>
                         {x.tp('Why {level}? The reasons and the rule', { level: level.toLowerCase() })} ›
                       </button>
                     </p>
                     {st && (
                       <p className="car-stat-mode">
                         <span className="car-stat-badge">{x.t('Statistical mode')}</span>{' '}
                         {x.t('No machine learning in these figures.')}{' '}
                         <button type="button" className="dl-link" onClick={(e) => ex.open('screen:stat_math', e.currentTarget)}>
                           {x.t('Show the math')} ›
                         </button>
                       </p>
                     )}
                     {st && !st.resaleOk && (
                       <p>{x.t('Not enough data for a statistical resale price: the price formula refuses this car and the price regression has no model or make to go on.')}</p>
                     )}
                     {extras?.verdict}
                   </>}
                   action={k === 'bid' || k === 'before_repairs' || k === 'no_bid'
                     ? { label: x.t('How this bid is built'), onClick: () => ex.open('number:max_bid') }
                     : undefined} />

      {(blocking || advisory.length > 0 || v.warming || v.codeStale || st?.resaleRole === 'fallback') && (
        <div className="car-notes">
          {blocking && (
            <WarnBox title={x.t('Outside the price formula’s coverage')}>
              <p>{st
                ? (st.resaleRole === 'fallback'
                  ? x.tp('The price formula gives no number for this car. {why} The resale here is the price regression’s: the statistical fallback.',
                         { why: fallbackText(st.methods.resale?.fallback, x) })
                  : x.tp('The price formula gives no number for this car. {why}',
                         { why: fallbackText(st.methods.resale?.fallback, x) }))
                : x.tp('The price formula would give no number for this car ({code}). The figures here come from our own methods, which price it anyway.',
                       { code: v.coverage?.code ? flagWords([v.coverage.code], x.t) : '' })}</p>
            </WarnBox>
          )}
          {!blocking && st?.resaleRole === 'fallback' && (
            <WarnBox title={x.t('Priced by the statistical fallback')}>
              <p>{x.tp('The price formula gives no number for this car. {why} The resale here is the price regression’s: the statistical fallback.',
                       { why: fallbackText(st.methods.resale?.fallback, x) })}</p>
            </WarnBox>
          )}
          {advisory.length > 0 && (
            <WarnBox title={x.t('Price formula notes')}>
              <ul>{advisory.slice(0, 3).map((s) => <li key={s.code}>{statusText(s, x)}</li>)}</ul>
            </WarnBox>
          )}
          {v.warming && <WarnBox>{x.t('Some methods are still being fitted after a restart. Their figures may be missing; ask again in a few minutes.')}</WarnBox>}
          {v.codeStale && <WarnBox>{x.t('The server runs price code older than the files on disk; it needs a restart to load the current code.')}</WarnBox>}
        </div>
      )}

      <div className="car-rows">
        <AnswerRow label={x.t('Resale when it sells')} tourId="car.row"
                   value={sale ? usd(sale.median) : x.t('not available')}
                   sub={withBy(sale && r80 ? x.tp('8 in 10: {lo} - {hi} · around {date}',
                                                  { lo: usd(r80[0]), hi: usd(r80[1]), date: fmtDate(sale.date, x.lang) })
                     : st && !st.resaleOk ? x.t('not enough data for a statistical price') : v.resale.reason ?? undefined, by('resale'))}
                   level={sale ? v.resale.level : undefined} open="number:resale_sale" />
        <AnswerRow label={x.t('Time to sell')}
                   value={v.timeToSell.months != null ? fmtMonths(v.timeToSell.months, x.tp) : x.t('not estimated')}
                   sub={withBy(v.timeToSell.neverPct != null
                     ? x.tp('{n} in 100 cars like this never sell', { n: Math.round(v.timeToSell.neverPct) })
                     : x.t('average for the cars that sell, once on the lot'), st ? ttsLine(st, x) : null)}
                   open="screen:time_to_sell" />
        {dl.ok && (
          <AnswerRow label={x.t('Profit at the expected auction price')}
                     value={dl.typical != null ? usd(dl.typical) : x.t('not available')}
                     sub={withBy(profitSub, st ? accuracyLine(st.methods.deal?.accuracy, x) : null)}
                     level={dl.level} tone={(dl.typical ?? 0) < 0 ? 'warn' : 'normal'}
                     open="number:typical_profit" />
        )}
        <AnswerRow label={x.t('How the bid is built')} value=""
                   sub={withBy(x.t('resale, costs, your profit and the safety cushion'),
                               st ? accuracyLine(st.methods.max_bid?.accuracy, x) : null)}
                   open="number:max_bid" />
        {st && (
          <AnswerRow label={x.t('Show the math')} value=""
                     sub={x.t('every statistical figure on this page, with this car’s numbers')}
                     open="screen:stat_math" />
        )}
        <AnswerRow label={x.t('Is this the right car?')}
                   value=""
                   sub={x.tp('{a} facts from the auction listing, {b} filled in by us',
                             { a: v.car.counts.listing, b: v.car.counts.ours })}
                   open="screen:car_facts" />
        <p className="car-settings">
          {x.tp('Your settings: profit {m} · repair contingency {c} · safety cushion {k}',
                { m: pctWhole(pol.margin), c: usd(pol.contingency), k: pctWhole(pol.buffer) })}
          {onPolicy && <>{' '}
            <button type="button" className="dl-link" onClick={(e) => ex.open('number:max_bid', e.currentTarget)}>
              {x.t('Edit')}
            </button>
          </>}
        </p>
        {extras?.rows}

        <MoreDivider />

        <AnswerRow label={x.t('New price in Georgia')}
                   value={n.ok && n.median != null ? `≈${usd(n.median)}` : x.t('not available')}
                   sub={withBy(n.ok ? newPriceWhy(v, x, lw.reason)
                     : st ? x.t('not available in statistical mode') : n.reason ?? undefined, by('new'))}
                   level={n.ok ? n.level : undefined} tone={newWarn ? 'warn' : 'normal'} open="number:new_price" />
        <AnswerRow label={x.t('Auction price')}
                   value={a.ok && !a.provisional && a.median != null ? usd(a.median) : '—'}
                   sub={withBy(a.saleOver ? x.t('Sale is over - no live bid')
                     : st && !a.ok ? x.t('not available in statistical mode')
                     : a.provisional || a.level === 'untested'
                     ? x.t('Not tested yet - go by the current bid') : x.t(LEVEL_WORD[a.level]), by('auction'))}
                   level={a.ok ? a.level : undefined} tone={a.provisional ? 'warn' : 'normal'}
                   open="number:auction_price" />
        <AnswerRow label={x.t('Compare every method')} value="" open="screen:compare_methods" />
        {extras?.moreRows}
      </div>

      <footer className="car-foot">
        <p className="car-muted">
          {x.tp('Priced {d} · company sales to {s}', { d: fmtDate(v.asof.priced, x.lang), s: fmtDate(v.asof.data, x.lang) })}
        </p>
        {/* One link only: the report below has 'Copy permanent link' (the address with ?r=). */}
        {extras?.footer}
      </footer>
    </div>
  );
}

/** The bid in the verdict: the card prints the confidence word itself, so the Num does not. */
const MAX_BID_HERO = { ...MAX_BID, level: undefined };
const pctWhole = (f: number) => `${Math.round(f * 100)}%`;
const makeShort = (m: string | null) => (m ? m.charAt(0) + m.slice(1).toLowerCase() : '—');
// Latin only: toUpperCase() on Georgian gives Mtavruli capitals (Ტ), which Georgian prose never uses.
const cap1 = (s: string) => (/^[a-z]/.test(s) ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/**
 * The new-price row's sub-line: WHY it has its level, never the level word again (the badge
 * beside it already prints that). Priced from other models: says so, with the make. Priced
 * from this model but beyond any new listing of it: says that, with the count.
 */
function newPriceWhy(v: BuyView, x: ReturnType<typeof useTx>, reason: (r: ReasonCode) => string): string | undefined {
  const n = v.newPrice;
  if (n.basis && n.basis !== 'model') {
    return x.tp('{level} - estimated from other models. Make: {make}', { level: x.t(LEVEL_WORD[n.level]), make: makeShort(n.make) });
  }
  if (n.extrapolated) {
    return n.listings != null && n.listings > 0 && n.newListings === 0
      ? x.tp('No new car among the {n} listings of this model', { n: n.listings })
      : x.t('Estimated beyond the cars we have seen listed');
  }
  const first = n.confidence.reasons[0];
  return first ? cap1(reason(first)) : undefined;
}

/** The repair field inside the verdict when no estimate was given (spec 4.2). */
function RepairAsk({ onRepair }: { onRepair: (v: number | 'unknown' | null) => void }) {
  const x = useTx();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelector('input')?.focus(); }, []);
  return (
    <div className="car-repair-ask" ref={ref}>
      <Field label={x.t('Repair estimate, $')} tip={x.t('We never guess repairs: the bid comes off it dollar for dollar.')}
             hint={x.t('Press Enter to get the bid.')}>
        <NumberInput value={null} unit="$" min={0} max={100000} onChange={(n) => n != null && onRepair(n)} />
      </Field>
      <button type="button" className="dl-link" onClick={() => onRepair('unknown')}>
        {x.t('I don’t know yet - show the price before repairs')}
      </button>
    </div>
  );
}


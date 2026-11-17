import type { ReactNode } from 'react';
import { LEVEL_WORD, fixed } from '../../kit/explain/confidence';
import { SheetSection } from '../../kit/explain/Sheet';
import Trail from '../../kit/explain/Trail';
import type { MethodMention, NumberSpec, T, TrailStep } from '../../kit/explain/types';
import { chanceCount, count, date as fmtDate, months as fmtMonths, pct, usd } from '../../kit/fmt';
import { HatchedBox } from '../../kit/ui/WarnBox';
import type { BuyView, Ranges } from './buyView';
import PathChart from './sheets/PathChart';
import PolicyForm from './sheets/PolicyForm';
import { REPAIR_INPUT } from './carRoute';
import type { Policy } from './sheets/PolicyForm';
import { reasonText, statusText } from './words';
import { flagWords } from '../../ui/FlagList';
import { AcceptanceNote, DealMath, EngineMath, HedonicMath, MaxBidMath, SummaryMath } from './StatMath';

/**
 * Number sheets for the Car answer (spec 5.3), one NumberSpec per figure. Each is a pure
 * function of the answer already on screen: no fetch. The data is `CarNum`, the BuyView
 * plus the page's controls, so the bid sheet can carry its editable settings.
 *
 * Number ids (sheet refs `number:<id>`): max_bid, room_left, resale_sale (CANONICAL: the
 * resale at the expected sale date, the figure the bid uses), resale_arrival and
 * resale_today (path points), landed_cost, repair_contingency, margin, cushion,
 * holding_cost (its own line, NOT in the bid), typical_profit, chance_profit, new_price,
 * auction_price.
 *
 * Honesty rules enforced here (spec 5.3, 8.5): chance_profit is never printed when the deal
 * is rough; a holding cost with no holding time is "not estimated", never $0; a provisional
 * auction figure is never shown at row size.
 */
export interface CarControls {
  onPolicy?: (p: Partial<Policy>) => void;
}
export interface CarNum { v: BuyView; ctl?: CarControls }

const word = (x: T, l: BuyView['verdict']['level']) => x.t(LEVEL_WORD[l]);

/** Warnings that belong on every resale-based number: coverage, statuses, thin data. */
function resaleWarnings(v: BuyView, x: T): string[] {
  const out: string[] = [];
  if (v.coverage && v.coverage.covered === false) {
    out.push(x.tp('Outside the price formula’s coverage ({code}): the price formula would give no number for this car. Our own methods price it anyway.',
                  { code: v.coverage.code ? flagWords([v.coverage.code], x.t) : '' }));
  }
  for (const s of v.statuses) {
    if (s.blocking && v.coverage?.covered === false) continue;
    out.push(x.tp('Price formula note: {text}', { text: statusText(s, x) }));
  }
  if (v.resale.unit == null) out.push(x.t('This model is not in our model list, so it is priced from its make and age.'));
  else if (v.resale.unitSales === 0) out.push(x.t('The company has never sold this model, so this price is borrowed from other models.'));
  else if (v.resale.unitSales != null && v.resale.unitSales < 30) {
    out.push(x.tp('Only {n} company sales of this model to learn from.', { n: count(v.resale.unitSales) }));
  }
  for (const n of v.notes) out.push(reasonText(n, x, v));
  return out;
}

function testSentence(t: BuyView['resale']['tested'], x: T, what = 'forecasts of cars that already sold'): string | null {
  if (!t || t.n == null) return null;
  if (t.provisional) {
    return x.tp('Provisional test on {n} bids read while their sale was running: typical miss {m}; its 8-in-10 range caught {c} in 100.',
                { n: count(t.n), m: t.typicalMiss != null ? pct(t.typicalMiss) : '—',
                  c: t.coverage80 != null ? Math.round(t.coverage80 * 100) : '—' });
  }
  return x.tp('Tested on {n} {what}: typical miss {m}; its 8-in-10 range caught {c} in 100 (it should catch 80).',
              { n: count(t.n), what: x.t(what), m: t.typicalMiss != null ? pct(t.typicalMiss) : '—',
                c: t.coverage80 != null ? Math.round(t.coverage80 * 100) : '—' });
}

function rangeSentences(r: Ranges | null, x: T): string[] {
  if (!r) return [];
  return [x.tp('8 in 10 similar cars sold between {a} and {b}. 9 in 10: {c} - {d}. Half: {e} - {f}.',
               { a: usd(r.r80[0]), b: usd(r.r80[1]), c: usd(r.r90[0]), d: usd(r.r90[1]),
                 e: usd(r.r50[0]), f: usd(r.r50[1]) })];
}

const saleDate = (v: BuyView, x: T) => (v.resale.sale ? fmtDate(v.resale.sale.date, x.lang) : '');

// ---- resale ----------------------------------------------------------------------------------

export const RESALE_SALE: NumberSpec<CarNum> = {
  id: 'resale_sale', term: 'resale_at_sale',
  cards: ({ v }) => (v.resale.champion ? [v.resale.champion] : []),
  level: ({ v }) => v.resale.level,
  tip: ({ v }, x) => x.tp('What it should fetch in Rustavi when it sells, around {date} - the figure the bid uses - {level}',
                          { date: saleDate(v, x), level: word(x, v.resale.level) }),
  sheet: ({ v }, x) => {
    const s = v.resale.sale;
    const methods: MethodMention[] = [];
    if (v.resale.champion) methods.push({ id: v.resale.champion, role: 'made_by' });
    if (v.resale.nextBest) methods.push({ id: v.resale.nextBest.id, role: 'next_best', toldApart: v.resale.nextBest.toldApart });
    for (const r of v.methods.resale) {
      if (!r.chosen && r.atSale != null && ['engine', 'hedonic', 'gbm'].includes(r.approach)) {
        methods.push({ id: r.id, role: 'other', value: r.atSale });
      }
    }
    const f = v.resale.formula;
    const howSure = [...rangeSentences(s?.ranges ?? null, x)];
    const ts = testSentence(v.resale.tested, x);
    if (ts) howSure.push(ts);
    return {
      title: x.t('Resale when it sells'),
      value: s?.median ?? null, fmt: 'usd', date: s?.date ?? null,
      missing: 'not available',
      confidence: v.resale.confidence,
      what: s
        ? (s.anchor === 'as_of'
          ? x.tp('What a car like this should fetch in Rustavi on {date}, when it is expected to sell: {days} days after today, because this car has no auction still ahead.',
                 { date: fmtDate(s.date, x.lang), days: count(s.days) })
          : x.tp('What a car like this should fetch in Rustavi on {date}, when it is expected to sell: {days} days after its auction on {auction}.',
                 { date: fmtDate(s.date, x.lang), days: count(s.days), auction: fmtDate(s.auctionDate, x.lang) }))
        : x.t('The resale at the expected sale date is not available for this car.'),
      why: x.tp('Why this date: you pay at the auction and the money comes back when the car sells. {days} days is the middle auction-to-sale time of the {n} cars the company sold in the 12 months to {end}.',
                { days: count(s?.days ?? 0), n: count(s?.n ?? 0), end: fmtDate(s?.windowEnd, x.lang) }),
      figure: <>
        <PathChart v={v} />
        <ul className="car-points">
          {v.resale.today && <li>{x.tp('If it were sold today: about {v}. That is not what you will get.', { v: usd(v.resale.today.median) })}</li>}
          {v.resale.arrival && <li>{x.tp('On arrival in Rustavi, {date}: about {v}, for information only.',
                                        { date: fmtDate(v.resale.arrival.date, x.lang), v: usd(v.resale.arrival.median) })}</li>}
        </ul>
      </>,
      howSure,
      methods,
      data: v.resale.data ? [x.tp('Company sales in Rustavi, {a} to {b}: {n} sales; {u} of this model.',
                                  { a: fmtDate(v.resale.data.first, x.lang), b: fmtDate(v.resale.data.through, x.lang),
                                    n: count(v.resale.data.rows ?? 0), u: count(v.resale.unitSales ?? 0) })] : [],
      warnings: resaleWarnings(v, x),
      // Statistical mode: the working of the figure itself (the formula's steps, or the regression's
      // terms) replaces the "beside ours" note, because here the formula IS the figure.
      extra: v.stat ? (
        <SheetSection title={x.t('Show the math')}>
          {v.stat.math.resale?.kind === 'engine' && <EngineMath m={v.stat.math.resale} statuses={v.statuses} />}
          {v.stat.math.resale?.kind === 'hedonic' && (
            <HedonicMath m={v.stat.math.resale} statuses={v.statuses} fallback={v.stat.methods.resale?.fallback ?? null} />
          )}
          {!v.stat.math.resale && <p>{x.t('Not enough data: the price formula refuses this car and the price regression has no model or make to go on.')}</p>}
          <AcceptanceNote a={v.stat.methods.resale?.accuracy} />
        </SheetSection>
      ) : f ? (
        <SheetSection title={x.t('The price formula’s own figure')}>
          <p>{f.issued && f.central != null
            ? x.tp('The price formula alone says {v} at 6 months ({date}). It is shown beside ours; the bid does not use it.',
                   { v: usd(f.central), date: fmtDate(f.date, x.lang) })
            : x.tp('The price formula gives no number for this car ({code}). Ours prices it anyway.',
                   { code: flagWords(f.flags, x.t) || '—' })}</p>
        </SheetSection>
      ) : undefined,
      technical: [v.bid.resaleSource ?? '', ...(v.resale.tested?.crps != null ? [`CRPS ${usd(v.resale.tested.crps)} / car`] : [])].filter(Boolean),
    };
  },
};

export const RESALE_ARRIVAL: NumberSpec<CarNum> = {
  id: 'resale_arrival', term: 'resale_on_arrival',
  cards: ({ v }) => (v.resale.champion ? [v.resale.champion] : []),
  level: ({ v }) => v.resale.level,
  tip: (_d, x) => x.t('What it would fetch the day it lands in Rustavi - for information only'),
  sheet: ({ v }, x) => {
    const a = v.resale.arrival;
    return {
      title: x.t('Resale on arrival'), value: a?.median ?? null, fmt: 'usd', date: a?.date ?? null,
      confidence: v.resale.confidence,
      what: a ? x.tp('What a car like this would fetch in Rustavi on {date}, the day it lands ({days} days after the auction).',
                     { date: fmtDate(a.date, x.lang), days: count(a.days) })
              : x.t('The arrival date is not known for this car.'),
      why: x.tp('For information only. The car sells about {days} days after its auction, so the bid uses the resale then: {v}.',
                { days: count(v.resale.sale?.days ?? 0), v: v.resale.sale ? usd(v.resale.sale.median) : '—' }),
      howSure: a ? [x.tp('8 in 10: {lo} - {hi}', { lo: usd(a.lo), hi: usd(a.hi) })] : [],
      warnings: resaleWarnings(v, x),
    };
  },
};

export const RESALE_TODAY: NumberSpec<CarNum> = {
  id: 'resale_today', term: 'resale_today',
  cards: ({ v }) => (v.resale.champion ? [v.resale.champion] : []),
  level: ({ v }) => v.resale.level,
  tip: (_d, x) => x.t('What it would fetch if it were sold today - not what you will get'),
  sheet: ({ v }, x) => ({
    title: x.t('If sold today'), value: v.resale.today?.median ?? null, fmt: 'usd', date: v.resale.today?.date ?? null,
    confidence: v.resale.confidence,
    what: x.t('What a car like this would fetch in Rustavi if it were on sale today.'),
    why: x.t('You cannot sell it today: it has to be shipped, repaired and listed first. The bid uses the resale when it is expected to sell.'),
    howSure: v.resale.today ? [x.tp('8 in 10: {lo} - {hi}', { lo: usd(v.resale.today.lo), hi: usd(v.resale.today.hi) })] : [],
  }),
};

// ---- the bid and its parts ---------------------------------------------------------------------

export const LANDED: NumberSpec<CarNum> = {
  id: 'landed_cost', term: 'landed_cost',
  cards: () => ['maxbid'],
  level: ({ v }) => (v.bid.landedInfo.placeholder ? 'rough' : 'solid'),
  tip: (_d, x) => x.t('Shipping, customs and fees to get it to Rustavi, without the auction price'),
  sheet: ({ v }, x) => {
    const li = v.bid.landedInfo;
    return {
      title: x.t('Cost of getting it here'), value: v.bid.landed, fmt: 'usd',
      confidence: li.placeholder ? fixed('rough', ['landed_placeholder']) : fixed('solid'),
      what: li.placeholder
        ? x.t('We have no shipment records for this model, so it is a placeholder: 22% of the resale.')
        : li.allDestinations
        ? x.tp('The middle of {n} past shipments of this model to every destination (too few were bound for Georgia): total landed cost minus the auction price.',
               { n: count(li.records ?? 0) })
        : x.tp('The middle of {n} past shipments of this model bound for Georgia: total landed cost minus the auction price.',
               { n: count(li.records ?? 0) }),
      warnings: li.placeholder ? [x.t('A placeholder, not past shipments: the bid is rough.')] : [],
    };
  },
};

export const CONTINGENCY: NumberSpec<CarNum> = {
  id: 'repair_contingency', term: 'repair_contingency',
  cards: () => ['maxbid'],
  level: () => 'solid',
  tip: (_d, x) => x.t('Held back on top of your repair estimate, because repairs run over'),
  sheet: ({ v }, x) => ({
    title: x.t('Repair contingency'), value: v.bid.contingency, fmt: 'usd', confidence: fixed('solid'),
    what: x.tp('{v} on top of your repair estimate. It is the price formula’s working assumption; change it in the bid’s settings.',
               { v: usd(v.bid.contingency) }),
  }),
};

export const MARGIN: NumberSpec<CarNum> = {
  id: 'margin', term: 'margin',
  cards: () => ['maxbid'],
  level: () => 'solid',
  tip: (_d, x) => x.t('The profit you want to keep, as a share of the resale'),
  sheet: ({ v }, x) => ({
    title: x.t('Your profit'), value: v.bid.margin, fmt: 'usd', confidence: fixed('solid'),
    what: x.tp('{p} of the resale when it sells. An assumption you set: the price formula gives no value, and the company’s realised gross margin is a median 30.3% before repair.',
               { p: pct(v.policy.margin) }),
  }),
};

export const CUSHION: NumberSpec<CarNum> = {
  id: 'cushion', term: 'safety_cushion',
  cards: () => ['maxbid'],
  level: () => 'solid',
  tip: (_d, x) => x.t('Held back in case the car sells low'),
  sheet: ({ v }, x) => ({
    title: x.t('Safety cushion'), value: v.bid.cushion, fmt: 'usd', confidence: fixed('solid'),
    what: x.tp('{k} of the gap between the likely resale ({c}) and its low end ({q}): held back in case it sells low.',
               { k: pct(v.policy.buffer), c: v.bid.resale != null ? usd(v.bid.resale) : '—',
                 q: v.bid.resaleLow != null ? usd(v.bid.resaleLow) : '—' }),
    why: x.t('The low end is the price that 1 in 4 similar cars sold below. 100% is the price formula’s default.'),
  }),
};

export const HOLDING: NumberSpec<CarNum> = {
  id: 'holding_cost', term: 'carrying_cost',
  cards: () => ['maxbid', 'duration'],
  level: ({ v }) => (v.bid.holding?.unknown ? 'untested' : 'rough'),
  tip: (_d, x) => x.t('The cost of the money tied up from the auction to the sale - shown beside the bid, not taken off it'),
  sheet: ({ v }, x) => {
    const h = v.bid.holding;
    return {
      title: x.t('Holding cost'), value: h?.cost ?? null, fmt: 'usd',
      missing: 'not estimated: no holding time is known',
      confidence: h?.unknown ? fixed('untested', ['no_time_to_sell']) : fixed('rough', ['rough_reason']),
      what: h && !h.unknown && h.months != null
        ? x.tp('{r} a year on the resale for {m}, from the auction to the sale.', { r: pct(h.rate), m: fmtMonths(h.months, x.tp) })
        : x.t('No holding time is known for this car, so the cost of money is not estimated.'),
      why: h?.inBid
        ? x.t('Your settings take it off the bid.')
        : x.t('It is shown beside the bid and not taken off it, as in the price formula. Take it into account yourself.'),
      warnings: [x.t('The rate is an assumption with no cited source.')],
    };
  },
};

function bidTrail(d: CarNum, x: T): TrailStep[] {
  const { v } = d;
  const b = v.bid;
  const steps: TrailStep[] = [
    { label: 'Resale when it sells', term: 'resale_at_sale', value: b.resale, fmt: 'usd',
      note: v.resale.sale ? fmtDate(v.resale.sale.date, x.lang) : undefined,
      child: { spec: RESALE_SALE, data: d } },
    { label: 'Cost of getting it here', term: 'landed_cost', sign: '-', value: b.landed, fmt: 'usd',
      note: b.landedInfo.placeholder ? x.t('a placeholder: 22% of resale')
        : x.tp('middle of {n} past shipments', { n: count(b.landedInfo.records ?? 0) }),
      warn: b.landedInfo.placeholder, child: { spec: LANDED, data: d } },
    { label: 'Repairs (your estimate)', sign: '-', value: b.repair, fmt: 'usd',
      missing: v.repair.state === 'unknown' ? 'not known yet' : 'not entered - no bid without it' },
    { label: 'Repair contingency', term: 'repair_contingency', sign: '-', value: b.contingency, fmt: 'usd',
      child: { spec: CONTINGENCY, data: d } },
  ];
  if (b.carryInBid) {
    steps.push({ label: 'Cost of money while it sells', term: 'carrying_cost', sign: '-', value: b.carrying, fmt: 'usd',
                 missing: 'not estimated - the bid is optimistic', warn: b.carrying == null,
                 child: { spec: HOLDING, data: d } });
  }
  steps.push(
    { label: x.tp('Your profit, {p}', { p: pct(v.policy.margin) }), term: 'margin', sign: '-', value: b.margin,
      fmt: 'usd', child: { spec: MARGIN, data: d } },
    { label: 'Safety cushion', term: 'safety_cushion', sign: '-', value: b.cushion, fmt: 'usd',
      child: { spec: CUSHION, data: d } },
  );
  if (b.usable) steps.push({ label: 'Bid up to', sign: '=', value: v.verdict.maxBid, fmt: 'usd' });
  else if (v.verdict.beforeRepairs != null) {
    steps.push({ label: 'Before repairs', sign: '=', value: v.verdict.beforeRepairs, fmt: 'usd' });
  }
  return steps;
}

function holdingAside(d: CarNum, x: T): ReactNode {
  const h = d.v.bid.holding;
  if (!h || h.inBid) return null;
  const steps: TrailStep[] = [{
        label: 'Holding cost', term: 'carrying_cost', sign: '-', value: h.cost, fmt: 'usd',
        missing: 'not estimated: no holding time is known', warn: h.unknown,
        note: !h.unknown && h.months != null ? x.tp('{r} a year for {m}, auction to sale', { r: pct(h.rate), m: fmtMonths(h.months, x.tp) }) : undefined,
        child: { spec: HOLDING, data: d },
  }];
  return (
    <SheetSection title={x.t('Shown beside the bid, not taken off it')}>
      <Trail steps={steps} />
    </SheetSection>
  );
}

export const MAX_BID: NumberSpec<CarNum> = {
  id: 'max_bid', term: 'maximum_bid',
  cards: () => ['maxbid', 'deal'],
  level: ({ v }) => v.verdict.level,
  tip: ({ v }, x) => x.tp('The most to pay at the auction and still keep your profit - {level}', { level: word(x, v.verdict.level) }),
  sheet: (d, x) => {
    const { v } = d;
    const k = v.verdict.kind;
    const value = k === 'bid' ? v.verdict.maxBid : k === 'before_repairs' ? v.verdict.beforeRepairs : null;
    const warnings: string[] = [];
    for (const r of v.deal.rough) warnings.push(x.tp('Rough: rests on {why}.', { why: reasonText(r, x) }));
    if (v.bid.carryInBid && v.bid.holding?.unknown) warnings.push(x.t('The cost of money is not estimated, so the bid is optimistic.'));
    if (v.bid.landedInfo.placeholder) warnings.push(x.t('The cost of getting it here is a placeholder, so the bid is rough.'));
    // Only a bid actually seen on the lot is quoted: the auction forecast has no valid test yet.
    const seen = v.deal.bidKind === 'truth' || v.deal.bidKind === 'live' ? v.deal.bidFloor : null;
    if (seen != null && v.verdict.maxBid != null && seen > v.verdict.maxBid) {
      warnings.push(v.deal.bidKind === 'truth'
        ? x.tp('It sold at {a}, above this limit.', { a: usd(seen) })
        : x.tp('Bidding is already at {a}, above this limit.', { a: usd(seen) }));
    }
    warnings.push(...resaleWarnings(v, x));
    return {
      title: k === 'before_repairs' ? x.t('Bid before repairs') : x.t('Maximum bid'),
      value, fmt: 'usd',
      missing: k === 'need_repair' && REPAIR_INPUT ? 'no bid until a repair estimate is entered' : 'no bid',
      confidence: v.verdict.confidence,
      what: k === 'bid'
        ? x.tp('The most you can pay at the auction and still keep your {p} profit, if repairs cost {r}.',
               { p: pct(v.policy.margin), r: usd(v.repair.value ?? 0) })
        : k === 'before_repairs'
        ? x.t('The most you could pay before repairs. Every $1 of repair comes off it.')
        : k === 'need_repair'
        ? (REPAIR_INPUT ? x.t('There is no bid until you enter a repair estimate: we never guess repairs.') : x.t('No bid limit could be worked out for this car.'))
        : k === 'no_bid'
        ? x.t('No bid makes money on this car: the costs are more than it should resell for.')
        : x.t('There is no bid because the resale price could not be worked out.'),
      why: x.t('It starts from what the car should fetch when it is expected to sell, because that is when the money comes back.'),
      trail: bidTrail(d, x),
      settings: d.ctl?.onPolicy ? <PolicyForm policy={v.policy} onPolicy={d.ctl.onPolicy} /> : undefined,
      howSure: [x.t('The bid takes the weakest of its parts: the resale, the cost of getting it here and the deal’s inputs.')],
      methods: [
        ...(v.resale.champion ? [{ id: v.resale.champion, role: 'made_by' as const }] : []),
        { id: 'maxbid', role: 'made_by' as const },
      ],
      data: v.bid.landedInfo.records != null
        ? [x.tp('Company sales in Rustavi to {d}; {n} shipment records.', { d: fmtDate(v.asof.data, x.lang), n: count(v.bid.landedInfo.records) })]
        : [],
      warnings,
      extra: v.stat ? <>{holdingAside(d, x)}<SheetSection title={x.t('Show the math')}><MaxBidMath v={v} /></SheetSection></>
        : holdingAside(d, x),
      technical: v.bid.assumptions,
    };
  },
};

export const ROOM_LEFT: NumberSpec<CarNum> = {
  id: 'room_left', term: 'room_left',
  cards: () => ['maxbid'],
  level: ({ v }) => v.verdict.level,
  tip: (_d, x) => x.t('How far the bidding can still rise before it passes your maximum bid'),
  sheet: ({ v }, x) => ({
    title: x.t('Room left'), value: v.verdict.room ?? null, fmt: 'usd_delta', confidence: v.verdict.confidence,
    what: x.tp('Your maximum bid ({m}) minus where the bidding stands now ({c}).',
               { m: v.verdict.maxBid != null ? usd(v.verdict.maxBid) : '—', c: v.verdict.current != null ? usd(v.verdict.current) : '—' }),
    trail: [
      { label: 'Bid up to', value: v.verdict.maxBid, fmt: 'usd', child: { spec: MAX_BID, data: { v } } },
      { label: 'Bidding stands at', term: 'last_bid_seen', sign: '-', value: v.verdict.current ?? null, fmt: 'usd' },
      { label: 'Room left', sign: '=', value: v.verdict.room ?? null, fmt: 'usd_delta' },
    ],
  }),
};

// ---- the deal ------------------------------------------------------------------------------------

/* i18n:keys */
const BID_KIND: Record<string, string> = {
  truth: 'its price after the sale, which is known',
  live: 'at least the live bid already seen',
  after_sale_not_truth: 'at least the bid read after the sale',
  unknown: 'at least the bid already seen',
};
/* i18n:end */

export const CHANCE: NumberSpec<CarNum> = {
  id: 'chance_profit', term: 'chance_of_profit',
  cards: () => ['deal'],
  level: ({ v }) => v.deal.level,
  tip: (_d, x) => x.t('How many in 100 simulated sales make any profit at the expected auction price'),
  sheet: ({ v }, x) => ({
    title: x.t('Chance of any profit'), value: v.deal.chance, fmt: 'chance',
    missing: v.deal.rough.length ? 'not given - this deal is rough' : 'not given - the auction price is not tested yet',
    confidence: v.deal.confidence,
    what: x.tp('Of {n} simulated sales, the share that make any money if the car is bought at the expected auction price.',
               { n: count(v.deal.draws ?? 20000) }),
    howSure: [x.t('The resale and auction prices are drawn as if independent. A better car costs more and sells for more, so the real spread is narrower.')],
    warnings: v.deal.rough.map((r) => x.tp('Rough: rests on {why}.', { why: reasonText(r, x) })),
  }),
};

export const PROFIT: NumberSpec<CarNum> = {
  id: 'typical_profit', term: 'typical_profit',
  cards: () => ['deal'],
  level: ({ v }) => v.deal.level,
  tip: ({ v }, x) => x.tp('What is typically left if it is bought at the expected auction price - {level}', { level: word(x, v.deal.level) }),
  sheet: (d, x) => {
    const { v } = d;
    const dl = v.deal;
    const steps: TrailStep[] = [
      { label: 'Resale when it sells', term: 'resale_at_sale', value: v.resale.sale?.median ?? null, fmt: 'usd',
        child: { spec: RESALE_SALE, data: d } },
      { label: 'Auction price', sign: '-', value: dl.auctionPrice, fmt: 'usd',
        note: dl.bidKind ? x.t(BID_KIND[dl.bidKind] ?? BID_KIND.unknown) : x.t('the expected auction price'),
        child: { spec: AUCTION, data: d } },
      { label: 'Cost of getting it here', term: 'landed_cost', sign: '-', value: v.bid.landed, fmt: 'usd',
        child: { spec: LANDED, data: d } },
      { label: 'Repairs (your estimate)', sign: '-', value: v.repair.value, fmt: 'usd',
        missing: 'not entered: this is before repairs' },
      { label: 'Repair contingency', term: 'repair_contingency', sign: '-', value: v.bid.contingency, fmt: 'usd',
        child: { spec: CONTINGENCY, data: d } },
      { label: 'Typical profit', sign: '=', value: dl.typical, fmt: 'usd',
        note: x.tp('the middle of {n} simulated sales, so the lines do not add up exactly', { n: count(dl.draws ?? 20000) }) },
    ];
    const howSure: string[] = [];
    if (dl.q10 != null && dl.q90 != null) howSure.push(x.tp('8 in 10: {lo} - {hi}', { lo: usd(dl.q10), hi: usd(dl.q90) }));
    if (dl.chance != null) howSure.push(x.tp('{n} in 100 that it makes any profit.', { n: chanceCount(dl.chance, x.tp) }));
    else howSure.push(dl.rough.length ? x.t('Chance of profit: not given - this deal is rough.')
                                      : x.t('Chance of profit: not given - the auction price is not tested yet.'));
    if (dl.mean != null) howSure.push(x.tp('Average profit: {v}.', { v: usd(dl.mean) }));
    const extra = dl.afterHolding && dl.holdingCost != null ? (
      <SheetSection title={x.t('After the holding cost')}>
        <p>{x.tp('Take off the holding cost of {h} (not in the bid) and the typical profit is {v}.',
                 { h: usd(dl.holdingCost), v: dl.afterHolding.typical != null ? usd(dl.afterHolding.typical) : '—' })}</p>
      </SheetSection>
    ) : v.bid.holding?.unknown ? (
      <SheetSection title={x.t('After the holding cost')}>
        <p>{x.t('The holding cost is not estimated - the profit is optimistic.')}</p>
      </SheetSection>
    ) : undefined;
    const statExtra = v.stat ? <SheetSection title={x.t('Show the math')}><DealMath v={v} /></SheetSection> : null;
    return {
      title: x.t('Typical profit'), value: dl.typical, fmt: 'usd', confidence: dl.confidence,
      what: dl.repairKnown
        ? x.t('What is typically left if it is bought at the expected auction price, shipped, repaired and sold when it is expected to sell.')
        : x.t('What is typically left before repairs if it is bought at the expected auction price. Repairs come off this.'),
      trail: steps,
      howSure,
      methods: [...(v.resale.champion ? [{ id: v.resale.champion, role: 'made_by' as const }] : []),
                ...(v.auction.champion ? [{ id: v.auction.champion, role: 'other' as const }] : []),
                { id: 'deal', role: 'made_by' as const }],
      warnings: [
        ...dl.rough.map((r) => x.tp('Rough: rests on {why}.', { why: reasonText(r, x) })),
        ...(v.auction.provisional && dl.bidKind !== 'truth' ? [x.t('The auction price forecast is not tested yet.')] : []),
      ],
      extra: statExtra ? <>{extra}{statExtra}</> : extra,
      technical: dl.chanceRaw != null ? [`p_profit ${dl.chanceRaw}`] : [],
    };
  },
};

// ---- new price, auction price ---------------------------------------------------------------------

/* i18n:keys */
const BASIS: Record<string, string> = {
  series: 'myauto.ge has no listing of this exact model; priced from its class.',
  make: 'myauto.ge has no listing of this model; priced from other models of the make.',
  market: 'myauto.ge has no listing of this make; priced from the whole market.',
};
/* i18n:end */

export const NEW_PRICE: NumberSpec<CarNum> = {
  id: 'new_price', term: 'extrapolated',
  cards: ({ v }) => (v.newPrice.champion ? [v.newPrice.champion] : []),
  level: ({ v }) => v.newPrice.level,
  tip: ({ v }, x) => x.tp('The same model new in Georgia, from a private seller - {level}', { level: word(x, v.newPrice.level) }),
  sheet: ({ v }, x) => {
    const n = v.newPrice;
    const warnings: string[] = [];
    if (n.basis && n.basis !== 'model') warnings.push(x.t(BASIS[n.basis] ?? BASIS.market));
    if (n.extrapolated) {
      warnings.push(x.tp('Estimated from other models: we have no new listings of this model to compare with. Make: {make}.',
                         { make: makeLabel(n.make) }));
    }
    const howSure: string[] = [];
    if (n.ranges) howSure.push(x.tp('8 in 10: {lo} - {hi}', { lo: usd(n.ranges.r80[0]), hi: usd(n.ranges.r80[1]) }));
    if (n.testedNew?.n != null) {
      howSure.push(x.tp('That is wide because so few listings are new: {n} were tested at 0 km.', { n: count(n.testedNew.n) }));
    }
    const ts = testSentence(n.tested, x, 'listings it had not seen');
    if (ts) howSure.push(ts);
    return {
      title: x.t('New price in Georgia'), value: n.median, fmt: 'usd', confidence: n.confidence,
      what: x.tp('The same model at 0 km, model year {y}, customs cleared, from a private seller (no VAT).',
                 { y: n.year ?? '—' }),
      figure: n.dealer != null ? (
        <p>{x.tp('As a dealer would list it: {v}. The listings do not say whether a dealer’s price includes 18% VAT.',
                 { v: usd(n.dealer) })}</p>
      ) : undefined,
      howSure,
      methods: n.champion ? [{ id: n.champion, role: 'made_by' }] : [],
      data: n.data ? [x.tp('myauto.ge asking prices, {a} to {b}: {n} listings.',
                           { a: fmtDate(n.data.first, x.lang), b: fmtDate(n.data.through, x.lang), n: count(n.data.rows ?? 0) })] : [],
      warnings,
      extra: v.stat?.math.new ? <SheetSection title={x.t('Show the math')}><SummaryMath m={v.stat.math.new} /></SheetSection> : undefined,
    };
  },
};

function makeLabel(make: string | null): string {
  if (!make) return '—';
  return make.charAt(0) + make.slice(1).toLowerCase();
}

export const AUCTION: NumberSpec<CarNum> = {
  id: 'auction_price', term: 'proxy_auction_price',
  cards: ({ v }) => (v.auction.champion ? [v.auction.champion] : []),
  level: ({ v }) => v.auction.level,
  tip: (_d, x) => x.t('What it should cost to win at the US auction - not tested yet, go by the current bid'),
  sheet: ({ v }, x) => {
    const a = v.auction;
    const cur = a.current;
    return {
      title: x.t('Auction price'),
      // A provisional figure is never shown at headline size (spec 4.2): it lives in the hatched box.
      value: a.provisional ? null : a.median, fmt: 'usd',
      missing: 'not reliable yet',
      confidence: a.confidence,
      what: x.t('What it should cost to win this car at the US auction, learned from Copart bids read after the sale.'),
      figure: a.provisional && a.median != null ? (
        <HatchedBox label={x.t('Not tested yet')}>
          <p><b>{x.tp('≈ {v} - not reliable yet', { v: usd(a.median) })}</b></p>
          <p>{x.tp('Our test so far used bids read while the sale was running ({n} bids), not final prices. On that test the typical miss was {m}. Go by the current bid.',
                   { n: count(a.scored ?? 0), m: a.tested?.typicalMiss != null ? pct(a.tested.typicalMiss) : '—' })}</p>
        </HatchedBox>
      ) : undefined,
      howSure: a.provisional ? [] : [testSentence(a.tested, x) ?? ''].filter(Boolean),
      methods: a.champion ? [{ id: a.champion, role: 'made_by' }] : [],
      data: [
        ...(a.learnedFrom != null ? [x.tp('Learned from {n} cars in one sale slot. The last bid seen stands in for the final price.', { n: count(a.learnedFrom) })] : []),
        ...(a.variant === 'retail' && a.retailEstimate != null
          ? [x.tp('Reads Copart’s retail estimate for this lot: {v}.', { v: usd(a.retailEstimate) })]
          : [x.t('No Copart retail estimate for this car.')]),
      ],
      warnings: [
        ...(cur ? [cur.kind === 'truth'
          ? x.tp('This car’s auction price is already known: {v}. The auction methods learned from it, so this is not a test of them.', { v: usd(cur.value) })
          : cur.kind === 'live'
          ? x.tp('A live bid of {v} was seen before the sale; live bids end below the final price.', { v: usd(cur.value) })
          : x.tp('A bid of {v} has already been seen on this lot.', { v: usd(cur.value) })] : []),
      ],
      extra: v.stat?.math.auction ? <SheetSection title={x.t('Show the math')}><SummaryMath m={v.stat.math.auction} /></SheetSection> : undefined,
    };
  },
};

/** Every spec this page can open, for useRegisterNumbers. */
export const CAR_NUMBERS = {
  MAX_BID, ROOM_LEFT, RESALE_SALE, RESALE_ARRIVAL, RESALE_TODAY, LANDED, CONTINGENCY, MARGIN, CUSHION,
  HOLDING, PROFIT, CHANCE, NEW_PRICE, AUCTION,
};

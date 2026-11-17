import type { ReactNode } from 'react';
import { useTx } from '../../kit/i18n';
import {
  AcceptanceNote, DealLines, EngineMath, Formula, HedonicMath, MaxBidLines, SummaryMath, TimeToSellMath, accuracyLine, methodLine,
} from '../car/StatMath';
import { useMethodName } from '../car/methods';
import { STAT_FAMILIES } from '../car/priceMode';
import type { ModuleId, Report, ReportSummary } from './types';
import { Band, BidLimit, Methods, Mod, Profit, TimeToSell, Verdict } from './ReportDocument';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Statistical mode in the full report (features/car/priceMode.ts). Each price module stores its statistical counterpart beside
 * its default figure (backend reports/report-runner.ts: statTarget, statBid, statVerdict, statTimeToSell, statDeal), in the
 * default figure's shape plus who made it (`method`) and its working (`math`). So this draws them with the report's own parts
 * and the Car page's "Show the math" pieces. It never mixes the modes: a part with no statistical figure says so and never
 * falls back to the default one.
 */

/** The stored statistical part of one module: undefined when the report predates them, null when the lab sent none. */
export function statPart(rep: Report, id: ModuleId): any | null | undefined {
  const r = rep.results[id] as any;
  if (!r || typeof r !== 'object' || !('statistical' in r)) return undefined;
  return r.statistical ?? null;
}

const usable = (p: any): boolean => !!p && p.ok === true && (p.family == null || STAT_FAMILIES.includes(p.family));

/** The summary's price figures from the statistical parts; the rest (dealers, AI, dates) is not a price and is kept. */
export function statSummary(rep: Report): ReportSummary | null {
  const s = rep.summary;
  if (!s) return null;
  const v = statPart(rep, 'price.verdict');
  const b = statPart(rep, 'price.bid_limit');
  const r = statPart(rep, 'price.resale');
  const m = statPart(rep, 'price.time_to_sell');
  return {
    ...s,
    verdict: usable(v) ? { code: v.verdict?.call ?? null, label_key: v.verdict?.headline_code ?? null } : null,
    bid_limit: usable(b) ? { usd: b.max_bid ?? null, usable: b.usable, before_repair: b.before_repair ?? null, repair_usd: b.repair_usd ?? null } : null,
    resale: usable(r) ? { p50: r.p50, p10: r.p10, p90: r.p90, currency: 'USD', expected_sale_date: r.expected_sale_date ?? null } : null,
    time_to_sell: usable(m) ? { months: m.months } : null,
  };
}

/** The lab's own sentence (English); marked for a Georgian reader when no translation exists. */
function Eng({ text }: { text: string }) {
  const x = useTx();
  const s = x.t(text);
  const english = x.lang === 'ka' && s === text;
  return <span lang={english ? 'en' : x.lang}>{s}{english && <span className="dl-english-only"> ({x.t('English')})</span>}</span>;
}

/** One module's statistical figure, or why there is none. */
function Stat({ p, children }: { p: any; children: (p: any) => ReactNode }) {
  const x = useTx();
  if (p === undefined) {
    return <p className="rp-stateline rp-stateline--warn">{x.t('This report was made before statistical figures were kept with it. Run it again to see them.')}</p>;
  }
  if (!usable(p)) {
    const why = typeof p?.reason === 'string' && p.reason ? p.reason : null;
    return <p className="rp-stateline rp-stateline--warn">{x.t('No statistical figure for this part.')}{why && <> <Eng text={why} /></>}</p>;
  }
  return <>{children(p)}</>;
}

function By({ line }: { line: string | null }) {
  return line ? <p className="car-stat-by">{line}</p> : null;
}

function Working({ children }: { children: ReactNode }) {
  const x = useTx();
  return <details className="rp-more"><summary>{x.t('Show the math')}</summary>{children}</details>;
}

/** The price section's modules in statistical mode (the section itself is ReportDocument's). */
export default function StatPrice({ rep }: { rep: Report }) {
  const x = useTx();
  const name = useMethodName();
  const by = (p: any, target: string) => methodLine(p.method, (a) => name(target, a), x);
  const summaryOf = (p: any) => (p.math?.kind === 'summary' ? <SummaryMath m={p.math} /> : <Formula lines={p.method?.formula} />);
  return (
    <>
      <p className="rp-banner" role="note">
        {x.t('Statistical mode: every price figure in this part comes from statistical methods, with no machine learning. Each one shows the method that made it and its working.')}
      </p>
      <Mod rep={rep} id="price.verdict">
        <Stat p={statPart(rep, 'price.verdict')}>{(p) => <Verdict r={p.verdict} />}</Stat>
      </Mod>
      <Mod rep={rep} id="price.bid_limit">
        <Stat p={statPart(rep, 'price.bid_limit')}>{(p) => (
          <>
            <BidLimit r={p} />
            <By line={accuracyLine(p.method?.accuracy, x)} />
            <Working><MaxBidLines m={p.math} /></Working>
          </>
        )}</Stat>
      </Mod>
      <Mod rep={rep} id="price.resale">
        <Stat p={statPart(rep, 'price.resale')}>{(p) => (
          <>
            <Band r={p} what={x.t('Resale when it sells')} sale />
            <By line={by(p, 'resale')} />
            <Working>
              {p.math?.kind === 'engine' && <EngineMath m={p.math} statuses={p.statuses} />}
              {p.math?.kind === 'hedonic' && <HedonicMath m={p.math} statuses={p.statuses} fallback={p.method?.fallback ?? null} />}
              <AcceptanceNote a={p.method?.accuracy} />
            </Working>
          </>
        )}</Stat>
      </Mod>
      <Mod rep={rep} id="price.new">
        <Stat p={statPart(rep, 'price.new')}>{(p) => (
          <>
            <Band r={p} what={x.t('New price in Georgia')} thin />
            <By line={by(p, 'new')} />
            <Working>{summaryOf(p)}</Working>
          </>
        )}</Stat>
      </Mod>
      <Mod rep={rep} id="price.auction">
        <Stat p={statPart(rep, 'price.auction')}>{(p) => (
          <>
            <Band r={p} what={x.t('Expected auction price')} />
            <By line={by(p, 'auction')} />
            <Working>{summaryOf(p)}</Working>
          </>
        )}</Stat>
      </Mod>
      <Mod rep={rep} id="price.time_to_sell">
        <Stat p={statPart(rep, 'price.time_to_sell')}>{(p) => (
          <>
            {/* the model's sale chances (lab.duration) are the hazard method's too: kept from the default part */}
            <TimeToSell r={{ ...p, duration: (rep.results['price.time_to_sell'] as any)?.duration ?? null }} />
            <By line={x.tp('Made by: {method}', { method: x.t('the hazard method (statistical)') })} />
            <Working>
              <Formula lines={p.method?.formula} />
              {p.math && <TimeToSellMath m={p.math} />}
            </Working>
          </>
        )}</Stat>
      </Mod>
      <Mod rep={rep} id="price.profit">
        <Stat p={statPart(rep, 'price.profit')}>{(p) => (
          <>
            <Profit r={p} />
            <By line={accuracyLine(p.method?.accuracy, x)} />
            <Working><DealLines m={p.math} /></Working>
          </>
        )}</Stat>
      </Mod>
      <Mod rep={rep} id="price.methods" bare><Methods r={rep.results['price.methods']} /></Mod>
    </>
  );
}

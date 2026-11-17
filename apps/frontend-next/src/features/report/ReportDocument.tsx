import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { useLang, useT, useTp, useTx } from '../../kit/i18n';
import type { Lang } from '../../kit/i18n';
import { verdictLine } from './verdictWords';
import { offHere, useCollectStatus } from './collectStatus';
import { date as fmtDate, dateTime, pct, usd, count, carName } from '../../kit/fmt';
import { segmentLabel } from '../../lib/words';
import { ATTR_LABEL, NHTSA_HIDDEN, NHTSA_LABEL, fieldLabel } from './fieldNames';
import { InfoTip } from '../../kit/explain';
import { damageWords, titleWords } from '../../kit/auction';
import type { Words } from '../../kit/auction';
import { MODULE_BY_ID, MODULES, MODULE_STATUS_LABEL, VERDICT_LABEL, effStatus, moduleTone, reasonText, sourceLabel } from './catalog';
import { REPAIR_INPUT } from '../car/carRoute';
import { useAuth } from '../../auth';
import type { ModuleId, ModuleState, Report } from './types';
import { cents, daysBetween } from './words';
import ExecSummary from './ExecSummary';
import StatPrice from './StatPrice';
import { Section as KitSection, RemoteImg, LangText, langPair } from '../../kit/ui';
import type { SectionStatus } from '../../kit/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * The report document (vin-report.md section 4): the executive summary, then the fixed sections
 * 1 Vehicle, 2 Auction history, 3 Collected reports, 4 Price and bid, 5 Market, 6 Dealers, 7 AI,
 * 8 Sources and dates. Only ticked modules render; a section with none is omitted; a module that is
 * not `done` shows its state line instead of numbers. Every number carries its source and data date
 * (D13); auction price, profit, dealer lots and an unvalidated verdict carry "Not validated".
 */
export default function ReportDocument({ rep, embedded, statistical }: {
  rep: Report; embedded?: boolean;
  /**
   * Statistical mode (features/car/priceMode.ts), on the Car page or the report's own page: the price
   * section and the summary's price figures are the statistical ones stored with each price part
   * (StatPrice.tsx), never the default answer's. Every other section is unchanged.
   */
  statistical?: boolean;
}) {
  serverHidesDealerNames = rep.print_hide_dealer_names === true;
  usePrintOpensFolds();
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  const has = (id: ModuleId) => !!rep.modules[id];
  const anyOf = (...ids: ModuleId[]) => ids.some(has);
  let n = 0;
  const num = () => ++n;
  const FACTS: ModuleId[] = ['facts.vehicle', 'facts.nhtsa', 'facts.history', 'collect.apiauctions', 'collect.carfax', 'collect.autohelperbot'];
  const PRICE: ModuleId[] = ['price.verdict', 'price.bid_limit', 'price.resale', 'price.new', 'price.auction', 'price.time_to_sell', 'price.profit', 'price.methods'];
  const MARKET: ModuleId[] = ['market.forward', 'market.trend', 'market.signals', 'market.listings'];
  const DEALERS: ModuleId[] = ['dealers.buyers', 'dealers.lots'];

  const vehicle = (
    <>
      <Mod rep={rep} id="facts.vehicle"><VehicleFacts r={rep.results['facts.vehicle']} /></Mod>
      {embedded && rep.modules['facts.nhtsa']?.status === 'done' ? (
        <details className="rp-more car-rp-fold">
          <summary>{t('NHTSA decode')}</summary>
          <Mod rep={rep} id="facts.nhtsa"><NhtsaFacts r={rep.results['facts.nhtsa']} /></Mod>
        </details>
      ) : <Mod rep={rep} id="facts.nhtsa"><NhtsaFacts r={rep.results['facts.nhtsa']} /></Mod>}
    </>
  );
  const history = <Mod rep={rep} id="facts.history" bare><History r={rep.results['facts.history']} /></Mod>;
  const collected = (
    <>
      <Mod rep={rep} id="collect.apiauctions"><Collected r={rep.results['collect.apiauctions']} /></Mod>
      <Mod rep={rep} id="collect.carfax"><Collected r={rep.results['collect.carfax']} pdf /></Mod>
      <Mod rep={rep} id="collect.autohelperbot"><Collected r={rep.results['collect.autohelperbot']} /></Mod>
    </>
  );

  return (
    <article className={'rp-doc' + (embedded ? ' rp-doc--embedded' : '')} aria-label={t('Full report')}>
      {rep.snapshot_mixed && (
        <p className="rp-banner rp-banner--warn" role="note">{t('Numbers come from two data snapshots: the data was refreshed while this report ran.')}</p>
      )}
      {/* On the Car page the verdict hero above is the summary on screen; the paper copy keeps section 0, in the reader's mode. */}
      {embedded ? <div className="rp-print-block"><ExecSummary rep={rep} statistical={statistical} /></div> : <ExecSummary rep={rep} statistical={statistical} />}

      {embedded ? (
        anyOf(...FACTS) && (
          <Section n={num()} title={t('Facts and history')} rep={rep} ids={FACTS} id="car-sec-facts">
            {vehicle}{history}{collected}
          </Section>
        )
      ) : (
        <>
          {anyOf('facts.vehicle', 'facts.nhtsa') && <Section n={num()} title={t('Vehicle')}>{vehicle}</Section>}
          {has('facts.history') && <Section n={num()} title={t('Auction history and photos')}>{history}</Section>}
          {anyOf('collect.apiauctions', 'collect.carfax', 'collect.autohelperbot') && (
            <Section n={num()} title={t('Collected reports')}>{collected}</Section>
          )}
        </>
      )}
      {anyOf(...PRICE) && statistical && (
        <Section n={num()} title={embedded ? t('Price and methods') : t('Price and bid')} rep={embedded ? rep : undefined} ids={PRICE} id="car-sec-price">
          <StatPrice rep={rep} />
        </Section>
      )}
      {anyOf(...PRICE) && !statistical && (
        <Section n={num()} title={embedded ? t('Price and methods') : t('Price and bid')} rep={embedded ? rep : undefined} ids={PRICE} id="car-sec-price">
          <Mod rep={rep} id="price.verdict"><Verdict r={rep.results['price.verdict']} /></Mod>
          <Mod rep={rep} id="price.bid_limit"><BidLimit r={rep.results['price.bid_limit']} /></Mod>
          <Mod rep={rep} id="price.resale"><Band r={rep.results['price.resale']} what={t('Resale when it sells')} sale /></Mod>
          <Mod rep={rep} id="price.new"><Band r={rep.results['price.new']} what={t('New price in Georgia')} thin /></Mod>
          <Mod rep={rep} id="price.auction"><Band r={rep.results['price.auction']} what={t('Expected auction price')} /></Mod>
          <Mod rep={rep} id="price.time_to_sell"><TimeToSell r={rep.results['price.time_to_sell']} /></Mod>
          <Mod rep={rep} id="price.profit"><Profit r={rep.results['price.profit']} /></Mod>
          <Mod rep={rep} id="price.methods" bare><Methods r={rep.results['price.methods']} /></Mod>
        </Section>
      )}
      {anyOf(...MARKET) && (
        <Section n={num()} title={t('Market')} rep={embedded ? rep : undefined} ids={MARKET} id="car-sec-market">
          <Mod rep={rep} id="market.forward"><Forward r={rep.results['market.forward']} /></Mod>
          <Mod rep={rep} id="market.trend"><Trend r={rep.results['market.trend']} /></Mod>
          <Mod rep={rep} id="market.signals"><Signals r={rep.results['market.signals']} /></Mod>
          <Mod rep={rep} id="market.listings"><Listings r={rep.results['market.listings']} /></Mod>
        </Section>
      )}
      {anyOf(...DEALERS) && (
        <Section n={num()} title={embedded ? t('Dealers likely to buy it') : t('Dealers')} rep={embedded ? rep : undefined} ids={DEALERS} id="car-sec-dealers">
          <Mod rep={rep} id="dealers.buyers" bare><Buyers r={rep.results['dealers.buyers']} /></Mod>
          <Mod rep={rep} id="dealers.lots" bare><Lots r={rep.results['dealers.lots']} /></Mod>
        </Section>
      )}
      {has('ai.guarantee') && (
        <Section n={num()} title={t('AI guarantee decision')} rep={embedded ? rep : undefined} ids={['ai.guarantee']} id="car-sec-ai">
          <Mod rep={rep} id="ai.guarantee"><Ai r={rep.results['ai.guarantee']} vin={rep.vin} /></Mod>
        </Section>
      )}
      <Section n={num()} title={t('Sources and dates')} rep={embedded ? rep : undefined} ids={Object.keys(rep.modules) as ModuleId[]} id="car-sec-sources">
        <SourcesTable rep={rep} />
      </Section>

      <footer className="rp-printfoot">
        {tp('VIN {vin} · report {id} · data as of {date} · printed {now}', {
          vin: rep.vin, id: rep.id, date: fmtDate(rep.as_of, lang), now: dateTime(new Date().toISOString(), lang),
        })}
      </footer>
    </article>
  );
}

/** A section's own state from its modules: live while any runs, then ready / with gaps / not available. */
function sectionState(rep: Report, ids: ModuleId[], t: (s: string) => string): { tone: 'good' | 'warn' | 'bad' | 'live' | 'off'; done: number; all: number; date: string | null; sources: string[] } {
  const present = ids.filter((i) => !!rep.modules[i]);
  const ss = present.map((i) => ({ ...rep.modules[i]!, status: effStatus(rep.modules[i])! }));
  const done = ss.filter((s) => s.status !== 'queued' && s.status !== 'running').length;
  const dates = ss.map((s) => s.data_date).filter((d): d is string => !!d).sort();
  const sources = [...new Set(present.map((i) => sourceLabel(i, rep.modules[i]!.source, t)).filter((x): x is string => !!x))];
  const date = dates.length ? dates[dates.length - 1] : null;
  if (done < ss.length) return { tone: 'live', done, all: ss.length, date, sources };
  if (ss.every((s) => s.status === 'done')) return { tone: 'good', done, all: ss.length, date, sources };
  if (ss.some((s) => s.status === 'done')) return { tone: 'warn', done, all: ss.length, date, sources };
  if (ss.some((s) => s.status === 'failed')) return { tone: 'bad', done, all: ss.length, date, sources };
  return { tone: 'off', done, all: ss.length, date, sources };
}

function Section({ n, title, children, rep, ids, id }: {
  n: number; title: string; children: ReactNode; rep?: Report; ids?: ModuleId[]; id?: string;
}) {
  const t = useT();
  const tp = useTp();
  const st = rep && ids ? sectionState(rep, ids, t) : null;
  if (st) {
    // On the Car page each part is a kit Section: its own status, progress, data date and source.
    const status: SectionStatus = st.tone === 'live' ? 'live' : st.tone === 'bad' ? 'error' : st.tone === 'off' ? 'empty' : 'ready';
    return (
      <KitSection id={id} title={title} status={status} dataDate={st.date}
                  sub={st.tone === 'live' ? tp('{done} of {all} parts ready', { done: st.done, all: st.all })
                    : st.tone === 'warn' ? t('Ready, with gaps: some parts have nothing to show.') : undefined}
                  source={st.sources.length ? st.sources.slice(0, 3).join(', ') : undefined}>
        <div className="rp-sec rp-sec--inkit">{children}</div>
      </KitSection>
    );
  }
  return (
    <section className="rp-sec" id={id}>
      <h2><span className="rp-sec-n">{n}</span>{title}</h2>
      {children}
    </section>
  );
}

/** One module's block: its heading, source and date line, and either its numbers or its state. */
export function Mod({ rep, id, children, bare }: { rep: Report; id: ModuleId; children: ReactNode; bare?: boolean }) {
  const t = useT();
  const tp = useTp();
  const s0 = rep.modules[id];
  if (!s0) return null;
  const st = useCollectStatus();
  // A paid part skipped for want of recent data cannot be ticked when its source is not set up here: say that instead.
  const off = s0.status === 'skipped' && s0.reason === 'no_recent_data' && offHere(id, st);
  const s: ModuleState = { ...s0, status: effStatus(s0)!, reason: off ? 'not_configured' : s0.reason };
  const m = MODULE_BY_ID[id];
  const nv = m.notValidated || s.validation === 'not_validated';
  return (
    <div className={'rp-mod' + (bare ? ' rp-mod--bare' : '')}>
      <h3 className="rp-mod-h">
        {t(m.label)}
        {m.term && <InfoTip label={t(m.label)} termId={m.term} />}
        {nv && s.status === 'done' && <NotValidated />}
      </h3>
      {s.status === 'done' && rep.results[id] != null ? children : <StateLine s={s} />}
      <SourceLine s={s} id={id} reuseDays={m.reuseDays} />
      {s.status === 'done' && rep.results[id] == null && <p className="rp-meta">{tp('{part}: nothing to show.', { part: t(m.label) })}</p>}
    </div>
  );
}

export function NotValidated() {
  const t = useT();
  return (
    <span className="rp-nv">
      {t('Not validated')}
      <InfoTip label={t('Not validated')} text={t('This number rests on the auction price model, which has no valid test yet. Use it as a rough guide only.')} />
    </span>
  );
}

function StateLine({ s }: { s: ModuleState }) {
  const t = useT();
  const tp = useTp();
  const dep = s.reason?.startsWith('dependency:') ? MODULE_BY_ID[s.reason.slice(11)] : null;
  const why = dep ? tp('Needs “{part}”, which did not finish.', { part: t(dep.label) }) : reasonText(s.reason, t);
  return (
    <p className={`rp-stateline rp-stateline--${moduleTone(s.status)}`}>
      <strong>{t(MODULE_STATUS_LABEL[s.status])}</strong>{why ? <> · {why}</> : null}
    </p>
  );
}

function SourceLine({ s, id, reuseDays }: { s: ModuleState; id: string; reuseDays?: number }) {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  const src = sourceLabel(id, s.source, t);
  if (!src && !s.data_date) return null;
  const old = s.stale || (s.data_date && reuseDays ? daysBetween(s.data_date, new Date()) > reuseDays : false);
  return (
    <p className="rp-src">
      {src && <span>{tp('Source: {src}', { src })}</span>}
      {s.data_date && <span>{tp('data of {date}', { date: fmtDate(s.data_date, lang) })}</span>}
      {old && <span className="rp-src-old">{reuseDays ? tp('older than {n} days', { n: reuseDays }) : t('older data')}</span>}
      {s.reused === true && <span>{t('reused, nothing spent')}</span>}
      {s.reused === false && (s.cost_cents ?? 0) > 0 && <span>{tp('paid {cost}', { cost: cents(s.cost_cents ?? 0) })}</span>}
    </p>
  );
}

// ---- small readers ------------------------------------------------------------------------------
// Each reader takes the stored payload as the backend's report-runner.ts writes it (stage, 2026-10-21) and, as a
// fallback, the flatter shape of the typed mock. A field that is absent is not drawn; nothing is guessed.

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const money = (v: unknown) => (isNum(v) ? usd(v) : null);
/** A scalar as text; an attribute row ({value}) or a list of them as its first value; anything else null. */
const txt = (v: any): string | null => {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.length ? txt(v[0]) : null;
  if (typeof v === 'object' && 'value' in v) return txt(v.value);
  return null;
};
/** An engine size as a reader writes it: 2.998832712 -> "3.0 L"; a text such as "2.5L I4" is kept. */
function engineText(v: any): string | null {
  const s = txt(v);
  if (s === null) return null;
  const n = Number(s.replace(/\s*l$/i, ''));
  if (Number.isFinite(n) && n > 0.4 && n < 12) return n.toFixed(1) + ' L';
  if (Number.isFinite(n) && n >= 400 && n < 12000) return (n / 1000).toFixed(1) + ' L';
  return s;
}
const last = <T,>(a: unknown): T | null => (Array.isArray(a) && a.length ? (a[a.length - 1] as T) : null);

/**
 * A value the auction recorded (damage, title document) in the reader's language: the plain word from
 * kit/auction.ts, then the auction's own wording, quieter, so a trader can still match it to the lot page.
 * A value the map does not know stays as recorded and is marked as English.
 */
function Recorded({ w }: { w: Words }) {
  const t = useT();
  const { lang } = useLang();
  const raw = lang === 'ka' ? w.ka : w.en;
  // Capitalise English only: toUpperCase turns Georgian Mkhedruli into Mtavruli capitals.
  const plain = lang === 'en' ? raw.charAt(0).toUpperCase() + raw.slice(1) : raw;
  const same = plain.trim().toLowerCase() === w.original.trim().toLowerCase();
  if (same) return <span lang="en">{w.original}</span>;
  return (
    <>
      <span>{plain}</span>
      <span className="rp-meta" lang="en" title={t('As the auction recorded it')}> · {w.original}</span>
    </>
  );
}
const recorded = (w: Words | null): ReactNode => (w ? <Recorded w={w} /> : null);

/** A definition list of whatever fields are present, in the given order, labelled. */
function Facts({ rows }: { rows: [string, ReactNode][] }) {
  const shown = rows.filter(([, v]) => v !== null && v !== undefined && v !== '');
  if (!shown.length) return null;
  return (
    <dl className="rp-dl">
      {shown.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
    </dl>
  );
}

/**
 * fefix1: printing opens every closed fold of the report (NHTSA decode, All recorded attributes, Show the math) and
 * closes them again afterwards. CSS cannot show the body of a closed <details>, so they printed as nothing.
 */
function usePrintOpensFolds() {
  useEffect(() => {
    let opened: HTMLDetailsElement[] = [];
    const before = () => {
      opened = [...document.querySelectorAll<HTMLDetailsElement>('.rp-doc details:not([open])')].filter((d) => !d.closest('.rp-noprint'));
      opened.forEach((d) => { d.open = true; });
    };
    const after = () => { opened.forEach((d) => { d.open = false; }); opened = []; };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => { window.removeEventListener('beforeprint', before); window.removeEventListener('afterprint', after); };
  }, []);
}

/** Fields named by a source (fefix1): the label in the reader's words, or the id written out and marked English. */
interface NamedRow { id: string; label: string; known: boolean; value: ReactNode }
function NamedFacts({ rows }: { rows: NamedRow[] }) {
  const shown = rows.filter((r) => r.value !== null && r.value !== undefined && r.value !== '');
  if (!shown.length) return null;
  return (
    <dl className="rp-dl">
      {shown.map((r) => <div key={r.id}><dt lang={r.known ? undefined : 'en'}>{r.label}</dt><dd>{r.value}</dd></div>)}
    </dl>
  );
}

/** Server sentences are English; they are shown to English readers only (the numbers carry the meaning). */
function EnSentences({ items }: { items: unknown[] }) {
  const { lang } = useLang();
  const s = items.filter((x): x is string => typeof x === 'string' && !!x.trim());
  if (lang !== 'en' || !s.length) return null;
  return <ul className="rp-list rp-list--quiet">{s.slice(0, 4).map((x, i) => <li key={i} lang="en">{x}</li>)}</ul>;
}

function VehicleFacts({ r }: { r: any }) {
  const t = useT();
  const { atLeast } = useAuth();
  const admin = atLeast('admin');
  const v = r?.vehicle ?? r ?? {};
  const p = r?.profile ?? {};
  const f = p.fields ?? {};
  const m = r?.match ?? {};
  const km = isNum(p.mileage_km) ? p.mileage_km : isNum(r?.mileage_km) ? r.mileage_km : null;
  const rows: [string, ReactNode][] = [
    [t('Year'), txt(v.year ?? p.year)], [t('Make'), txt(v.make ?? p.make)], [t('Model'), txt(v.model ?? p.model)],
    [t('Trim'), txt(v.trim)], [t('Body'), txt(v.body ?? f.body)], [t('Engine'), engineText(v.engine ?? f.displacement)],
    [t('Fuel'), txt(v.fuel ?? f.fuel)], [t('Drive'), txt(v.drive ?? f.drive)], [t('Gearbox'), txt(v.transmission)],
    [t('Mileage'), km !== null ? count(km) + ' km' : txt(v.mileage)],
    [t('Damage'), recorded(damageWords(txt(v.primaryDamage ?? v.primary_damage ?? p.damage)))],
    [t('Title'), recorded(titleWords(txt(v.title ?? f.title)))],
    [t('Market value in the US'), txt(v.marketValue ?? f.market_value)],
    // fefix1: the body-type group and the model in words ("Compact sedan", "Hyundai Elantra [AD]"), not our ids
    [t('Segment'), (() => { const sg = txt(r?.segment ?? m.segment); return sg ? segmentLabel(sg, t) : sg; })()],
    [t('Model generation'), (() => { const u = txt(r?.unit_key ?? m.unit); return u ? carName(u) : u; })()],
  ];
  const at = r?.attributes;
  const named = (id: string, value: ReactNode): NamedRow => ({ id, ...labelOf(fieldLabel(id, t, ATTR_LABEL)), value });
  const attrs: NamedRow[] = Array.isArray(at)
    ? at.slice(0, 40).map((a: any) => named(String(a.name ?? a.key ?? ''), txt(a.value)))
    : at && typeof at === 'object'
      ? Object.entries(at).slice(0, 40).map(([k, list]) => {
          const first: any = Array.isArray(list) ? list[0] : list;
          return named(k, <>{txt(first)}{admin && first?.source ? <span className="rp-meta rp-admin-detail"> · {String(first.source)}</span> : null}</>);
        })
      : [];
  return (
    <>
      <Facts rows={rows} />
      {attrs.length > 0 && (
        <details className="rp-more">
          <summary>{t('All recorded attributes')}</summary>
          <NamedFacts rows={attrs} />
        </details>
      )}
    </>
  );
}

const labelOf = (l: { text: string; known: boolean }) => ({ label: l.text, known: l.known });

function NhtsaFacts({ r }: { r: any }) {
  const t = useT();
  const f = r?.fields && typeof r.fields === 'object' ? r.fields : r;
  // fefix1: NHTSA's own field names ("BodyClass", "MakeID") are not labels; its ids and error codes are not shown.
  const rows: NamedRow[] = Object.entries(f ?? {})
    .filter(([k, v]) => !NHTSA_HIDDEN.has(k) && v != null && typeof v !== 'object' && String(v) !== '')
    .slice(0, 30).map(([k, v]) => ({ id: k, ...labelOf(fieldLabel(k, t, NHTSA_LABEL)), value: String(v) }));
  return <NamedFacts rows={rows} />;
}

interface LotRow { source: string; lot: string; url: string | null; date: string | null; result: ReactNode; price: string | null; place: string | null }
/* The auctions' sale-status words a reader meets most; anything else is shown as sent, marked English. */
/* i18n:keys */
const SALE_STATUS: Record<string, string> = {
  sold: 'Sold', 'on approval': 'Sold on approval', 'pure sale': 'Sold, no minimum price', 'minimum bid': 'Minimum bid set',
  'not sold': 'Not sold', unsold: 'Not sold', future: 'Upcoming sale', upcoming: 'Upcoming sale', live: 'On sale now',
};
/* i18n:end */
function SaleStatus({ s }: { s: string }) {
  const t = useT();
  const k = SALE_STATUS[s.trim().toLowerCase()];
  return k ? <span title={s}>{t(k)}</span> : <span lang="en">{s}</span>;
}
/** A lot's "title or result" cell: the sale status as sent, else the title document or the damage in plain words. */
function lotResult(l: any): ReactNode {
  const status = txt(l.sale_status);
  if (status) return <SaleStatus s={status} />;
  const title = txt(l.titleCode ?? l.title_code ?? l.title);
  if (title) return recorded(titleWords(title));
  return recorded(damageWords(txt(l.damage ?? l.primary_damage ?? l.primaryDamage)));
}
function lotRows(r: any): LotRow[] {
  const out: LotRow[] = [];
  const add = (source: string, list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const l of list as any[]) {
      out.push({
        source: String(l.source ?? source), lot: String(l.lot ?? l.lotNumber ?? l.lot_number ?? l.stockNumber ?? ''),
        url: typeof (l.url ?? l.lotUrl ?? l.link) === 'string' ? (l.url ?? l.lotUrl ?? l.link) : null,
        date: txt(l.auction_date ?? l.saleDate ?? l.sale_date), result: lotResult(l),
        price: isNum(l.price_usd) ? usd(l.price_usd) : txt(l.currentBid ?? l.current_bid), place: txt(l.location ?? l.saleName ?? l.auction_name),
      });
    }
  };
  add('', r?.lots); add('copart', r?.copart_lots); add('iaai', r?.iaai_lots); add('apiauctions', r?.apiauctions_lots);
  return out;
}

/** A lot's date in the reader's format: ISO dates and Copart's "07/20/2026 06:00 pm GMT+4" both become a date. */
function lotDate(d: string | null, lang: Lang): string {
  if (!d) return '—';
  if (/^\d{4}-\d{2}-\d{2}/.test(d)) return fmtDate(d, lang);
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(d);
  if (m) return fmtDate(`${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`, lang);
  return d;
}

function History({ r }: { r: any }) {
  const t = useT();
  const { lang } = useLang();
  const lots = lotRows(r);
  const photos: string[] = (Array.isArray(r?.photos) ? r.photos : []).map((p: any) => (typeof p === 'string' ? p : p?.url)).filter(Boolean);
  return (
    <>
      {lots.length ? (
        <div className="rp-scroll">
          <table className="rp-table">
            <thead><tr><th>{t('Auction')}</th><th>{t('Lot')}</th><th>{t('Date')}</th><th>{t('Title or result')}</th><th className="rp-r">{t('Price or bid')}</th><th>{t('Place')}</th></tr></thead>
            <tbody>
              {lots.map((l, i) => (
                <tr key={i}>
                  <td>{l.source}</td>
                  <td className="dl-mono">{l.url ? <a className="dl-link" href={l.url} target="_blank" rel="noopener noreferrer">{l.lot}</a> : l.lot}</td>
                  <td>{lotDate(l.date, lang)}</td>
                  <td className="rp-wrap">{l.result ?? '—'}</td>
                  <td className="rp-r">{l.price ?? '—'}</td>
                  <td>{l.place ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="rp-meta">{t('No auction lots are recorded for this VIN.')}</p>}
      {photos.length > 0 && (
        <div className="rp-photos">
          {photos.slice(0, 12).map((src, i) => <RemoteImg key={i} src={src} alt={t('Photo of the car')} />)}
        </div>
      )}
    </>
  );
}

function Collected({ r, pdf }: { r: any; pdf?: boolean }) {
  const t = useT();
  const { lang } = useLang();
  if (!r) return null;
  const rows: [string, ReactNode][] = [
    [t('Collected'), r.fetched_at ? dateTime(r.fetched_at, lang) : r.report_date ? fmtDate(r.report_date, lang) : null],
    [t('Auction'), txt(r.auction_name)],
    [t('Lot'), txt(r.lot_number)],
    [t('Lots found'), txt(r.record_count ?? r.lots_found)],
    [t('Photos'), txt(r.photo_count)],
    [t('Bid recorded'), txt(r.current_bid)],
    [t('Owners'), txt(r.owners)],
    [t('Accidents'), txt(r.accidents)],
    [t('Title events'), txt(r.title_events)],
  ];
  return (
    <>
      <Facts rows={rows} />
      {pdf && r.pdf_url && <p><a className="dl-link" href={String(r.pdf_url)} target="_blank" rel="noopener">{t('Open the CarFax PDF')}</a></p>}
    </>
  );
}

/** One engine reason or risk, composed from its code in the reader's language (verdictWords.ts). */
function VerdictLi({ item }: { item: any }) {
  const x = useTx();
  const { text, english } = verdictLine(item, x);
  return <li lang={english ? 'en' : x.lang}>{text}{english && <span className="dl-english-only"> ({x.t('English')})</span>}</li>;
}

export function Verdict({ r }: { r: any }) {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  const v = r?.verdict ?? r;
  if (!v) return null;
  const code: string = v.headline_code ?? v.call ?? 'unknown';
  const tone = v.call === 'bid' ? 'good' : v.call === 'no-bid' ? 'bad' : 'warn';
  const all: any[] = Array.isArray(v.reason_codes) ? v.reason_codes : Array.isArray(v.reasons) ? v.reasons : [];
  // With the repair field hidden the server's "no repair figure ... enter one" line is wrong advice: the bid is before repairs.
  const reasons = REPAIR_INPUT ? all : all.filter((x) => {
    const s = typeof x === 'string' ? x : String(x?.text ?? x?.code ?? '');
    return !/no repair figure|enter (one|a repair)|repair estimate is entered|no_repair|need_repair/i.test(s);
  });
  const risks: any[] = Array.isArray(v.risks) ? v.risks : [];
  const lb = v.live_bid;
  return (
    <div className={`rp-verdict rp-verdict--${tone}`}>
      <p className="rp-verdict-v">
        {t(VERDICT_LABEL[code] ?? VERDICT_LABEL.unknown)}
        {isNum(v.max_bid) && <> · {tp('bid at most {usd}', { usd: usd(v.max_bid) })}</>}
        {v.validation?.status === 'not_validated' && <NotValidated />}
      </p>
      {reasons.length > 0 && (
        <ul className="rp-list">{reasons.map((it, i) => <VerdictLi key={i} item={it} />)}</ul>
      )}
      {risks.length > 0 && (
        <>
          <h4>{t('Risks')}</h4>
          <ul className="rp-list rp-list--risk">{risks.map((it, i) => <VerdictLi key={i} item={it} />)}</ul>
        </>
      )}
      {lb && lb.present && (
        <p className="rp-livebid">
          {tp('Bid seen: {amount} ({source})', { amount: money(lb.amount_seen_usd) ?? '—', source: String(lb.source ?? '—') })}
          {' · '}
          {lb.observed_at ? tp('seen {when}', { when: dateTime(lb.observed_at, lang) }) : t('when it was seen is unknown')}
          {' · '}
          {lb.decision_use === 'used' ? t('used in the verdict') : lb.decision_use === 'final_price' ? t('the final price of a past auction') : t('not used: too old or of unknown age')}
        </p>
      )}
    </div>
  );
}

export function BidLimit({ r }: { r: any }) {
  const t = useT();
  const tp = useTp();
  if (!r) return null;
  const d = r.components ?? {};
  const c = d.components ?? d;
  const ref = r.reference ?? d.reference;
  const before = isNum(r.before_repair) ? r.before_repair : isNum(d.before_repair) ? d.before_repair : null;
  // The repair field is hidden (REPAIR_INPUT=false): with no repair figure the bid IS the bid before repairs,
  // exactly as the answer above shows it.
  const beforeOnly = !REPAIR_INPUT && r.repair_usd == null;
  if (beforeOnly && before !== null) {
    return (
      <>
        <p className="rp-big">{before > 0 ? usd(before) : t('No bid')}</p>
        <p className="rp-meta">{t('Bid up to, before repairs: take your repair cost off this figure.')}</p>
        <Facts rows={[
          [t('Resale'), money(c.resale)],
          [t('Landed cost'), money(c.landed_cost)],
          [t('Margin'), money(c.margin)],
          [t('Safety cushion'), money(c.risk_buffer)],
        ]} />
      </>
    );
  }
  if (!isNum(r.max_bid) || r.usable === false) {
    return <p className="rp-stateline rp-stateline--warn">{REPAIR_INPUT ? t('Enter a repair estimate to get a bid limit.') : t('No bid limit could be worked out for this car.')}</p>;
  }
  return (
    <>
      <p className="rp-big">{usd(r.max_bid)}</p>
      <Facts rows={[
        [t('Before repair'), money(before)],
        [t('Repair estimate'), money(r.repair_usd ?? c.repair)],
        [t('Resale'), money(c.resale)],
        [t('Landed cost'), money(c.landed_cost)],
        [t('Margin'), money(c.margin)],
        [t('Safety cushion'), money(c.risk_buffer)],
      ]} />
      {ref?.issued && isNum(ref.max_bid) && (
        <p className="rp-meta">{tp('Price-engine formula (reference): {usd}', { usd: usd(ref.max_bid) })}</p>
      )}
    </>
  );
}

export function Band({ r, what, sale, thin }: { r: any; what: string; sale?: boolean; thin?: boolean }) {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  if (!r) return null;
  return (
    <>
      <p className="rp-big" aria-label={what}>{money(r.p50) ?? '—'}</p>
      {isNum(r.p10) && isNum(r.p90) && <p className="rp-meta">{tp('Likely range {low} to {high}', { low: usd(r.p10), high: usd(r.p90) })}</p>}
      {sale && r.expected_sale_date && <p className="rp-meta">{tp('when it is expected to sell, {date}', { date: fmtDate(r.expected_sale_date, lang) })}</p>}
      {thin && r.thin && <p className="rp-meta">{t('Few new-car prices are known for this model: a rough figure.')}</p>}
    </>
  );
}

export function TimeToSell({ r }: { r: any }) {
  const t = useT();
  const tp = useTp();
  if (!r || !isNum(r.months)) return null;
  const d = r.duration ?? {};
  return (
    <>
      <p className="rp-big">{tp('about {n} months', { n: r.months.toFixed(1) })}</p>
      {isNum(r.p25) && isNum(r.p75) && <p className="rp-meta">{tp('half of such cars sell in {low} to {high} months', { low: r.p25.toFixed(1), high: r.p75.toFixed(1) })}</p>}
      <Facts rows={[
        [t('Chance it sells within 3 months'), isNum(d.p_sells_within_3) ? pct(d.p_sells_within_3) : null],
        [t('Median months to sell, this model'), isNum(d.median_months_to_sell) ? d.median_months_to_sell.toFixed(1) : null],
        [t('Chance it never sells'), isNum(d.p_never_sells) ? pct(d.p_never_sells) : null],
      ]} />
    </>
  );
}

export function Profit({ r }: { r: any }) {
  const t = useT();
  const tp = useTp();
  if (!r) return null;
  const d = r.deal ?? r;
  return (
    <>
      <Facts rows={[
        [t('Expected profit'), money(r.expected_profit_usd ?? d.expected_profit)],
        [t('Chance of profit'), isNum(r.chance_of_profit) ? pct(r.chance_of_profit) : isNum(d.p_profit) ? pct(d.p_profit) : null],
        [t('Profit range'), isNum(d.profit_q10) && isNum(d.profit_q90) ? tp('{low} to {high}', { low: usd(d.profit_q10), high: usd(d.profit_q90) }) : null],
        [t('Expected profit after holding cost'), money(d.expected_profit_after_holding)],
        [t('Chance of profit after holding cost'), isNum(d.p_profit_after_holding) ? pct(d.p_profit_after_holding) : null],
        [t('Expected auction price'), money(d.auction?.median)],
      ]} />
    </>
  );
}

export function Methods({ r }: { r: any }) {
  const t = useT();
  if (!r) return null;
  /* i18n:keys */
  const TARGETS: Record<string, string> = { resale: 'Resale', auction: 'Auction price' };
  /* i18n:end */
  return (
    <div className="rp-methods">
      {Object.entries(TARGETS).map(([k, label]) => {
        const b = r[k];
        const rows: any[] = (Array.isArray(b) ? b : Array.isArray(b?.leaderboard) ? b.leaderboard : []).slice(0, 6);
        if (!rows.length) return null;
        const provisional = String(b?.splits?.[0] ?? '').startsWith('provisional');
        return (
          <div key={k} className="rp-scroll">
            <table className="rp-table">
              <caption>{t(label)}{provisional ? <span className="rp-meta"> · {t('no valid test yet')}</span> : null}</caption>
              <thead><tr><th>{t('Rank')}</th><th>{t('Method')}</th><th className="rp-r">{t('Typical error')}</th></tr></thead>
              <tbody>
                {rows.map((x, i) => {
                  const name = String(x.method ?? x.approach ?? '');
                  const err = isNum(x.score) ? x.score : isNum(x.mape) ? x.mape : null;
                  return (
                    <tr key={i}>
                      <td>{String(x.rank ?? i + 1)}</td>
                      <td><a className="dl-link" href={'#/learn/method/' + encodeURIComponent(name)}>{name}</a>
                        {x.provisional ? <span className="rp-meta"> · {t('no valid test yet')}</span> : null}</td>
                      <td className="rp-r">{err !== null ? pct(err) : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}

/* i18n:keys */
const DIRECTION: Record<string, string> = { up: 'Rising', down: 'Falling', flat: 'Flat', steady: 'Steady' };
const GRAIN: Record<string, string> = { unit: 'for this model generation', segment: 'for its segment' };
/* i18n:end */

function Forward({ r }: { r: any }) {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  if (!r) return null;
  const f = r.forecast ?? {};
  const months: string[] = Array.isArray(f.months) ? f.months : [];
  const med: number[] = Array.isArray(f.median) ? f.median : [];
  const hist = last<number>(f.history_sold);
  const n = isNum(r.horizon_months) ? r.horizon_months : months.length || null;
  const dir = r.direction ?? (isNum(f.p_rising) ? (f.p_rising >= 0.6 ? 'up' : f.p_rising <= 0.4 ? 'down' : 'flat') : null);
  return (
    <>
      <p className="rp-big">{dir ? t(DIRECTION[dir] ?? 'Flat') : '—'}{isNum(r.change_pct) && <> · {(r.change_pct > 0 ? '+' : '') + pct(r.change_pct)}</>}</p>
      <p className="rp-meta">
        {r.grain && GRAIN[r.grain] ? t(GRAIN[r.grain]) : null}{r.key ? <> ({String(r.key)})</> : null}
        {n ? <> · {tp('next {n} months', { n })}</> : null}
      </p>
      <Facts rows={[
        [t('Chance that sales rise'), isNum(f.p_rising) ? pct(f.p_rising) : null],
        [t('Sales last month'), isNum(hist) ? count(hist) : null],
        [t('Expected sales, whole period'), isNum(f.total_median) ? count(f.total_median) : null],
        ...months.slice(0, 6).map((m, i): [string, ReactNode] => [monthLabel(m, lang), isNum(med[i]) ? count(med[i]) : null]),
      ]} />
    </>
  );
}

function monthLabel(iso: string, lang: 'en' | 'ka'): string {
  const s = fmtDate(iso.length === 7 ? iso + '-01' : iso, lang);
  return s.replace(/^\d{1,2} /, '');
}

function Trend({ r }: { r: any }) {
  const t = useT();
  const { lang } = useLang();
  if (!r) return null;
  const s = r.series ?? {};
  const months: string[] = Array.isArray(s.month) ? s.month : [];
  const sold: number[] = Array.isArray(s.sold) ? s.sold : [];
  const lastSold = isNum(r.last_value) ? r.last_value : last<number>(sold);
  const prior = sold.length > 3 ? sold[sold.length - 4] : null;
  const change = isNum(r.change_3m_pct) ? r.change_3m_pct : isNum(lastSold) && isNum(prior) && prior > 0 ? lastSold / prior - 1 : null;
  const g = typeof r.gauge === 'object' && r.gauge ? r.gauge : {};
  const pr = typeof r.pressure === 'object' && r.pressure ? r.pressure : {};
  const lastMonth = r.last_month ?? last<string>(months);
  return (
    <>
      <Facts rows={[
        [t('Last month'), lastMonth ? monthLabel(String(lastMonth), lang) : null],
        [t('Sales that month'), isNum(lastSold) ? count(lastSold) : null],
        [t('Change over 3 months'), isNum(change) ? (change > 0 ? '+' : '') + pct(change) : null],
        [t('Sell-through that month'), isNum(last<number>(s.sell_through)) ? pct(last<number>(s.sell_through)!) : null],
        [t('Days to sell, this model'), isNum(g.unit_median_days) ? count(g.unit_median_days) : null],
        [t('Days to sell, whole market'), isNum(g.market_median_days) ? count(g.market_median_days) : null],
        [t('Demand gauge'), typeof r.gauge === 'string' ? t(DIRECTION[r.gauge] ?? r.gauge) : null],
        [t('Dealer purchases, last 6 months'), isNum(pr.buy_6m) ? count(pr.buy_6m) : null],
        [t('Supply pressure'), isNum(pr.pressure_share) ? pct(pr.pressure_share) : typeof r.pressure === 'string' ? r.pressure : null],
      ]} />
      <EnSentences items={[...(Array.isArray(g.sentences) ? g.sentences : []), pr.sentence]} />
    </>
  );
}

/* i18n:keys */
/* An event's kind and direction as the market forecast engine codes them (events register). */
const EVENT_KIND: Record<string, string> = {
  shock: 'Outside shock', rule: 'Rule change', policy: 'Rule change', tax: 'Tax or duty change', customs: 'Tax or duty change',
  regulation: 'Rule change', fx: 'Exchange rate change', currency: 'Exchange rate change', supply: 'Supply change',
  credit: 'Loan and interest change', rate: 'Loan and interest change',
};
const EVENT_DIRECTION: Record<string, string> = {
  up: 'expected to raise demand', down: 'expected to lower demand', unclear: 'effect not clear yet',
  mixed: 'effect not clear yet', flat: 'no effect expected', none: 'no effect expected',
};
const EVENT_DEFAULT = 'Market event';
/* i18n:end */

/**
 * One registered event. The register writes its name in English only, so the line is composed from the
 * event's codes (kind, date, direction) in the reader's language; a Georgian reader gets the English name
 * underneath, marked as English, so nothing is hidden.
 */
function EventLine({ x }: { x: any }) {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  const name = String(x.name ?? x.text ?? x.code ?? '');
  const kind = EVENT_KIND[String(x.kind ?? '').toLowerCase()] ?? EVENT_DEFAULT;
  const dir = x.direction ? EVENT_DIRECTION[String(x.direction).toLowerCase()] : null;
  const date = x.effective_date ? fmtDate(String(x.effective_date), lang) : null;
  if (lang !== 'ka') {
    return (
      <li lang="en">
        {name}
        {date ? <span className="rp-meta"> · {date}</span> : null}
        {x.direction ? <span className="rp-meta"> · {dir ? t(dir) : t(DIRECTION[x.direction] ?? String(x.direction))}</span> : null}
      </li>
    );
  }
  return (
    <li>
      {t(kind)}
      {date ? <> · {tp('in force from {date}', { date })}</> : null}
      {dir ? <> · {t(dir)}</> : null}
      {/* The Python app now adds a Georgian name (draft, flagged [native] in apps/models); use it when present. */}
      {typeof x.name_ka === 'string' && x.name_ka ? <span className="rp-meta"> · {x.name_ka}</span>
        : name ? <span className="rp-meta"> · <span lang="en">{name}</span> ({t('English only')})</span> : null}
    </li>
  );
}

/* i18n:keys */
const REGIME_STATE: Record<string, string> = {
  quiet: 'Calm: nothing unusual', calm: 'Calm: nothing unusual', normal: 'Calm: nothing unusual',
  watch: 'Watching: something may be changing', alert: 'Alarm: a lasting change may have started',
  alarm: 'Alarm: a lasting change may have started', break: 'A lasting change has started',
};
/* i18n:end */

function Signals({ r }: { r: any }) {
  const t = useT();
  const tp = useTp();
  if (!r) return null;
  const state = (s: string | null): ReactNode => {
    if (!s) return null;
    const k = REGIME_STATE[s.toLowerCase()];
    return k ? t(k) : <span lang="en">{s}</span>;
  };
  const em: any[] = Array.isArray(r.emerging) ? r.emerging : [];
  const ev: any[] = Array.isArray(r.events) ? r.events : [];
  const reg = r.regime;
  const regRows: [string, ReactNode][] = typeof reg === 'string'
    ? [[t('Market regime'), state(reg)]]
    : reg && typeof reg === 'object'
      ? [[t('Sell-through regime'), state(txt(last(reg.sell_through?.state)))], [t('Arrivals regime'), state(txt(last(reg.funnel_rate?.state)))]]
      : [];
  const scan = r.emerging_scan;
  return (
    <>
      <Facts rows={regRows} />
      {scan && isNum(scan.tested) && <p className="rp-meta">{tp('{tested} models scanned for emerging trends, {flagged} flagged.', { tested: scan.tested, flagged: scan.flagged ?? 0 })}</p>}
      {em.length ? <ul className="rp-list">{em.map((x, i) => <li key={i}>{String(x.name ?? x.label ?? x.unit ?? x.key ?? '')}{x.status ? ` · ${String(x.status)}` : ''}{x.flagged ? ` · ${t('flagged')}` : ''}</li>)}</ul>
        : <p className="rp-meta">{t('No emerging trend touches this segment right now.')}</p>}
      {ev.length > 0 && (
        <>
          <h4>{t('Events that apply to this car')}</h4>
          <ul className="rp-list">
            {ev.slice(0, 8).map((x, i) => <EventLine key={i} x={x} />)}
          </ul>
        </>
      )}
    </>
  );
}

function Listings({ r }: { r: any }) {
  const t = useT();
  const tp = useTp();
  if (!r) return null;
  const md = r.medians ?? {};
  const dealer = r.dealer ?? { n: md.n_dealer, median_ex_vat_usd: md.dealer_ex_vat_usd, median_usd: null };
  const priv = r.private ?? { n: md.n_private, median_usd: md.private_usd };
  const items: any[] = Array.isArray(r.items) ? r.items : [];
  return (
    <>
      <Facts rows={[
        [t('Comparable listings'), isNum(r.n) ? String(r.n) : null],
        [t('Dealers, median, without 18% VAT'), isNum(dealer.median_ex_vat_usd) ? tp('{usd} ({n} listings)', { usd: usd(dealer.median_ex_vat_usd), n: dealer.n ?? 0 }) : null],
        [t('Dealers, median as listed'), money(dealer.median_usd)],
        [t('Private sellers, median'), isNum(priv.median_usd) ? tp('{usd} ({n} listings)', { usd: usd(priv.median_usd), n: priv.n ?? 0 }) : null],
        [t('All sellers, median, without VAT'), money(md.all_ex_vat_usd)],
      ]} />
      <p className="rp-meta">{t('Dealer prices include 18% VAT and private prices do not, so dealers are compared without VAT.')}</p>
      {items.length > 0 && (
        <details className="rp-more">
          <summary>{tp('The {n} listings', { n: items.length })}</summary>
          <div className="rp-scroll">
            <table className="rp-table">
              <thead><tr><th>{t('Year')}</th><th className="rp-r">{t('Mileage')}</th><th>{t('Seller')}</th><th className="rp-r">{t('Price')}</th><th className="rp-r">{t('Without VAT')}</th></tr></thead>
              <tbody>
                {items.slice(0, 25).map((x, i) => (
                  <tr key={i}>
                    <td>{x.url ? <a className="dl-link" href={String(x.url)} target="_blank" rel="noopener noreferrer">{txt(x.year) ?? '—'}</a> : txt(x.year) ?? '—'}</td>
                    <td className="rp-r">{isNum(x.run_km) ? count(x.run_km) + ' km' : '—'}</td>
                    <td>{x.seller === 'dealer' ? t('Dealer') : t('Private')}</td>
                    <td className="rp-r">{money(x.price_usd) ?? '—'}</td>
                    <td className="rp-r">{money(x.price_ex_vat_usd) ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </>
  );
}

/** Set by ReportDocument from the server's print_hide_dealer_names (VIN_DEMO=1); ExecSummary renders inside it. */
let serverHidesDealerNames = false;

/** D7 on the demo: printed reports name no dealer (vin-report.md 4.3); the screen still does. */
function demoInstance(): boolean {
  if (serverHidesDealerNames) return true;
  const cfg = typeof window !== 'undefined'
    ? (window as unknown as { __VIN_CONFIG__?: Record<string, unknown> }).__VIN_CONFIG__ : undefined;
  const role = String(cfg?.platformRole ?? cfg?.demo ?? import.meta.env.VITE_PLATFORM_ROLE ?? import.meta.env.VITE_DEMO ?? '');
  return /demo|^1$|^true$/i.test(role);
}

/* Georgian script to Latin (the national romanisation), for a city name in an English page. */
const KA_LATIN: Record<string, string> = {
  'ა': 'a', 'ბ': 'b', 'გ': 'g', 'დ': 'd', 'ე': 'e', 'ვ': 'v', 'ზ': 'z', 'თ': 't', 'ი': 'i', 'კ': 'k', 'ლ': 'l', 'მ': 'm',
  'ნ': 'n', 'ო': 'o', 'პ': 'p', 'ჟ': 'zh', 'რ': 'r', 'ს': 's', 'ტ': 't', 'უ': 'u', 'ფ': 'p', 'ქ': 'k', 'ღ': 'gh', 'ყ': 'q',
  'შ': 'sh', 'ჩ': 'ch', 'ც': 'ts', 'ძ': 'dz', 'წ': 'ts', 'ჭ': 'ch', 'ხ': 'kh', 'ჯ': 'j', 'ჰ': 'h',
};
export function cityName(city: string | null | undefined, lang: 'en' | 'ka'): string {
  if (!city) return '—';
  if (lang === 'ka' || !/[\u10D0-\u10FF]/.test(city)) return city;
  const l = [...city].map((ch) => KA_LATIN[ch] ?? ch).join('');
  return l.replace(/(^|[\s-])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase());
}

export function DealerName({ name, rank, city }: { name: string; rank: number; city?: string | null }) {
  const tp = useTp();
  const { lang } = useLang();
  if (!demoInstance()) return <>{name}</>;
  return (
    <>
      <span className="rp-screen-only">{name}</span>
      <span className="rp-print-only">{tp('Dealer #{rank} ({city})', { rank, city: cityName(city, lang) })}</span>
    </>
  );
}

/** A dealer row's "why" composed from its numbers (buys in a year, in 90 days, the last buy), for a Georgian reader. */
function dealerWhy(d: any, tp: ReturnType<typeof useTp>, lang: Lang): string | null {
  const parts: string[] = [];
  if (isNum(d.buys_365d)) parts.push(tp('bought {n} like it in the last year', { n: d.buys_365d }));
  if (isNum(d.buys_90d)) parts.push(tp('{n} in the last 90 days', { n: d.buys_90d }));
  if (d.last_buy) parts.push(tp('last bought {date}', { date: fmtDate(String(d.last_buy), lang) }));
  if (!parts.length) return null;
  const s = parts.join('; ');
  return (lang === 'en' ? s.charAt(0).toUpperCase() + s.slice(1) : s) + '.';
}

function Buyers({ r }: { r: any }) {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  if (!r) return null;
  const ds: any[] = Array.isArray(r.items) ? r.items : Array.isArray(r.dealers) ? r.dealers : [];
  const recScale = ds.some((d) => isNum(d?.rec_score));
  const u = r.rating ?? r.unit ?? {};
  return (
    <>
      <Facts rows={[
        [t('Model rating'), isNum(u.rating) ? u.rating.toFixed(2) : null],
        [t('Rank among models'), r.rank && isNum(r.rank.position) ? tp('{pos} of {of}', { pos: r.rank.position, of: r.rank.of ?? '—' }) : null],
        [t('Dealers who bought it, 1 year'), isNum(u.dealers_365d) ? count(u.dealers_365d) : isNum(u.dealers) ? count(u.dealers) : null],
        [t('Purchases, 1 year'), isNum(u.buys_365d) ? count(u.buys_365d) : null],
        [t('Median Georgian sale price'), money(u.median_sale_price)],
        [t('Days to sell in Georgia'), isNum(u.days_to_sell) ? count(u.days_to_sell) : null],
      ]} />
      {ds.length ? (
        <div className="rp-scroll">
          <table className="rp-table rp-table--dealers">
            <thead><tr>
              <th>#</th><th>{t('Dealer')}</th><th>{t('City')}</th><th className="rp-r">{t('Score')}</th>
              <th className="rp-r">{t('Buys, 90 days')}</th><th className="rp-r">{t('Buys, 1 year')}</th><th>{t('Last buy')}</th><th>{t('Why')}</th>
            </tr></thead>
            <tbody>
              {ds.map((d, i) => {
                // One scale per column: the recommender's score when any row has it, else the plain score.
                const score = recScale ? (isNum(d.rec_score) ? d.rec_score.toFixed(1) : '—') : isNum(d.score) ? Math.round(d.score) : '—';
                // The recommender writes both languages (reason_en / reason_ka; a `why` pair is read too); an older
                // report may carry one only. Then the reader gets the line composed from the row's own numbers in
                // their language, and the other language's sentence after it, marked with its lang.
                const pair = langPair(d, 'reason', 'why');
                const own = lang === 'ka' ? pair.ka : pair.en;
                const composed = own ? null : dealerWhy(d, tp, lang);
                return (
                  <tr key={String(d.dealer_id ?? i)}>
                    <td>{i + 1}</td>
                    <td>{d.dealer_id != null
                      ? <a className="dl-link" href={'#/dealers/' + encodeURIComponent(String(d.dealer_id))}><DealerName name={String(d.name ?? d.dealer_id)} rank={i + 1} city={d.city} /></a>
                      : <DealerName name={String(d.name ?? '')} rank={i + 1} city={d.city} />}</td>
                    <td>{d.city ? cityName(String(d.city), lang) : ''}</td>
                    <td className="rp-r">{score}</td>
                    <td className="rp-r">{isNum(d.buys_90d) ? d.buys_90d : '—'}</td>
                    <td className="rp-r">{isNum(d.buys_365d) ? d.buys_365d : '—'}</td>
                    <td>{d.last_buy ? fmtDate(d.last_buy, lang) : '—'}</td>
                    {own
                      ? <td className="rp-wrap rp-why" lang={lang}>{own}</td>
                      : <td className="rp-wrap rp-why">{composed ?? (pair.en || pair.ka ? null : '—')}
                          {pair.en || pair.ka
                            ? <span className="rp-meta">{composed ? ' · ' : null}<LangText pair={pair} /></span> : null}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : <p className="rp-meta">{t('No dealer is recommended for this model generation yet.')}</p>}
    </>
  );
}

function Lots({ r }: { r: any }) {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  if (!r) return null;
  const all: any[] = Array.isArray(r.lots) ? r.lots : Array.isArray(r.items) ? r.items : [];
  const lots = all.filter((l: any) => l.auction_state !== 'past');
  return (
    <>
      {lots.length ? (
        <div className="rp-scroll">
          <table className="rp-table">
            <thead><tr><th>{t('Lot')}</th><th>{t('Auction')}</th><th>{t('Date')}</th><th className="rp-r">{t('Expected auction price')}</th><th className="rp-r">{t('Bid at most, before repair')}</th></tr></thead>
            <tbody>
              {lots.map((l, i) => (
                <tr key={i}>
                  <td className="dl-mono">{String(l.lot ?? l.lot_number ?? l.lotNumber ?? '')}</td>
                  <td>{String(l.source ?? l.auction ?? '')}</td>
                  <td>{fmtDate(l.auction_date ?? l.sale_date ?? null, lang) || '—'}</td>
                  <td className="rp-r">{money(l.expected_auction_usd ?? l.expected_auction) ?? '—'}</td>
                  <td className="rp-r">{money(l.max_bid_before_repair_usd ?? l.max_bid) ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="rp-meta">{t('No upcoming dealer lot matches this car.')}</p>}
      {isNum(r.hidden_past) && r.hidden_past > 0 && <p className="rp-meta">{tp('{n} lots from past auctions are hidden.', { n: r.hidden_past })}</p>}
    </>
  );
}

/* i18n:keys */
const AI_DECISION: Record<string, string> = {
  ELIGIBLE: 'Guarantee', ELIGIBLE_DOLL_RISK: 'Guarantee, with a doll risk', REJECTED: 'No guarantee',
  guarantee: 'Guarantee', approve: 'Guarantee', approved: 'Guarantee',
  decline: 'No guarantee', declined: 'No guarantee', reject: 'No guarantee',
  review: 'Needs a person to review', manual_review: 'Needs a person to review',
};
/* i18n:end */
export const aiDecisionWord = (d: string | null | undefined, t: (s: string) => string) =>
  d ? (AI_DECISION[d] ? t(AI_DECISION[d]) : d) : null;

function Ai({ r, vin }: { r: any; vin: string }) {
  const t = useT();
  const { lang } = useLang();
  if (!r) return null;
  const a = r.assessment ?? r;
  const decision = r.decision ?? a.verdict ?? null;
  const conf = r.confidence ?? a.doll_confidence ?? null;
  const when = a.finished_at ?? a.created_at ?? r.created_at ?? null;
  return (
    <>
      <p className="rp-big">{aiDecisionWord(decision, t) ?? '—'}</p>
      <Facts rows={[
        [t('Confidence'), isNum(conf) ? pct(conf) : txt(conf)],
        [t('Decided'), when ? dateTime(when, lang) : null],
      ]} />
      {r.newer_facts && <p className="rp-meta">{t('Data collected after this decision is newer than it.')}</p>}
      {lang === 'en' && r.summary_text && <p className="rp-quote" lang="en">{String(r.summary_text)}</p>}
      <p><a className="dl-link rp-noprint" href={'#/car/vin/' + encodeURIComponent(vin) + '/ai'}>{t('Open the full AI assessment')}</a></p>
    </>
  );
}

function SourcesTable({ rep }: { rep: Report }) {
  const t = useT();
  const { lang } = useLang();
  const { atLeast } = useAuth();
  const admin = atLeast('admin');
  const ids = MODULES.map((m) => m.id).filter((id) => rep.modules[id]);
  return (
    <>
      <div className="rp-scroll">
        <table className="rp-table rp-table--sources">
          <thead><tr><th>{t('Part')}</th><th>{t('State')}</th><th>{t('Source')}</th><th>{t('Data date')}</th><th>{t('Reused or paid')}</th><th className="rp-r">{t('Cost')}</th></tr></thead>
          <tbody>
            {ids.map((id) => {
              const s = rep.modules[id]!;
              return (
                <tr key={id}>
                  <td>{t(MODULE_BY_ID[id].label)}</td>
                  <td>{t(MODULE_STATUS_LABEL[effStatus(s)!])}</td>
                  <td>{sourceLabel(id, s.source, t) ?? '—'}
                    {admin && (s.source || s.route_id) ? <span className="rp-meta dl-mono rp-admin-detail" title={t('Shown to admins only')}> · {[id, s.route_id, s.source].filter(Boolean).join(' · ')}</span> : null}</td>
                  <td>{s.data_date ? fmtDate(s.data_date, lang) : '—'}</td>
                  <td>{s.reused === true ? t('reused') : s.reused === false ? t('paid call') : t('free')}</td>
                  <td className="rp-r">{cents(s.cost_cents ?? 0)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="rp-meta">
        {t('Data snapshot')}: <span className="dl-mono">{rep.snapshot_set_id ?? '—'}</span> · {t('Created by')}: {rep.created_by} · {t('Spent')}: {cents(rep.spend_cents)}
      </p>
    </>
  );
}

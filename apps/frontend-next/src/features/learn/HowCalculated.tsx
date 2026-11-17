import { api } from '../../api/client';
import type { CalcBi, CalcBlock, CalcGuide, CalcLiveBoard, CalcSection } from '../../api/client';
import { count, date as fmtDate, pct, usd } from '../../kit/fmt';
import { useLang, useT, useTp } from '../../kit/i18n';
import { pick } from '../../kit/explain';
import { useApi } from '../../kit/useApi';
import { ApiProblem, LoadingState } from '../../kit/ui';
import { ChainSteps, Formula, pp } from '../car/StatMath';
import { LearnShell, useMethodName, useScreenName } from './common';

/**
 * #/learn/calc "How the numbers are calculated" (2026-10-26). The words, the formulas, the worked
 * example and the accuracy are the server's (`guide.calculations`, demandlab/calculations.py), so a
 * later client (a chatbot) reads the same document; this page only lays it out. The worked example is
 * drawn with the same component as the car page's "Show the math", from numbers the server computed
 * with the car page's own arithmetic.
 */
export default function HowCalculated() {
  const t = useT();
  const { lang } = useLang();
  const screen = useScreenName();
  const res = useApi((signal) => api.calcGuide(signal), []);
  const g = res.data;
  const title = g ? pick(g.title, lang).text : screen('dl.learn.calc');
  return (
    <LearnShell page="calc" title={title} back={{ path: '/learn', label: t('Learn') }}
                lede={g ? <Text b={g.lede} /> : undefined} wide>
      {res.loading && !g && <LoadingState what={t('the guide')} lines={6} />}
      {res.error && !g && (
        <ApiProblem what={t('the guide')} kind={res.kind ?? 'other'} cause={res.cause} error={String(res.error)} onRetry={res.retry} />
      )}
      {g && (
        <>
          <nav className="dl-learn-groups" aria-label={t('On this page')}>
            {g.sections.map((s) => (
              <a key={s.id} className="dl-chip" href={`#calc-${s.id}`}
                 onClick={(e) => { e.preventDefault(); document.getElementById(`calc-${s.id}`)?.scrollIntoView({ behavior: 'smooth' }); }}>
                {pick(s.title, lang).text}
              </a>
            ))}
          </nav>
          {g.sections.map((s) => <GuideSection key={s.id} s={s} g={g} />)}
          <section aria-labelledby="calc-sources" className="dl-learn-calc-sources">
            <h2 id="calc-sources">{t('Sources')}</h2>
            <ul>{g.sources.map((src) => <li key={src} lang="en"><code>{src}</code></li>)}</ul>
            {lang === 'ka' && g.ka_status === 'draft' && <p className="dl-learn-note">{t('The Georgian on this page is a draft that a native speaker has not yet checked.')}</p>}
          </section>
        </>
      )}
    </LearnShell>
  );
}

/** Server text in the reader's language, marked as English when the Georgian is missing. */
function Text({ b }: { b: CalcBi | undefined }) {
  const { lang } = useLang();
  const p = pick(b, lang);
  return <span lang={p.lang}>{p.text}</span>;
}

function GuideSection({ s, g }: { s: CalcSection; g: CalcGuide }) {
  const t = useT();
  return (
    <section id={`calc-${s.id}`} aria-labelledby={`calc-h-${s.id}`} className="dl-learn-calc">
      <h2 id={`calc-h-${s.id}`}>
        <Text b={s.title} />{' '}
        {s.is_ml ? <span className="dl-learn-calc-tag dl-learn-calc-tag--ml">{t('Machine learning')}</span>
          : s.family === 'statistical' ? <span className="dl-learn-calc-tag">{t('Statistics')}</span>
          : s.family === 'arithmetic' ? <span className="dl-learn-calc-tag">{t('Arithmetic')}</span> : null}
      </h2>
      {s.blocks.map((b, i) => <Block key={i} b={b} g={g} />)}
    </section>
  );
}

function Block({ b, g }: { b: CalcBlock; g: CalcGuide }) {
  const t = useT();
  switch (b.type) {
    case 'p': return <p><Text b={b.text} /></p>;
    case 'note': return <p className="dl-learn-note"><Text b={b.text} /></p>;
    case 'formula': return <Formula lines={b.lines} />;
    case 'list': return <ul className="dl-learn-calc-list">{(b.items ?? []).map((it, i) => <li key={i}><Text b={it as CalcBi} /></li>)}</ul>;
    case 'flags':
      return (
        <ul className="dl-learn-calc-list">
          {(b.items ?? []).map((it) => {
            const f = it as { code: string; blocking: boolean; text: CalcBi };
            return <li key={f.code}><strong>{f.blocking ? t('No number:') : t('Warning:')}</strong> <Text b={f.text} /></li>;
          })}
        </ul>
      );
    case 'example': return <Example g={g} />;
    case 'table': return b.id === 'acceptance' ? <AcceptanceTable g={g} /> : <LiveTables g={g} />;
    default: return null;
  }
}

/** The golden Camry, step by step, in the car page's own layout. */
function Example({ g }: { g: CalcGuide }) {
  const tp = useTp();
  const { lang } = useLang();
  const e = g.example;
  const c = e.math;
  return (
    <div className="dl-learn-calc-example">
      <p>{tp('{unit}, {year}, {km} km, as of {date}. Fit: b1 {b1} per 10,000 km, b2 {b2} per model year, yearly trend {dep}, sigma {sigma}.', {
        unit: e.inputs.unit, year: e.inputs.car.year, km: count(e.inputs.car.mileage), date: fmtDate(e.inputs.asof, lang),
        b1: pp(c.fit.b1_pct), b2: pp(c.fit.b2_pct), dep: pp(c.fit.dep_pct, 1), sigma: pp(c.fit.sigma_pct, 1).replace('+', '') })}</p>
      <ChainSteps m={c} />
      <p className="car-math-result">{tp('Published: s1 {s1} → s2 {s2} → s3 {s3}, range {lo} … {hi}.', {
        s1: usd(e.published.s1), s2: usd(e.published.s2), s3: usd(e.published.s3), lo: usd(e.published.lo), hi: usd(e.published.hi) })}</p>
    </div>
  );
}

const pct1 = (v: number | null | undefined) => (v == null ? '—' : `${v.toFixed(1)}%`);

function AcceptanceTable({ g }: { g: CalcGuide }) {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  const name = useMethodName();
  const a = g.accuracy.acceptance;
  const l = { cells: t('Cells: typical error'), range: t('Cells: inside the range'), big: t('Cells: big misses'),
              car: t('Per car: typical error'), crps: t('Per car: overall error'), kind: t('Kind') };
  return (
    <div className="dl-table-wrap">
      <table className="dl-table">
        <caption>{tp('The price formula’s acceptance tests, {date}: {cells} model and generation cells and {cars} single cars, six dates from {a} to {b}.', {
          date: fmtDate(a.date, lang), cells: count(Number(a.tests.grid_cells)), cars: count(Number(a.tests.per_car_cars)),
          a: String(a.tests.first_origin), b: String(a.tests.last_origin) })}</caption>
        <thead><tr>
          <th scope="col">{t('Method')}</th><th scope="col">{l.kind}</th>
          <th scope="col" className="num">{l.cells}</th><th scope="col" className="num">{l.range}</th>
          <th scope="col" className="num">{l.big}</th><th scope="col" className="num">{l.car}</th>
          <th scope="col" className="num">{l.crps}</th>
        </tr></thead>
        <tbody>{a.rows.map((r) => (
          <tr key={r.approach}>
            <th scope="row">{name(`resale.${r.approach}`)}{r.reference ? ` (${t('the reference')})` : ''}</th>
            <td data-label={l.kind}>{familyWord(r.family, t)}</td>
            <td data-label={l.cells} className="num">{pct1(r.grid.typical_error_pct)}</td>
            <td data-label={l.range} className="num">{pct1(r.grid.in_range_pct)}</td>
            <td data-label={l.big} className="num">{pct1(r.grid.big_miss_pct)}</td>
            <td data-label={l.car} className="num">{pct1(r.per_car.typical_error_pct)}</td>
            <td data-label={l.crps} className="num">{usd(r.per_car.crps_usd)}</td>
          </tr>
        ))}</tbody>
      </table>
      <p className="dl-learn-note">{t('Targets: at most 5% typical error, at least 75% inside the range and at most 8% big misses on the cells; at most 12% typical error per car. Lower error is better.')}</p>
    </div>
  );
}

function familyWord(f: string | null | undefined, t: (s: string) => string): string {
  if (f === 'statistical') return t('Statistics');
  if (f === 'baseline') return t('Simple rule');
  if (f === 'ml') return t('Machine learning');
  if (f === 'neural' || f === 'foundation') return t('AI (training computer)');
  if (f === 'external') return t('Someone else’s estimate');
  return f ?? '—';
}

/* i18n:keys */
const TARGET_LABEL = { resale: 'Resale in Rustavi', new: 'New price in Georgia', auction: 'Auction price' } as const;
/* i18n:end */

function LiveTables({ g }: { g: CalcGuide }) {
  const t = useT();
  const live = g.accuracy.live;
  if (!live) return <p className="dl-learn-note">{t('This app’s own test results could not be read just now.')}</p>;
  return (
    <>{(['resale', 'new', 'auction'] as const).map((k) => {
      const b = live[k];
      return b ? <LiveTable key={k} target={k} label={t(TARGET_LABEL[k])} b={b} /> : null;
    })}</>
  );
}

function LiveTable({ target, label, b }: { target: string; label: string; b: CalcLiveBoard }) {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  const name = useMethodName();
  const l = { kind: t('Kind'), crps: t('Overall error per car'), miss: t('Typical miss'), cov: t('8 in 10 caught'), n: t('Tested on') };
  return (
    <div className="dl-table-wrap">
      <table className="dl-table">
        <caption>{tp('{what}: this app’s backtest, run {date}{p}.', {
          what: label, date: fmtDate(b.computed_at, lang), p: b.provisional ? ` · ${t('provisional test')}` : '' })}</caption>
        <thead><tr>
          <th scope="col">{t('Method')}</th><th scope="col">{l.kind}</th>
          <th scope="col" className="num">{l.crps}</th><th scope="col" className="num">{l.miss}</th>
          <th scope="col" className="num">{l.cov}</th><th scope="col" className="num">{l.n}</th>
        </tr></thead>
        <tbody>{b.rows.map((r) => (
          <tr key={r.approach}>
            <th scope="row">{name(`${target}.${r.approach}`)}</th>
            <td data-label={l.kind}>{familyWord(r.family, t)}</td>
            <td data-label={l.crps} className="num">{r.crps != null ? usd(r.crps) : '—'}</td>
            <td data-label={l.miss} className="num">{r.mape != null ? pct(r.mape) : '—'}</td>
            <td data-label={l.cov} className="num">{r.cov80 != null ? pct(r.cov80) : '—'}</td>
            <td data-label={l.n} className="num">{r.n != null ? count(r.n) : '—'}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

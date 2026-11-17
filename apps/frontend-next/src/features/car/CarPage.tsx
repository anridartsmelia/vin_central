import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api/client';
import type { VinPrice } from '../../api/client';
import { useExplain } from '../../kit/explain/context';
import Tour from '../../kit/explain/Tour';
import { useTx } from '../../kit/i18n';
import { buildHash, currentRoute, navigate, useRoute } from '../../kit/route';
import { useApi } from '../../kit/useApi';
import type { ApiState } from '../../kit/useApi';
import AnswerRow from '../../kit/ui/AnswerRow';
import FailState, { Skeleton } from '../../kit/ui/FailState';
import Field from '../../kit/ui/Field';
import NumberInput from '../../kit/ui/NumberInput';
import { WarnBox } from '../../kit/ui/WarnBox';
import { ModelAnswer } from '../carmodel/index';
import { fromVinPrice } from './buyView';
import CarAnswer from './CarAnswer';
import RunForm, { isFullVin } from '../report/RunForm';
import {
  REPAIR_INPUT, REPAIR_UNKNOWN, apiQuery, cleanVin, overridesPatch, policyPatch, readOverrides, readPolicy, readRepair,
} from './carRoute';
import type { Policy } from './sheets/PolicyForm';
import { CorrectForm } from './sheets/FactsSheet';
import { useRegisterTourStarter } from '../../shell/tour';
import { CAR_TOUR, TOUR_PARAM, carTourSteps } from './tour';
import { segmentLabel } from '../../lib/words';
import { bi } from './words';
import { PageHeader } from '../../kit/ui';
import { useAuth } from '../../auth';
import { mayCall } from '../../auth/access';
import { chatHref } from '../assistant/chatLink';
import CarReport from '../report/CarReport';
import ReportListPage from '../report/ReportList';
import { reportsApi, setMock } from '../report/api';
import { ApiProblem, LoadingState } from '../../kit/ui';
import ModeSwitch from './ModeSwitch';
import { statInfo, statisticalAnswer, usePriceMode, withStat } from './priceMode';
import '../report/report.css';

/**
 * Car (spec 3.2, 4.1-4.4). FROZEN SIGNATURE (spec 11.4): default export, no props; the
 * page reads its own route.
 *   #/car                          entry = the Full VIN report form: VIN + what to include + Run (user, 2026-10-21)
 *   #/car?tour=car                 opens the first sample VIN and starts "Show me around"
 *   #/car/vin/<VIN>?repair=...     the bid answer (CarAnswer over a BuyView); see carRoute.ts
 *   #/car/model/<unit>?year=&km=   model mode: WP4's ModelAnswer (no bid, decision D1)
 */
export default function CarPage() {
  const route = useRoute();
  const [, mode, id] = route.path;
  // Settings' "Show me around": the car tour runs on an answer (CarEntry opens a sample).
  useRegisterTourStarter('car', () => {
    if (mode === 'vin' && id) route.setQuery({ [TOUR_PARAM]: CAR_TOUR }, true);
    else route.go(['car'], { [TOUR_PARAM]: CAR_TOUR });
  });
  // The page's <main> landmark (Market, Signals and Learn have theirs): the skip link and
  // screen-reader landmark navigation land here in every mode.
  if (route.query.get('mock') === '1') setMock(true);
  let body;
  if (mode === 'vin' && id) body = <VinGate vin={id} />;
  else if (mode === 'reports') body = <ReportsMode />;
  else if (mode === 'report' && id) body = <ReportJump id={id} />;
  else if (mode === 'model' && id) {
    const year = Number(route.query.get('year'));
    const km = Number(route.query.get('km'));
    body = <ModelAnswer unit={id} year={Number.isFinite(year) && year > 1900 ? year : 2015}
                        km={Number.isFinite(km) && km > 0 ? km : 180000} />;
  } else body = <div className="dl-page rp-page car-entry-report"><RunForm /></div>;
  return <main id="dl-main" className="car-main" data-page="car">{body}</main>;
}

/**
 * Only a real VIN is priced: 17 letters and digits without I, O or Q, or a short VIN that our car
 * database already holds (older records). Anything else would price a guess (a 16-character typo
 * came back as some Camry) and start a report for it.
 */
function VinGate({ vin }: { vin: string }) {
  const nv = cleanVin(vin);
  const full = isFullVin(nv);
  const plausible = /^[A-Z0-9]{6,16}$/.test(nv);
  const known = useApi((signal) => (full || !plausible ? Promise.resolve(null) : reportsApi.vehicles(nv, signal)), [nv]);
  if (full) return <VinMode vin={vin} />;
  if (plausible && known.loading) return <div className="dl-page car-page"><Skeleton lines={3} label="" /></div>;
  // fefix1: the look-up failing says so (with Try again); it does not mean the VIN is wrong.
  if (plausible && known.error) return <ShortVinFailed vin={nv} known={known} />;
  if (plausible && known.data?.some((h) => cleanVin(h.vin) === nv)) return <VinMode vin={vin} />;
  return <NotAVin vin={nv} />;
}

function ShortVinFailed({ vin, known }: { vin: string; known: ApiState<unknown> }) {
  const x = useTx();
  return (
    <div className="dl-page car-page">
      <CompactForm vin={vin} repair={null} needRepair={false} />
      <ApiProblem what={x.t('the cars we hold with this VIN')} kind={known.kind} cause={known.cause} error={known.error} onRetry={known.retry} />
    </div>
  );
}

function NotAVin({ vin }: { vin: string }) {
  const x = useTx();
  const bad = vin.match(/[IOQ]/g);
  return (
    <div className="dl-page car-page">
      <CompactForm vin={vin} repair={null} needRepair={false} />
      <section className="car-unknown" aria-labelledby="car-notvin-h">
        <h1 id="car-notvin-h" className="car-title">{x.t('This is not a VIN we can price')}</h1>
        <p>{vin.length !== 17
          ? x.tp('A VIN has 17 letters and digits; this one has {n}. Check it against the auction listing.', { n: vin.length })
          : bad ? x.tp('A VIN never has the letters I, O or Q; this one has {letters}. They are usually 1 and 0.', { letters: [...new Set(bad)].join(', ') })
          : x.t('Check it against the auction listing.')}</p>
        <p><a className="dl-link" href="#/car">{x.t('Back to the VIN form')}</a></p>
      </section>
    </div>
  );
}

/** The answer for one VIN. Re-pricing keeps the last answer on screen, dimmed. */
function VinMode({ vin }: { vin: string }) {
  const x = useTx();
  const ex = useExplain();
  const route = useRoute();
  const q = route.query;
  const query = apiQuery(vin, q);
  const key = JSON.stringify(query);
  // 30 s, not 15: the first VIN after a restart fits its methods before it answers.
  const res = useApi(() => api.vinprice(query), [key], { timeoutMs: 30_000 });
  const repair = readRepair(q);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const overrides = useMemo(() => readOverrides(q), [key]);
  const r: VinPrice | null = res.data;
  // A stale answer for another VIN must not show under this one.
  const forThis = !!r && (!r.car?.vin || cleanVin(String(r.car.vin)) === cleanVin(vin) || !r.ok);
  const repairState = repair === 'unknown' ? 'unknown' : repair == null ? 'missing' : 'given';
  // How the figures are made (priceMode.ts): the default answer, or its statistical block. The
  // statistical view never falls back to the default figures: without a block there is no view.
  const { user } = useAuth();
  const [mode, setMode] = usePriceMode(user?.id ?? null);
  const statR = useMemo(() => (r && r.ok && forThis ? statisticalAnswer(r) : null), [r, forThis]);
  const view = useMemo(() => {
    if (!(r && r.ok && forThis)) return null;
    if (mode === 'statistical') return statR ? withStat(fromVinPrice(statR, { repairState }), statInfo(r)) : null;
    return fromVinPrice(r, { repairState });
  }, [r, forThis, repairState, mode, statR]);
  const statMissing = mode === 'statistical' && !!r && r.ok && forThis && !statR;

  // The callbacks read the route when they run (patchQuery), not when they were made: a
  // sheet opened since then must stay open when a setting inside it changes.
  const setRepair = useCallback((v: number | 'unknown' | null) => {
    patchQuery({ repair: v === null ? null : String(v) }, true);
  }, []);
  const onPolicy = useCallback((p: Partial<Policy>) => {
    patchQuery(policyPatch(readPolicy(currentRoute().query), p), true);
  }, []);
  const onCorrect = useCallback((o: Record<string, string>) => {
    patchQuery({ ...overridesPatch(o), sheet: null }, false);
  }, []);

  const tour = q.get(TOUR_PARAM) === CAR_TOUR && !!view;
  const rid = q.get('r');
  const nv = cleanVin(vin);
  const reportVin = /^[A-HJ-NPR-Z0-9]{17}$/.test(nv) ? nv : null;
  const onRid = useCallback((idv: string | null) => { patchQuery({ r: idv }, true); }, []);
  useEffect(() => {
    if (!view) return;
    const set = () => { document.title = `${view.car.title} - VIN Central`; };
    set();
    const h = window.setTimeout(set, 0);
    return () => window.clearTimeout(h);
  }, [view]);

  // The body type is not in /api/vinprice (provenance.body is null for most cars), but every
  // model in our list has one in /api/price/units: use it for "Where <body> cars are heading".
  const units = useApi(() => api.priceUnits(), []);
  const body = view?.car.body
    ?? (view?.car.unit ? units.data?.find((u) => u.unit === view.car.unit)?.segment ?? null : null);

  return (
    <div className="dl-page car-page">
      <CompactForm vin={vin} repair={repair} needRepair={view?.verdict.kind === 'need_repair'} />

      {res.error && !res.loading && (
        <FailState what={x.t('the price of this car')} onRetry={res.retry} error={res.error} />
      )}
      {res.loading && !view && !statMissing && !(r && !r.ok && forThis) && <Skeleton lines={5} label={x.t('Pricing the car…')} />}
      {r && !r.ok && forThis && <NotPriced r={r} overrides={overrides} onCorrect={onCorrect} />}
      {(view || statMissing) && <ModeSwitch mode={mode} onMode={setMode} />}
      {statMissing && (
        <WarnBox title={x.t('Statistical figures are not available for this car')}>
          <p>{r?.statistical?.ok === false
            ? x.t('The server could not work out the statistical figures for this car. Switch to AI blend to see the default figures.')
            : x.t('This server does not send statistical figures yet. Switch to AI blend to see the default figures.')}</p>
        </WarnBox>
      )}

      {view && (
        <>
          <h1 className="car-title">{view.car.title}</h1>
          <p className="car-summary">
            {view.car.summary.map((w) => bi(w, x)).join(' · ')}
            <button type="button" className="dl-link" onClick={(e) => ex.open('screen:car_facts', e.currentTarget)}>
              {x.t('Is this right?')} ›
            </button>
            {' · '}<a className="dl-link" href={`#/car/vin/${encodeURIComponent(vin)}/facts`}>{x.t('Facts and sources')} ›</a>
            {' · '}<a className="dl-link" href={`#/car/vin/${encodeURIComponent(vin)}/ai`}>{x.t('Guarantee decision')} ›</a>
          </p>
          <CarActions vin={vin} />
          <CarAnswer view={view} busy={res.loading} askRepair={false}
                     onRepair={setRepair} onPolicy={onPolicy} onCorrect={onCorrect} overrides={overrides}
                     extras={{
                       rows: body ? (
                         <AnswerRow label={x.tp('Where {body} cars are heading', { body: segmentLabel(body, x.t) })} value=""
                                    open={() => route.go(['market', 'segment', body])} />
                       ) : undefined,
                       footer: view.warming ? (
                         <p><button type="button" className="dl-btn dl-btn--ghost dl-btn--small" onClick={res.retry}>
                           {x.t('Ask again')}</button></p>
                       ) : undefined,
                     }} />
        </>
      )}
      {/* D22: the Car page IS the Full VIN report. The free parts run below the answer once it is in
          (the fast path stays first); the report number rides in the address (?r=). */}
      {reportVin && (
        <CarReport vin={reportVin} repair={typeof repair === 'number' ? repair : null} rid={rid} onRid={onRid}
                   ready={!!rid || !!view || (!!r && forThis) || (!!res.error && !res.loading)}
                   statistical={mode === 'statistical'} />
      )}
      {tour && <Tour id={CAR_TOUR} steps={carTourSteps(x)} onEnd={() => route.setQuery({ [TOUR_PARAM]: null }, true)} />}
    </div>
  );
}

/**
 * The compact form that stays on top of the answer (spec 4.2): edits re-price. A new VIN is
 * a new route (another car); a repair change replaces the current entry (the same car).
 */
function CompactForm({ vin, repair, needRepair }: { vin: string; repair: number | 'unknown' | null; needRepair: boolean }) {
  const x = useTx();
  const route = useRoute();
  const [v, setV] = useState(vin);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => { setV(vin); }, [vin]);
  useEffect(() => {
    if (needRepair) wrap.current?.querySelector('input')?.focus();
  }, [needRepair]);
  const [err, setErr] = useState<string | null>(null);
  const submit = () => {
    const c = cleanVin(v);
    if (c && !isFullVin(c) && !/^[A-Z0-9]{6,16}$/.test(c)) {
      setErr(c.length === 17 ? x.t('This is not a VIN: a VIN never has the letters I, O or Q.')
        : x.tp('A VIN has 17 letters and digits; this one has {n}. Check it against the auction listing.', { n: c.length }));
      return;
    }
    setErr(null);
    if (c && c !== cleanVin(vin)) route.go(['car', 'vin', c], { repair: typeof repair === 'number' ? repair : undefined });
  };
  return (
    <form className="car-compact" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <div data-tour="car.vin">
        <Field label={x.t('VIN')} hint={x.t('A new VIN prices another car.')} error={err}>
          <input value={v} maxLength={20} spellCheck={false} autoComplete="off" autoCapitalize="characters"
                 onChange={(e) => setV(e.target.value)} />
        </Field>
      </div>
      {REPAIR_INPUT && <div data-tour="car.repair" ref={wrap} className={needRepair ? 'car-repair-outline' : undefined}>
        <Field label={x.t('Repair estimate, $')}
               hint={repair === 'unknown' ? x.t('Not known yet: the bid is before repairs.') : x.t('We never guess repairs.')}
               tip={x.t('We never guess repairs: the bid comes off it dollar for dollar.')}>
          <NumberInput value={typeof repair === 'number' ? repair : null} unit="$" min={0} max={100000}
                       onChange={(n) => {
                         // A blur that lands after the reader has left this page (Back, a typed address) must not
                         // rewrite the new address back to this car.
                         if (currentRoute().path.join('/') !== route.path.join('/')) return;
                         route.setQuery({ repair: n == null ? (repair === 'unknown' ? REPAIR_UNKNOWN : null) : String(n) }, true);
                       }} />
        </Field>
      </div>}
      <button type="submit" className="dl-btn">{x.t('Price it')}</button>
      {REPAIR_INPUT && repair == null && (
        <button type="button" className="dl-link car-compact-unknown" onClick={() => route.setQuery({ repair: REPAIR_UNKNOWN }, true)}>
          {x.t('I don’t know yet - show the price before repairs')}
        </button>
      )}
    </form>
  );
}

/** A VIN we could not price: say why, and let the reader enter the car by hand (spec 4.8). */
function NotPriced({ r, overrides, onCorrect }: {
  r: VinPrice; overrides: Record<string, string>; onCorrect: (o: Record<string, string>) => void;
}) {
  const x = useTx();
  const res = r.resolution;
  const notFound = !!res && !res.found;
  return (
    <section className="car-unknown" aria-labelledby="car-unknown-h">
      <h1 id="car-unknown-h" className="car-title">
        {notFound ? x.t('We could not look this VIN up. Enter the car by hand.')
          : res && !res.is_car ? x.t('This VIN is not a passenger car we price.')
          : res?.refused ? x.t('We do not know the model of this car, so we cannot price it.')
          : x.t('This car could not be priced.')}
      </h1>
      {res?.notes.some((n) => n.includes('could not be reached')) && (
        <WarnBox>{x.t('Our car database could not be reached live, so the car was read from a saved copy, which may be out of date.')}</WarnBox>
      )}
      {(notFound || res?.refused) && (
        <>
          <p>{x.t('Make, model and year are enough for a price. Anything else you know makes it better.')}</p>
          <CorrectForm initial={overrides} onCorrect={onCorrect} focusFirst />
        </>
      )}
    </section>
  );
}

/** Change some query params of the route as it is NOW. `null` removes one. */
function patchQuery(patch: Record<string, string | null>, replace: boolean) {
  const r = currentRoute();
  const q = new URLSearchParams(r.query);
  for (const [k, v] of Object.entries(patch)) { if (v === null || v === '') q.delete(k); else q.set(k, v); }
  navigate(buildHash(r.path, q), replace);
}

/** Print / Save as PDF and My reports, under the car's title (D22). */
function CarActions({ vin }: { vin: string }) {
  const x = useTx();
  const { user } = useAuth();
  // fefix1: a question about this car opens the chat app with the car already in it (/chat/?vin=<VIN>). Shown to the roles
  // the access policy lets ask the assistant (route assistant.chat), so nobody is sent to a chat that would refuse them.
  const ask = mayCall(user?.role ?? null, 'assistant.chat');
  return (
    <p className="car-actions rp-noprint">
      {ask && (
        <a className="dl-btn dl-btn--small car-ask" href={chatHref({ vin: cleanVin(vin) })}>{x.t('Ask about this car')}</a>
      )}
      <button type="button" className="dl-btn dl-btn--ghost dl-btn--small" onClick={() => window.print()}>
        {x.t('Print / Save as PDF')}
      </button>
      <a className="dl-link" href={'#/car/reports?vin=' + encodeURIComponent(cleanVin(vin))}>{x.t('Reports for this car')}</a>
      <a className="dl-link" href="#/car/reports">{x.t('My reports')}</a>
      <button type="button" className="dl-btn dl-btn--small"
              onClick={() => document.getElementById('car-report')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
        {x.t('Full report')} ↓
      </button>
    </p>
  );
}

/** The Car area's tabs: the answer for a VIN and My reports. */
function useCarTabs(active: 'car' | 'reports') {
  const x = useTx();
  return [
    { id: 'car', label: x.t('Car'), href: '#/car', active: active === 'car' },
    { id: 'reports', label: x.t('My reports'), href: '#/car/reports', active: active === 'reports' },
  ];
}

/** #/car/reports: My reports inside the Car area (D22); a row opens its car with the report. */
function ReportsMode() {
  const x = useTx();
  const { atLeast } = useAuth();
  const tabs = useCarTabs('reports');
  return (
    <div className="dl-page dl-page--wide rp-page car-reports">
      <PageHeader title={x.t('My reports')} tabs={tabs}
                  actions={<a className="dl-btn" href="#/car">{x.t('Start a new report')}</a>}
                  sub={atLeast('admin') ? x.t('Every Full VIN report is kept for 90 days. Admins can show everyone’s.')
                    : x.t('Every Full VIN report is kept for 90 days.')} />
      <ReportListPage embedded />
    </div>
  );
}

/** #/car/report/<id>: read the report once and open its car with the report under the answer. */
function ReportJump({ id }: { id: string }) {
  const x = useTx();
  const res = useApi((signal) => reportsApi.get(id, signal), [id]);
  const rep = res.data;
  useEffect(() => {
    if (!rep) return;
    const q: Record<string, string> = { r: rep.id };
    if (rep.params.repair_usd != null) q.repair = String(rep.params.repair_usd);
    const cur = currentRoute().query;
    if (cur.get('mock')) q.mock = cur.get('mock')!;
    navigate(buildHash(['car', 'vin', rep.vin], q), true);
  }, [rep]);
  const err = res.cause;
  return (
    <div className="dl-page car-page">
      {res.error ? (
        (err?.kind === 'notfound') ? (
          <section className="rp-empty">
            <h1>{x.t('Report not found')}</h1>
            <p>{x.t('This report does not exist, has expired (reports are kept 90 days), or belongs to someone else.')}</p>
            <a className="dl-btn" href="#/car">{x.t('Start a new report')}</a>
          </section>
        ) : <ApiProblem what={x.t('the report')} kind={res.kind ?? 'other'} cause={err} error={String(res.error)} onRetry={res.retry} />
      ) : <LoadingState what={x.t('the full report')} lines={4} />}
    </div>
  );
}

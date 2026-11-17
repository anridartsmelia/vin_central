import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useRoute } from '../../kit/route';
import { useLang, useT, useTp } from '../../kit/i18n';
import { date as fmtDate } from '../../kit/fmt';
import { HttpError, failKind } from '../../kit/http';
import { ApiProblem, Field, NumberInput } from '../../kit/ui';
import { InfoTip } from '../../kit/explain';
import { ROLE_OR_HIGHER_LABEL } from '../../auth';
import { reportsApi, isMock } from './api';
import type { VehicleHit } from './api';
import {
  GROUPS, MODULES, MODULE_BY_ID, REASON_LABEL, WILL_LABEL, defaultModules,
} from './catalog';
import type { ModuleDef } from './catalog';
import type { Estimate, ModuleId, RefreshKey, ReportRequest } from './types';
import { VIN_RE, normVin } from './types';
import { REPAIR_INPUT } from '../car/carRoute';
import { api } from '../../api/client';
import { useApi } from '../../kit/useApi';
import { sampleLabel } from '../car/CarEntry';
import { cents, daysBetween, timeHint } from './words';
import type { CollectStatus } from './collectStatus';
import { offHere, useCollectStatus } from './collectStatus';

type Refresh = Record<RefreshKey, boolean>;
const NO_REFRESH: Refresh = { apiauctions: false, carfax: false, ai_guarantee: false };

/** Why a row cannot be ticked here, as a reason code of section 3.2 (or null: it can). */
export function unavailable(m: ModuleDef, est: Estimate | null, st: CollectStatus | null = null): string | null {
  if (m.off) return m.off;
  if (offHere(m.id, st)) return 'not_configured';
  const will = est?.modules[m.id]?.will;
  if (will === 'not_configured') return 'not_configured';
  if (will === 'needs_role') return 'needs_role';
  return null;
}

/** #/report: the VIN, the repair estimate, the A-F checklist and Run (vin-report.md section 5). */
export default function RunForm() {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  const route = useRoute();
  const listId = useId();

  const [vinText, setVinText] = useState(() => route.query.get('vin') ?? '');
  const vin = normVin(vinText);
  const st = useCollectStatus();
  const [hits, setHits] = useState<VehicleHit[]>([]);
  // Run only for a real 17-character VIN, or for one of our cars picked from the suggestions (older
  // records hold some short VINs): anything else would price a guess.
  const vinOk = isFullVin(vin) || (VIN_RE.test(vin) && hits.some((h) => normVin(h.vin) === vin));
  const [repair, setRepair] = useState<number | null>(() => {
    const r = Number(route.query.get('repair'));
    return route.query.get('repair') && Number.isFinite(r) ? Math.max(0, Math.min(100000, r)) : null;
  });
  const [picked, setPicked] = useState<Set<ModuleId>>(() => {
    const q = route.query.get('modules');
    const ids = q ? q.split(',').filter((x): x is ModuleId => !!MODULE_BY_ID[x]) : defaultModules();
    return new Set<ModuleId>(['facts.vehicle', ...ids]);
  });
  const [refresh, setRefresh] = useState<Refresh>(NO_REFRESH);
  const [est, setEst] = useState<Estimate | null>(null);
  const [estFor, setEstFor] = useState('');
  const [estFailed, setEstFailed] = useState(false);
  const [vinErr, setVinErr] = useState<string | null>(null);
  const [submitErr, setSubmitErr] = useState<unknown>(null);
  const [sending, setSending] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  const body = useMemo((): ReportRequest => {
    const modules = MODULES.filter((m) => picked.has(m.id) && !unavailable(m, est, st)).map((m) => m.id);
    const rf: Partial<Refresh> = {};
    for (const m of MODULES) if (m.refresh && modules.includes(m.id) && refresh[m.refresh]) rf[m.refresh] = true;
    const anyPaid = Object.values(rf).some(Boolean);
    return {
      vin, modules, repair_usd: repair, lang,
      refresh: { apiauctions: !!rf.apiauctions, carfax: !!rf.carfax, ai_guarantee: !!rf.ai_guarantee },
      reuse_days: { apiauctions: 30, carfax: 90, ai_guarantee: 30 },
      confirm_spend: anyPaid, as_of: null,
    };
  }, [vin, picked, refresh, repair, lang, est, st]);
  const paidPicked = MODULES.filter((m) => m.refresh && body.refresh[m.refresh]);

  // The vehicles typeahead (GET /api/vehicles?search=), from 3 characters, 300 ms after typing stops.
  useEffect(() => {
    if (vin.length < 3 || vin.length >= 17) { setHits([]); return; }
    const ctl = new AbortController();
    const h = setTimeout(() => {
      reportsApi.vehicles(vin, ctl.signal).then(setHits, () => setHits([]));
    }, 300);
    return () => { clearTimeout(h); ctl.abort(); };
  }, [vin]);

  // The estimate (POST /api/reports/estimate, no side effects): held dates, cost, remaining cap.
  const estKey = JSON.stringify([body.vin, body.refresh, MODULES.filter((m) => picked.has(m.id)).map((m) => m.id)]);
  useEffect(() => {
    if (!vinOk) { setEst(null); setEstFailed(false); return; }
    const ctl = new AbortController();
    const h = setTimeout(() => {
      const all: ReportRequest = { ...body, modules: MODULES.filter((m) => picked.has(m.id) || m.refresh || m.off).map((m) => m.id) };
      reportsApi.estimate(all, ctl.signal).then((e) => { setEst(e); setEstFor(estKey); setEstFailed(false); },
        (e) => { if ((e as Error)?.name !== 'AbortError') setEstFailed(true); });
    }, 400);
    return () => { clearTimeout(h); ctl.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [estKey, vinOk]);

  function toggle(id: ModuleId, on: boolean) {
    setPicked((s) => {
      const n = new Set(s);
      if (on) {
        n.add(id);
        if (id === 'price.profit') { n.add('price.resale'); n.add('price.auction'); }
      } else {
        if (MODULE_BY_ID[id].locked) return s;
        n.delete(id);
        if (id === 'price.resale' || id === 'price.auction') n.delete('price.profit');
        const rk = MODULE_BY_ID[id].refresh;
        if (rk) setRefresh((r) => ({ ...r, [rk]: false }));
      }
      return n;
    });
  }
  function toggleGroup(ids: ModuleId[], on: boolean) {
    for (const id of ids) toggle(id, on);
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitErr(null);
    if (!vinOk) {
      setVinErr(vin.length === 17 ? t('This is not a VIN: a VIN never has the letters I, O or Q.')
        : vin ? tp('A VIN has 17 letters and digits; this one has {n}. For an older record, pick the car from the suggestions.', { n: vin.length })
        : t('Paste the VIN first.'));
      return;
    }
    setVinErr(null);
    if (paidPicked.length) { dialog.current?.showModal(); return; }
    void send();
  }

  async function send() {
    dialog.current?.close();
    setSending(true);
    try {
      // Nothing paid ticked: open my recent report of this car when it already has these parts, instead of
      // making another one (every report runs about 19 lookups on the server).
      const again = paidPicked.length ? null : await recentReport(body.vin, body.modules);
      const id = again ?? (await reportsApi.create(body)).id;
      route.go(['car', 'report', id], isMock() ? { mock: 1 } : {});
    } catch (err) {
      setSubmitErr(err);
    } finally {
      setSending(false);
    }
  }

  // The server's figure only when it answered for exactly this selection; until then the cost hints.
  const estCents = est && estFor === estKey ? est.estimate_cents
    : paidPicked.reduce((a, m) => a + (est?.modules[m.id]?.cost_hint_cents ?? m.costHint ?? 0), 0);
  const left = est?.spend_remaining_usd;

  return (
    <>
      <header className="rp-head">
        <p className="rp-kicker">{t('Full report')}</p>
        <h1>{t('One VIN, everything we know')}</h1>
        <p className="rp-lede">{t('Tick what you want to know about this car. The report runs on the server, so you can close the page and come back; it is kept for 90 days.')}</p>
        <a className="dl-link rp-noprint" href={'#/car/reports' + (isMock() ? '?mock=1' : '')}>{t('My reports')}</a>
      </header>

      <form className="rp-form" onSubmit={onSubmit} noValidate>
        <div className="rp-inputs">
          <Field label={t('VIN')} hint={t('The 17-character VIN, or its first characters to search our cars.')} error={vinErr}>
            <input className="rp-vin" value={vinText} list={listId} autoComplete="off" spellCheck={false}
                   maxLength={24} inputMode="text" autoCapitalize="characters"
                   onChange={(e) => { setVinText(e.target.value); setVinErr(null); }} />
          </Field>
          <datalist id={listId}>
            {hits.map((h) => <option key={h.vin} value={h.vin}>{[h.year, h.make, h.model].filter(Boolean).join(' ')}</option>)}
          </datalist>
          {REPAIR_INPUT && <Field label={t('Repair estimate')} hint={t('Without it there is no bid limit: we never guess repairs.')} termId="repair_contingency">
            <NumberInput value={repair} onChange={setRepair} unit="$" min={0} max={100000} step={100} />
          </Field>}
        </div>

        <Examples onPick={(v) => { setVinText(v); setVinErr(null); }} />

        <fieldset className="rp-check">
          <legend className="dl-sr-only">{t('What to include')}</legend>
          {GROUPS.map((g) => {
            const mods = MODULES.filter((m) => m.group === g.id);
            const free = mods.filter((m) => !unavailable(m, est, st) && !m.locked);
            const on = free.filter((m) => picked.has(m.id)).length;
            return (
              <section key={g.id} className="rp-group" aria-labelledby={`rp-g-${g.id}`}>
                <div className="rp-group-head">
                  <label className="rp-group-toggle">
                    <input type="checkbox" checked={free.length > 0 && on === free.length}
                           disabled={free.length === 0}
                           ref={(el) => { if (el) el.indeterminate = on > 0 && on < free.length; }}
                           onChange={(e) => toggleGroup(free.map((m) => m.id), e.target.checked)} />
                    <span id={`rp-g-${g.id}`} className="rp-group-title"><span className="rp-group-letter">{g.id}</span>{t(g.label)}</span>
                  </label>
                  <p className="rp-group-hint">{t(g.hint)}</p>
                </div>
                <ul className="rp-rows">
                  {mods.map((m) => <Row key={m.id} m={m} est={est} st={st} picked={picked.has(m.id)}
                                        refresh={m.refresh ? refresh[m.refresh] : false}
                                        onPick={(v) => toggle(m.id, v)}
                                        onRefresh={(v) => m.refresh && setRefresh((r) => ({ ...r, [m.refresh!]: v }))} />)}
                </ul>
              </section>
            );
          })}
        </fieldset>

        <div className="rp-runbar">
          <p className="rp-runbar-sum" aria-live="polite">
            {paidPicked.length
              ? tp('Paid refresh ticked: about {cost} will be spent.', { cost: cents(estCents) })
              : t('Nothing will be spent: paid sources reuse what we already hold.')}
            {left != null && <> {tp('Remaining this month: {left}.', { left: '$' + left.toFixed(2) })}</>}
            {estFailed && <> {t('The cost estimate did not load; the server still checks the limit before any paid call.')}</>}
          </p>
          <button type="submit" className="dl-btn" disabled={sending || body.modules.length === 0}>
            {sending ? t('Starting…') : t('Run the report')}
          </button>
        </div>
        {submitErr != null && <SubmitError err={submitErr} />}
      </form>

      <dialog ref={dialog} className="rp-dialog" aria-labelledby="rp-dialog-title">
        <h2 id="rp-dialog-title">{t('Spend money on this report?')}</h2>
        <p>{tp('This will spend about {cost}.', { cost: cents(estCents) })}{' '}
          {left != null ? tp('Remaining this month: {left}.', { left: '$' + left.toFixed(2) }) : null}</p>
        <ul className="rp-dialog-list">
          {paidPicked.map((m) => (
            <li key={m.id}><span>{t(m.label)}</span><span className="dl-mono">{cents(est?.modules[m.id]?.cost_hint_cents ?? m.costHint ?? 0)}</span></li>
          ))}
        </ul>
        <p className="rp-meta">{t('The cost is an estimate; the AI decision is metered after the call. A paid call that has started is not stopped by Cancel.')}</p>
        <div className="rp-dialog-actions">
          <button type="button" className="dl-btn dl-btn--ghost" onClick={() => dialog.current?.close()}>{t('Go back')}</button>
          <button type="button" className="dl-btn" onClick={() => void send()}>{t('Spend and run')}</button>
        </div>
      </dialog>
    </>
  );
}

function Row({ m, est, st, picked, refresh, onPick, onRefresh }: {
  m: ModuleDef; est: Estimate | null; st: CollectStatus | null; picked: boolean; refresh: boolean;
  onPick: (v: boolean) => void; onRefresh: (v: boolean) => void;
}) {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  const why = unavailable(m, est, st);
  const e = est?.modules[m.id];
  const held = e?.held_date ?? null;
  const old = held && m.reuseDays ? daysBetween(held, new Date()) > m.reuseDays : false;
  const id = `rp-m-${m.id.replace('.', '-')}`;
  return (
    <li className={'rp-row' + (why ? ' rp-row--off' : '')}>
      <div className="rp-row-main">
        <input type="checkbox" id={id} checked={picked && !why} disabled={!!why || m.locked}
               onChange={(ev) => onPick(ev.target.checked)} aria-describedby={`${id}-d`} />
        <label htmlFor={id} className="rp-row-label">{t(m.label)}</label>
        {m.term && <InfoTip label={t(m.label)} termId={m.term} />}
      </div>
      <div className="rp-badges" id={`${id}-d`}>
        {m.paid && why ? null : m.paid
          ? <span className="rp-badge rp-badge--paid">{tp('Paid: about {cost} a call', { cost: cents(e?.cost_hint_cents ?? m.costHint ?? 0) })}</span>
          : <span className="rp-badge rp-badge--free">{t('Free')}</span>}
        <span className="rp-badge">{timeHint(m.secs, tp)}</span>
        <span className="rp-badge rp-badge--role">{t(ROLE_OR_HIGHER_LABEL.expert)}</span>
        {m.notValidated && <span className="rp-badge rp-badge--warn">{t('Not validated')}</span>}
        {m.locked && <span className="rp-badge">{t('Always included')}</span>}
        {why && <span className="rp-reason">{t(REASON_LABEL[why] ?? why)}</span>}
        {!why && m.refresh && e && (
          <span className={'rp-held' + (old ? ' rp-held--old' : '')}>
            {held ? tp('Held: {date}', { date: fmtDate(held, lang) }) : t('Nothing held yet')}
            {old && <> · {tp('older than {n} days', { n: m.reuseDays ?? 0 })}</>}
            {' · '}{t(WILL_LABEL[e.will] ?? e.will)}
          </span>
        )}
      </div>
      {m.refresh && !why && (
        <label className={'rp-refresh' + (!picked ? ' rp-refresh--off' : '')}>
          <input type="checkbox" checked={refresh && picked} disabled={!picked}
                 onChange={(ev) => onRefresh(ev.target.checked)} />
          <span>{t('Refresh (paid)')}</span>
        </label>
      )}
    </li>
  );
}

/** A refused POST, said in words (error-and-states.md): 400 codes inline, the rest through ApiProblem. */
export function SubmitError({ err }: { err: unknown }) {
  const t = useT();
  const e = err instanceof HttpError ? err : null;
  /* i18n:keys */
  const CODES: Record<string, string> = {
    invalid_vin: 'This is not a VIN we can read: a VIN has 17 letters and digits, without I, O or Q.',
    invalid_module: 'One of the ticked parts is not known to the server. Reload the page and try again.',
    confirm_required: 'A paid refresh needs your confirmation. Press Run again and confirm.',
    too_many_reports: 'You already have 3 reports being prepared. Wait for one to finish, then run this one.',
    already_finished: 'This report has already finished, so there is nothing to stop.',
  };
  /* i18n:end */
  // The report's codes are joining the closed ERROR_CODES set as the error `code` (read first); older servers
  // send them in params.reason (and details[0].issue), which is still read.
  const reason = [e?.code, e?.params?.reason, e?.details?.[0]?.issue].find((x): x is string => typeof x === 'string' && !!CODES[x]);
  if (reason) return <p className="rp-error" role="alert">{t(CODES[reason])}</p>;
  return <ApiProblem what={t('the report')} kind={failKind(err)} cause={e} error={String(err)} />;
}

/** A full VIN: 17 letters and digits, never I, O or Q. */
export const isFullVin = (v: string) => /^[A-HJ-NPR-Z0-9]{17}$/.test(v);

/** The golden example first, then the price models' own samples: 3 chips that fill the VIN field. */
const GOLDEN = { vin: '4T1BF1FK2EU336816', name: sampleLabel('2014 TOYOTA CAMRY') };
function Examples({ onPick }: { onPick: (vin: string) => void }) {
  const t = useT();
  const meta = useApi(() => api.vinpriceMeta(), []);
  const more = (meta.data?.sample_vins ?? []).filter((x) => x.vin !== GOLDEN.vin && isFullVin(x.vin)).slice(0, 2)
    .map((x) => ({ vin: x.vin, name: sampleLabel(x.label) }));
  const chips = [GOLDEN, ...more];
  return (
    <div className="car-chips rp-examples">
      <span className="car-chips-k">{t('Try an example:')}</span>
      {chips.map((c) => (
        <button key={c.vin} type="button" className="dl-chip" onClick={() => onPick(c.vin)} title={c.vin}>{c.name}</button>
      ))}
    </div>
  );
}

/** Reuse window for a free re-run of the same car: my report of the last 24 hours that has every part asked for. */
const REUSE_MS = 24 * 3600_000;
export async function recentReport(vin: string, modules: ModuleId[]): Promise<string | null> {
  try {
    const l = await reportsApi.list({ mine: true, vin, page: 1, size: 5 });
    const hit = l.items.find((r) => r.vin === vin && r.status !== 'failed' && r.status !== 'cancelled'
      && Date.now() - new Date(r.created_at).getTime() < REUSE_MS
      && modules.every((m) => r.modules.includes(m)));
    return hit?.id ?? null;
  } catch { return null; }
}

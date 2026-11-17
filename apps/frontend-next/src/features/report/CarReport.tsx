import { useEffect, useMemo, useRef, useState } from 'react';
import { useLang, useT, useTp } from '../../kit/i18n';
import { date as fmtDate, dateTime, usd } from '../../kit/fmt';
import { HttpError, failKind } from '../../kit/http';
import { ApiProblem, Field, LoadingState, Section } from '../../kit/ui';
import { copyText } from '../../kit/clipboard';
import { useAuth } from '../../auth';
import { InfoTip } from '../../kit/explain';
import { reportsApi, isMock } from './api';
import { MODULES, MODULE_STATUS_LABEL, REASON_LABEL, REPORT_STATUS_LABEL, WILL_LABEL, defaultModules, moduleTone, reportTone } from './catalog';
import type { Estimate, ModuleId, RefreshKey, Report, ReportRequest } from './types';
import { isRunning, normVin } from './types';
import { cents, daysBetween } from './words';
import ReportDocument from './ReportDocument';
import { useReportPoll } from './ReportView';
import { SubmitError, unavailable } from './RunForm';
import { useCollectStatus } from './collectStatus';
import { REPAIR_INPUT } from '../car/carRoute';
import './report.css';

/**
 * The Full VIN report as the lower half of the Car page (decision D22: the Car page IS the report).
 * The verdict hero above it is the executive summary; here the free parts run on their own as
 * sections, and the paid parts are offered as "Add to this report" ticks (reuse first, role rules,
 * spend cap and the confirm dialog of the checklist). The report id lives in the Car route (?r=).
 */
type Refresh = Record<RefreshKey, boolean>;
const NO_REFRESH: Refresh = { apiauctions: false, carfax: false, ai_guarantee: false };
const REUSE_DAYS = { apiauctions: 30, carfax: 90, ai_guarantee: 30 };
/** A report made in this window (a working day) for the same VIN, repair and language is reused instead of starting another. */
const REUSE_REPORT_MS = 24 * 3600_000;

const JUMPS: { id: string; label: string; ids: ModuleId[] }[] = [
  { id: 'car-sec-facts', label: 'Facts and history', ids: ['facts.vehicle', 'facts.history', 'facts.nhtsa', 'collect.apiauctions', 'collect.carfax'] },
  { id: 'car-sec-price', label: 'Price and methods', ids: ['price.verdict', 'price.bid_limit', 'price.resale', 'price.new', 'price.auction', 'price.time_to_sell', 'price.profit', 'price.methods'] },
  { id: 'car-sec-market', label: 'Market', ids: ['market.forward', 'market.trend', 'market.signals', 'market.listings'] },
  { id: 'car-sec-dealers', label: 'Dealers likely to buy it', ids: ['dealers.buyers', 'dealers.lots'] },
  { id: 'car-sec-ai', label: 'AI guarantee decision', ids: ['ai.guarantee'] },
  { id: 'car-sec-paid', label: 'Add to this report', ids: ['facts.vehicle'] },
];

/**
 * One start per user + VIN + repair + language while it is IN FLIGHT, so a re-render or StrictMode never doubles it.
 * fefix1: an entry is dropped as soon as it settles, and the user is part of the key. It used to live for the page's
 * life: after a sign-out, the next person in the same tab was handed the first person's report ("belongs to someone
 * else"), and "Run it for me" got the same id back instead of a new report. A later visit asks findOrStart again,
 * which reuses my own recent report of the car anyway.
 */
const starting = new Map<string, Promise<string>>();

function freeRequest(vin: string, repair: number | null, lang: 'en' | 'ka'): ReportRequest {
  return {
    vin, modules: defaultModules().filter((m) => !MODULES.find((d) => d.id === m)?.off), repair_usd: repair, lang,
    refresh: { ...NO_REFRESH }, reuse_days: REUSE_DAYS, confirm_spend: false, as_of: null,
  };
}

async function findOrStart(vin: string, repair: number | null, lang: 'en' | 'ka'): Promise<string> {
  // Reuse my recent report of this car with the same repair estimate (one call to the list, one to read it).
  try {
    const l = await reportsApi.list({ mine: true, vin, page: 1, size: 5 });
    const cands = l.items.filter((r) => r.vin === vin && r.status !== 'failed' && r.status !== 'cancelled'
      && Date.now() - new Date(r.created_at).getTime() < REUSE_REPORT_MS);
    for (const cand of cands.slice(0, 3)) {
      const full = await reportsApi.get(cand.id);
      // Same repair and the same language: the server writes the report's own sentences in the language it was made in.
      if ((full.params.repair_usd ?? null) === (repair ?? null) && (full.params.lang ?? 'en') === lang) return cand.id;
    }
  } catch { /* the list is a shortcut only: start a new report */ }
  const a = await reportsApi.create(freeRequest(vin, repair, lang));
  return a.id;
}

export default function CarReport({ vin, repair, rid, onRid, ready = true, statistical = false }: {
  vin: string; repair: number | null; rid: string | null; onRid: (id: string | null) => void;
  /** False until the answer above is in: the report starts after the fast path, not alongside it. */
  ready?: boolean;
  /**
   * The reader chose statistical mode (features/car/priceMode.ts): the report's price section and its
   * summary show the statistical figures stored with each price part (StatPrice.tsx).
   */
  statistical?: boolean;
}) {
  const t = useT();
  const { lang } = useLang();
  const { user } = useAuth();
  const who = user?.id ?? 'nobody';
  const v = normVin(vin);
  const [err, setErr] = useState<unknown>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (rid || !ready) return;
    setErr(null);
    const key = [who, v, repair ?? '', lang, nonce].join('|');
    let p = starting.get(key);
    if (!p) {
      const mine = findOrStart(v, repair, lang);
      p = mine;
      starting.set(key, mine);
      const drop = () => { if (starting.get(key) === mine) starting.delete(key); };
      mine.then(drop, drop);
    }
    let stop = false;
    p.then((id) => { if (!stop) onRid(id); }, (e) => { if (!stop) setErr(e); });
    return () => { stop = true; };
  }, [rid, who, v, repair, lang, nonce, onRid, ready]);

  if (!rid) {
    return (
      <Section title={t('Full report')} status={err ? 'error' : 'loading'} id="car-report">
        {err != null
          ? <ApiProblem what={t('the report')} kind={failKind(err)} cause={err instanceof HttpError ? err : null} error={String(err)} onRetry={() => setNonce((n) => n + 1)} />
          : <LoadingState what={t('the full report')} lines={3} />}
      </Section>
    );
  }
  return <Running id={rid} repair={repair} onRid={onRid} statistical={statistical} />;
}

function Running({ id, repair, onRid, statistical }: {
  id: string; repair: number | null; onRid: (id: string | null) => void; statistical: boolean;
}) {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  const { rep, err, reload } = useReportPoll(id);
  // fefix1: the copy says what happened. Over plain http there is no clipboard API: the link is then shown to copy by hand.
  const [copied, setCopied] = useState<'no' | 'yes' | 'manual'>('no');
  const linkBox = useRef<HTMLInputElement>(null);
  useEffect(() => { if (copied === 'manual') linkBox.current?.select(); }, [copied]);

  if (!rep && err) {
    const e = err instanceof HttpError ? err : null;
    return (
      <Section title={t('Full report')} status={e?.kind === 'notfound' ? 'idle' : 'error'} id="car-report">
        {e?.kind === 'notfound' ? (
          <>
            <p>{t('This link is to a report that belongs to someone else, or that has expired (reports are kept 90 days). You can run the same report for yourself: the free parts cost nothing.')}</p>
            <button type="button" className="dl-btn" onClick={() => onRid(null)}>{t('Run it for me')}</button>
          </>
        ) : <ApiProblem what={t('the report')} kind={failKind(err)} cause={e} error={String(err)} onRetry={reload} />}
      </Section>
    );
  }
  if (!rep) {
    return <Section title={t('Full report')} status="loading" id="car-report"><LoadingState what={t('the full report')} lines={3} /></Section>;
  }

  const live = isRunning(rep.status);
  const ids = MODULES.map((m) => m.id).filter((m) => rep.modules[m]);
  const doneN = ids.filter((m) => { const s = rep.modules[m]!.status; return s !== 'queued' && s !== 'running'; }).length;
  const madeWith = rep.params.repair_usd ?? null;
  const otherRepair = (madeWith ?? null) !== (repair ?? null);
  const copy = () => {
    void copyText(window.location.href).then((ok) => {
      setCopied(ok ? 'yes' : 'manual');
      if (ok) window.setTimeout(() => setCopied((c) => (c === 'yes' ? 'no' : c)), 2500);
    });
  };

  return (
    <div className="car-report" id="car-report">
      <div className="car-rp-bar">
        <div className="car-rp-bar-text">
          <h2 className="car-rp-title">{t('Full report')}</h2>
          <p className="car-rp-meta">
            <span className={`rp-pill rp-pill--${reportTone(rep.status)}`}>{t(REPORT_STATUS_LABEL[rep.status])}</span>
            {live && <span>{tp('Preparing: {done} of {all} parts ready', { done: doneN, all: ids.length })}</span>}
            <span>{tp('Data as of {date}', { date: fmtDate(rep.as_of, lang) })}</span>
            <span>{tp('Created {when}', { when: dateTime(rep.created_at, lang) })}</span>
            <span>{tp('Spent {cost}', { cost: cents(rep.spend_cents) })}</span>
            <span className="dl-mono car-rp-id" title={t('Report number')}>#{rep.id.slice(0, 8)}</span>
          </p>
        </div>
        <div className="car-rp-actions rp-noprint">
          <button type="button" className="dl-btn dl-btn--ghost dl-btn--small" onClick={copy} aria-live="polite">
            {copied === 'yes' ? t('Link copied') : t('Copy permanent link')}
          </button>
          <a className="dl-link" href={'#/car/reports' + (isMock() ? '?mock=1' : '')}>{t('My reports')}</a>
        </div>
      </div>
      {copied === 'manual' && (
        <div className="car-rp-copybox rp-noprint">
          <Field label={t('Copy this link')} hint={t('This browser does not let the page copy it: select the link and copy it yourself.')}>
            <input ref={linkBox} readOnly value={window.location.href} onFocus={(e) => e.currentTarget.select()} />
          </Field>
        </div>
      )}
      <nav className="car-rp-jump rp-noprint" aria-label={t('Parts of this report')}>
        {JUMPS.filter((j) => j.ids.some((m) => rep.modules[m])).map((j) => {
          const ss = j.ids.map((m) => rep.modules[m]).filter(Boolean);
          const busy = ss.some((s) => s!.status === 'queued' || s!.status === 'running');
          return (
            <button key={j.id} type="button" className={'car-rp-chip' + (busy ? ' car-rp-chip--live' : '')}
                    onClick={() => document.getElementById(j.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
              {t(j.label)}
            </button>
          );
        })}
      </nav>
      {live && (
        <div className="rp-bar rp-noprint" role="progressbar" aria-valuemin={0} aria-valuemax={ids.length} aria-valuenow={doneN}
             aria-label={t('Report progress')}>
          <span style={{ width: `${ids.length ? (doneN / ids.length) * 100 : 0}%` }} />
        </div>
      )}
      {otherRepair && !live && (REPAIR_INPUT || madeWith != null) && (
        <p className="rp-banner rp-banner--warn rp-noprint" role="note">
          {madeWith == null ? t('This report was made without a repair estimate.')
            : tp('This report was made with a repair estimate of {usd}.', { usd: usd(madeWith) })}{' '}
          <button type="button" className="dl-link" onClick={() => onRid(null)}>
            {REPAIR_INPUT ? t('Make it again with the estimate above') : t('Make it again before repairs')}
          </button>
        </p>
      )}
      <ReportDocument rep={rep} embedded statistical={statistical} />
      <AddPaid rep={rep} onNew={(nid) => onRid(nid)} />
    </div>
  );
}

/** The paid parts as "Add to this report" ticks: reuse is free and already in; a tick asks for a fresh paid call. */
function AddPaid({ rep, onNew }: { rep: Report; onNew: (id: string) => void }) {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  const paid = useMemo(() => MODULES.filter((m) => m.paid || m.off), []);
  const [refresh, setRefresh] = useState<Refresh>(NO_REFRESH);
  const [est, setEst] = useState<Estimate | null>(null);
  const [estFailed, setEstFailed] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendErr, setSendErr] = useState<unknown>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const live = isRunning(rep.status);
  const st = useCollectStatus();

  const body = useMemo((): ReportRequest => {
    const mods = new Set<ModuleId>(Object.keys(rep.modules) as ModuleId[]);
    for (const m of paid) if (m.refresh && refresh[m.refresh] && !unavailable(m, est, st)) mods.add(m.id);
    const anyPaid = Object.values(refresh).some(Boolean);
    return {
      vin: rep.vin, modules: MODULES.filter((m) => mods.has(m.id) && !m.off).map((m) => m.id),
      repair_usd: rep.params.repair_usd ?? null, lang, refresh: { ...refresh }, reuse_days: REUSE_DAYS,
      confirm_spend: anyPaid, as_of: null,
    };
  }, [rep, refresh, lang, paid, est, st]);
  const picked = paid.filter((m) => m.refresh && refresh[m.refresh] && !unavailable(m, est, st));

  const estKey = JSON.stringify([rep.vin, refresh]);
  useEffect(() => {
    const ctl = new AbortController();
    const h = setTimeout(() => {
      const all: ReportRequest = { ...body, modules: MODULES.filter((m) => body.modules.includes(m.id) || m.paid || m.off).map((m) => m.id) };
      reportsApi.estimate(all, ctl.signal).then((e) => { setEst(e); setEstFailed(false); },
        (e) => { if ((e as Error)?.name !== 'AbortError') setEstFailed(true); });
    }, 300);
    return () => { clearTimeout(h); ctl.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [estKey]);

  const estCents = picked.reduce((a, m) => a + (est?.modules[m.id]?.cost_hint_cents ?? m.costHint ?? 0), 0);
  const left = est?.spend_remaining_usd;

  async function send() {
    dialog.current?.close();
    setSending(true);
    setSendErr(null);
    try {
      const a = await reportsApi.create(body);
      setRefresh(NO_REFRESH);
      onNew(a.id);
    } catch (e) { setSendErr(e); } finally { setSending(false); }
  }

  return (
    <div className="rp-noprint">
      <Section title={t('Add to this report')} id="car-sec-paid"
               sub={t('Paid sources. What we already hold is in the report for free; a tick asks the source again and costs money.')}>
        <ul className="car-paid">
          {paid.map((m) => {
            const why = unavailable(m, est, st);
            const e = est?.modules[m.id];
            const held = e?.held_date ?? null;
            const old = held && m.reuseDays ? daysBetween(held, new Date()) > m.reuseDays : false;
            const inRep = rep.modules[m.id];
            const on = !!(m.refresh && refresh[m.refresh]);
            const idd = `car-paid-${m.id.replace('.', '-')}`;
            return (
              <li key={m.id} className={'car-paid-row' + (why ? ' car-paid-row--off' : '')}>
                <label className="car-paid-main" htmlFor={idd}>
                  <input type="checkbox" id={idd} checked={on && !why} disabled={!!why || live || !m.refresh}
                         onChange={(ev) => m.refresh && setRefresh((r) => ({ ...r, [m.refresh!]: ev.target.checked }))} />
                  <span className="car-paid-label">{t(m.label)}</span>
                  {m.term && <InfoTip label={t(m.label)} termId={m.term} />}
                </label>
                <span className="car-paid-cost dl-mono">
                  {why ? '—' : tp('about {cost}', { cost: cents(e?.cost_hint_cents ?? m.costHint ?? 0) })}
                </span>
                <span className="car-paid-why">
                  {why ? t(REASON_LABEL[why] ?? why) : (
                    <>
                      {inRep && <span className={`rp-pill rp-pill--${moduleTone(inRep.status)}`}>{t(MODULE_STATUS_LABEL[inRep.status])}</span>}{' '}
                      {e ? (held ? tp('Held: {date}', { date: fmtDate(held, lang) }) : t('Nothing held yet')) : null}
                      {old && <> · {tp('older than {n} days', { n: m.reuseDays ?? 0 })}</>}
                      {e && <> · {t(WILL_LABEL[e.will] ?? e.will)}</>}
                    </>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
        <div className="rp-runbar">
          <p className="rp-runbar-sum" aria-live="polite">
            {picked.length
              ? tp('Paid refresh ticked: about {cost} will be spent.', { cost: cents(estCents) })
              : t('Nothing will be spent: paid sources reuse what we already hold.')}
            {left != null && <> {tp('Remaining this month: {left}.', { left: '$' + left.toFixed(2) })}</>}
            {estFailed && <> {t('The cost estimate did not load; the server still checks the limit before any paid call.')}</>}
          </p>
          <button type="button" className="dl-btn" disabled={sending || live || picked.length === 0}
                  onClick={() => dialog.current?.showModal()}>
            {sending ? t('Starting…') : t('Add to this report')}
          </button>
        </div>
        {sendErr != null && <SubmitError err={sendErr} />}
      </Section>

      <dialog ref={dialog} className="rp-dialog" aria-labelledby="car-paid-dialog-title">
        <h2 id="car-paid-dialog-title">{t('Spend money on this report?')}</h2>
        <p>{tp('This will spend about {cost}.', { cost: cents(estCents) })}{' '}
          {left != null ? tp('Remaining this month: {left}.', { left: '$' + left.toFixed(2) }) : null}</p>
        <ul className="rp-dialog-list">
          {picked.map((m) => (
            <li key={m.id}><span>{t(m.label)}</span><span className="dl-mono">{cents(est?.modules[m.id]?.cost_hint_cents ?? m.costHint ?? 0)}</span></li>
          ))}
        </ul>
        <p className="rp-meta">{t('The cost is an estimate; the AI decision is metered after the call. A paid call that has started is not stopped by Cancel.')}</p>
        <div className="rp-dialog-actions">
          <button type="button" className="dl-btn dl-btn--ghost" onClick={() => dialog.current?.close()}>{t('Go back')}</button>
          <button type="button" className="dl-btn" onClick={() => void send()}>{t('Spend and run')}</button>
        </div>
      </dialog>
    </div>
  );
}

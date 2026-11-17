import { useEffect, useRef, useState } from 'react';
import { useRoute } from '../../kit/route';
import { useLang, useT, useTp } from '../../kit/i18n';
import { date as fmtDate, dateTime } from '../../kit/fmt';
import { HttpError, failKind, visibleNow } from '../../kit/http';
import { ApiProblem, Skeleton } from '../../kit/ui';
import { reportsApi, isMock } from './api';
import {
  GROUPS, MODULES, MODULE_BY_ID, MODULE_STATUS_LABEL, REPORT_STATUS_LABEL, moduleTone, reasonText, reportTone,
} from './catalog';
import type { ModuleId, Report } from './types';
import { isRunning } from './types';
import { took, cents } from './words';
import ReportDocument from './ReportDocument';

/** Polling (vin-report.md 3.2): every 2 s for the first 30 s, then every 5 s; paused while the tab is hidden. */
const FAST_MS = 2000, SLOW_MS = 5000, FAST_FOR_MS = 30_000, STILL_WORKING_MS = 90_000;

/** Polls one report until it stops running (vin-report.md 3.2); shared by #/report/<id> and the Car page. */
export function useReportPoll(id: string) {
  const [rep, setRep] = useState<Report | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [nonce, setNonce] = useState(0);
  const [watchedMs, setWatchedMs] = useState(0);
  const started = useRef(visibleNow());

  useEffect(() => {
    let stop = false;
    const ctl = new AbortController();
    started.current = visibleNow();
    setErr(null);
    async function loop() {
      for (;;) {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
          await new Promise((r) => setTimeout(r, 1000));
          if (stop) return;
          continue;
        }
        try {
          const r = await reportsApi.get(id, ctl.signal);
          if (stop) return;
          setRep(r);
          setErr(null);
          if (!isRunning(r.status)) return;
        } catch (e) {
          if (stop) return;
          setErr(e);
          // A failed poll of a known report keeps polling slowly; a 404 / 403 / 401 ends it.
          if (e instanceof HttpError && (e.kind === 'notfound' || e.kind === 'forbidden' || e.kind === 'auth')) return;
          if ((e as Error)?.name === 'AbortError') return;
        }
        const el = visibleNow() - started.current;
        setWatchedMs(el);
        await new Promise((r) => setTimeout(r, el < FAST_FOR_MS ? FAST_MS : SLOW_MS));
        if (stop) return;
      }
    }
    void loop();
    return () => { stop = true; ctl.abort(); };
  }, [id, nonce]);

  return { rep: rep && rep.id === id ? rep : null, err, setErr, watchedMs, reload: () => setNonce((n) => n + 1) };
}

/** #/report/<id>: live progress per module, then the report itself. */
export default function ReportView({ id }: { id: string }) {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  const route = useRoute();
  const { rep, err, setErr, watchedMs, reload } = useReportPoll(id);
  const setNonce = (_f: (n: number) => number) => reload();
  const [cancelling, setCancelling] = useState(false);
  // The server stops a report between parts, not inside one (stage probe 2026-10-21): say so once Cancel is pressed.
  const [stopAsked, setStopAsked] = useState(false);
  const [againErr, setAgainErr] = useState<unknown>(null);

  if (!rep && err) {
    const e = err instanceof HttpError ? err : null;
    if (e?.kind === 'notfound') {
      return (
        <section className="rp-empty">
          <h1>{t('Report not found')}</h1>
          <p>{t('This report does not exist, has expired (reports are kept 90 days), or belongs to someone else.')}</p>
          <a className="dl-btn" href="#/car">{t('Start a new report')}</a>
        </section>
      );
    }
    return <ApiProblem what={t('the report')} kind={failKind(err)} cause={e} error={String(err)} onRetry={() => setNonce((n) => n + 1)} />;
  }
  if (!rep) return <div className="rp-loading"><Skeleton /><Skeleton /></div>;

  const live = isRunning(rep.status);
  const ids = MODULES.map((m) => m.id).filter((m) => rep.modules[m]);
  const doneN = ids.filter((m) => { const s = rep.modules[m]!.status; return s !== 'queued' && s !== 'running'; }).length;

  async function cancel() {
    setCancelling(true);
    try { await reportsApi.cancel(rep!.id); setStopAsked(true); setNonce((n) => n + 1); } catch (e) { setErr(e); } finally { setCancelling(false); }
  }
  async function again() {
    setAgainErr(null);
    try {
      const a = await reportsApi.create({
        vin: rep!.vin, modules: ids as ModuleId[], repair_usd: rep!.params.repair_usd ?? null, lang,
        refresh: { apiauctions: false, carfax: false, ai_guarantee: false },
        reuse_days: rep!.params.reuse_days, confirm_spend: false, as_of: null,
      });
      route.go(['car', 'report', a.id], isMock() ? { mock: 1 } : {});
    } catch (e) { setAgainErr(e); }
  }

  return (
    <>
      <header className="rp-head rp-head--report">
        <p className="rp-kicker">{t('Full report')}</p>
        <h1 className="rp-vin-title"><span className="dl-mono">{rep.vin}</span></h1>
        <div className="rp-head-meta">
          <span className={`rp-pill rp-pill--${reportTone(rep.status)}`}>{t(REPORT_STATUS_LABEL[rep.status])}</span>
          <span>{tp('Data as of {date}', { date: fmtDate(rep.as_of, lang) })}</span>
          <span>{tp('Created {when}', { when: dateTime(rep.created_at, lang) })}</span>
          {rep.params.repair_usd != null && <span>{tp('Repair estimate {usd}', { usd: '$' + Math.round(rep.params.repair_usd).toLocaleString('en-US') })}</span>}
          <span>{tp('Spent {cost}', { cost: cents(rep.spend_cents) })}</span>
        </div>
        <div className="rp-actions rp-noprint">
          {live && <button type="button" className="dl-btn dl-btn--ghost" onClick={() => void cancel()} disabled={cancelling || stopAsked}
                           title={t('Stops after the part being prepared now is finished.')}>{t('Cancel')}</button>}
          {!live && <button type="button" className="dl-btn" onClick={() => window.print()}>{t('Print')}</button>}
          {!live && <button type="button" className="dl-btn dl-btn--ghost" onClick={() => void again()}>{t('Run again (reuse only)')}</button>}
          <a className="dl-link" href={'#/car/reports' + (isMock() ? '?mock=1' : '')}>{t('My reports')}</a>
        </div>
        {live && stopAsked && <p className="rp-meta" role="status">{t('Stopping: the part being prepared now finishes first.')}</p>}
        {againErr != null && <ApiProblem what={t('the report')} kind={failKind(againErr)} cause={againErr instanceof HttpError ? againErr : null} error={String(againErr)} />}
      </header>

      {live && (
        <section className="rp-progress" aria-labelledby="rp-progress-h">
          <h2 id="rp-progress-h">{tp('Preparing: {done} of {all} parts ready', { done: doneN, all: ids.length })}</h2>
          <div className="rp-bar" role="progressbar" aria-valuemin={0} aria-valuemax={ids.length} aria-valuenow={doneN}>
            <span style={{ width: `${ids.length ? (doneN / ids.length) * 100 : 0}%` }} />
          </div>
          {watchedMs > STILL_WORKING_MS && (
            <p className="rp-still" role="status">{t('Still working. The report keeps running on the server: you can close this page and open it later from My reports.')}</p>
          )}
          {err != null && <p className="rp-meta" role="status">{t('The last update did not arrive; trying again.')}</p>}
          <ModuleStates rep={rep} />
        </section>
      )}

      {!live && <ReportDocument rep={rep} />}
      {!live && (
        <details className="rp-runlog rp-noprint">
          <summary>{t('How the report ran')}</summary>
          <ModuleStates rep={rep} />
        </details>
      )}
    </>
  );
}

/** The module list with states and timings, grouped as the checklist. */
export function ModuleStates({ rep }: { rep: Report }) {
  const t = useT();
  const tp = useTp();
  return (
    <div className="rp-states">
      {GROUPS.map((g) => {
        const mods = MODULES.filter((m) => m.group === g.id && rep.modules[m.id]);
        if (!mods.length) return null;
        return (
          <div key={g.id} className="rp-states-group">
            <h3><span className="rp-group-letter">{g.id}</span>{t(g.label)}</h3>
            <ul>
              {mods.map((m) => {
                const s = rep.modules[m.id]!;
                const dep = s.reason?.startsWith('dependency:') ? MODULE_BY_ID[s.reason.slice(11)] : null;
                const why = dep ? tp('Needs “{part}”, which did not finish.', { part: t(dep.label) }) : reasonText(s.reason, t);
                return (
                  <li key={m.id} className="rp-state">
                    <span className={`rp-dot rp-dot--${moduleTone(s.status)}`} aria-hidden="true" />
                    <span className="rp-state-label">{t(m.label)}</span>
                    <span className={`rp-pill rp-pill--${moduleTone(s.status)}`}>{t(MODULE_STATUS_LABEL[s.status])}</span>
                    {s.ms != null && <span className="rp-meta">{took(s.ms, tp)}</span>}
                    {s.reused === true && <span className="rp-meta">{t('reused')}</span>}
                    {s.reused === false && (s.cost_cents ?? 0) > 0 && <span className="rp-meta">{tp('paid {cost}', { cost: cents(s.cost_cents ?? 0) })}</span>}
                    {why && <span className="rp-state-why">{why}</span>}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

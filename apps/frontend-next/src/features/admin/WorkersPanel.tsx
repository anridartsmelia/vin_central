import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../legacy/vc/api/client';
import { errorText } from '../../legacy/vc/lib/errorText';
import { LoadFailed } from '../../legacy/vc/ui/LoadFailed';
import { timeAgo } from '../../legacy/vc/lib/format';
import { useToast } from '../../legacy/vc/ui/Toast';
import { Refresh } from '../../legacy/vc/ui/icons';
import { useLang, useT, useTp } from '../../kit/i18n';
import type { Translate, TranslateVars } from '../../kit/i18n';
import { plainError, sourceName } from './plain';
import { OffNote, useOffReason, useSourceStatus } from './sourceStatus';

import type { WorkerJobRow as Job } from '../../legacy/vc/api/types';

interface Schedule {
  enabled: boolean;
  intervalMinutes: number;
  lastEnqueuedAt?: string | null;
}

/* i18n:keys */
/** `name` is the source's proper name (the same in both languages); `hint` is translated. */
const SOURCES: { key: string; name: string; hint: string }[] = [
  { key: 'myauto', name: 'myauto.ge', hint: 'Georgian market listings (incremental)' },
  { key: 'copart', name: 'Copart', hint: 'US auction inventory export' },
  { key: 'iaai', name: 'IAAI', hint: 'US auction search export' },
  { key: 'autohelperbot', name: 'AutoHelperBot', hint: 'Per-VIN detail (needs office VPN)' },
];
const STATUS_LABEL: Record<string, string> = {
  pending: 'waiting', claimed: 'picked up', running: 'running', success: 'done', error: 'failed', cancelled: 'cancelled',
};
/* i18n:end */

/** A job nobody picked up for this long means no worker for that source runs on this server. */
const STUCK_MS = 10 * 60_000;
const stuck = (j: Job) => j.status === 'pending' && !j.workerId && Date.now() - new Date(j.createdAt).getTime() > STUCK_MS;

const LIVE = ['pending', 'claimed', 'running'];

const statusTone = (s: Job['status']) =>
  s === 'success' ? 'ready' : s === 'error' ? 'error' : s === 'cancelled' ? 'partial' : 'gathering';

/** One plain line per finished job; a failure reads as a plain sentence (raw message under "Technical message"). */
const resultLine = (j: Job, t: Translate, tp: TranslateVars) => {
  if (j.status === 'error') return plainError(j.message, t);
  const r = j.result ?? {};
  const ingest = r.ingest as Record<string, unknown> | undefined;
  const bits: string[] = [];
  if (r.count != null) bits.push(tp('{n} scraped', { n: String(r.count) }));
  if (r.rows != null) bits.push(tp('{n} rows', { n: String(r.rows) }));
  if (ingest?.created != null) bits.push(tp('{n} new saved', { n: String(ingest.created) }));
  if (ingest?.imported != null) bits.push(tp('{n} imported', { n: String(ingest.imported) }));
  return bits.join(' · ') || j.message || '';
};

/** Admin → Workers: manual triggers, interval schedules and the live job feed. */
export function WorkersPanel() {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  const toast = useToast();
  const [jobs, setJobs] = useState<Job[]>([]);
  // fefix1: a failed load is said (with Try again) instead of "No jobs yet", and the live feed keeps polling through it.
  const [loaded, setLoaded] = useState(false);
  const [loadErr, setLoadErr] = useState<unknown>(null);
  const polling = useRef(false);
  const [schedules, setSchedules] = useState<Record<string, Schedule>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  // GET /api/collect/status: no scrapers on this instance -> nothing can be queued (the backend refuses it with 503).
  const src = useSourceStatus();
  const sourcesOff = src?.scrapers === false;
  const offReason = useOffReason();

  const load = useCallback(async () => {
    try {
      const [j, s] = await Promise.all([api.workerJobs(), api.workerSchedules()]);
      setJobs(j);
      setSchedules(s);
      setLoaded(true);
      setLoadErr(null);
      window.clearTimeout(timer.current);
      polling.current = j.some((x: Job) => LIVE.includes(x.status));
      if (polling.current) timer.current = window.setTimeout(load, 3000);
    } catch (e) {
      setLoadErr(e);
      // A failed poll while jobs were running: keep following them, more slowly.
      window.clearTimeout(timer.current);
      if (polling.current) timer.current = window.setTimeout(load, 8000);
    }
  }, []);

  useEffect(() => {
    load();
    return () => window.clearTimeout(timer.current);
  }, [load]);

  async function runNow(source: string) {
    setBusy(source);
    try {
      const r = await api.workerEnqueue(source);
      if (r.enqueued) toast.ok(tp('{source}: job queued. A worker will pick it up.', { source: sourceName(source) }));
      else toast.info(lang === 'ka' ? t('Already queued.') : (r.message ?? t('Already queued.')));
      load();
    } catch (e) {
      toast.err(errorText(e, { en: t('Could not queue the job.'), ka: t('Could not queue the job.') }));
    } finally {
      setBusy(null);
    }
  }

  async function saveSchedule(source: string, patch: Partial<Schedule>) {
    try {
      const s = await api.workerSetSchedule(source, patch);
      setSchedules((all) => ({ ...all, [source]: s }));
      toast.ok(s.enabled ? tp('{source}: every {n} min', { source: sourceName(source), n: s.intervalMinutes }) : tp('{source}: schedule off', { source: sourceName(source) }));
    } catch (e) {
      toast.err(errorText(e, { en: t('Could not save.'), ka: t('Could not save.') }));
    }
  }

  /** fefix1: a refused or failed Cancel says so (it was an unhandled rejection with no feedback). */
  async function cancel(id: number) {
    try {
      await api.workerCancel(id);
      toast.ok(t('Job cancelled.'));
    } catch (e) {
      toast.err(errorText(e, { en: t('Could not cancel the job.'), ka: t('Could not cancel the job.') }));
    }
    load();
  }

  return (
    <>
      <div className="section-title">
        <h2>{t('Scraper workers')}</h2>
        <span className="muted" style={{ fontSize: 12 }}>
          {t('Jobs run on worker machines. Start one by hand or on a schedule.')}
        </span>
      </div>

      {sourcesOff && (
        <OffNote what={t('No scraper runs on this instance, so jobs cannot be started here by hand or on a schedule.')} />
      )}

      {/* Source cards: run-now + schedule */}
      <div className="wgrid">
        {SOURCES.map(({ key, name: label, hint }) => {
          const sched = schedules[key] ?? { enabled: false, intervalMinutes: 1440 };
          const live = jobs.find((j) => j.source === key && LIVE.includes(j.status));
          const off = jobs.some((j) => j.source === key && stuck(j));
          return (
            <div className="card pad wcard" key={key}>
              <div className="wcard-head">
                <div>
                  <b>{label}</b>
                  <div className="muted" style={{ fontSize: 12 }}>{t(hint)}</div>
                </div>
                <button
                  className="btn btn-primary"
                  disabled={busy === key || !!live || sourcesOff}
                  title={sourcesOff ? offReason : undefined}
                  onClick={() => runNow(key)}
                >
                  {live ? `${t(STATUS_LABEL[live.status] ?? live.status)}…` : busy === key ? t('Queuing…') : t('Run now')}
                </button>
              </div>

              {off && !sourcesOff && (
                <div className="adm-off" role="note" style={{ marginTop: 10 }}>
                  <span className="adm-off-tag">{t('Off on this server')}</span>
                  <span>{t('A job has waited more than 10 minutes and no worker took it: no worker for this source runs on this server.')}</span>
                </div>
              )}

              <div className="wsched">
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={sched.enabled}
                    disabled={sourcesOff && !sched.enabled}
                    aria-label={tp('Run {source} on a schedule', { source: label })}
                    onChange={(e) => saveSchedule(key, { enabled: e.target.checked })}
                  />
                  <span className="slider" />
                </label>
                <span className="muted" style={{ fontSize: 13 }}>{t('every')}</span>
                <select
                  value={sched.intervalMinutes}
                  onChange={(e) => saveSchedule(key, { intervalMinutes: Number(e.target.value) })}
                >
                  {[1, 3, 6, 12, 24].map((h) => (
                    <option key={h} value={h * 60}>{tp(h === 1 ? '{n} hour' : '{n} hours', { n: h })}</option>
                  ))}
                </select>
                {sched.enabled && sched.lastEnqueuedAt && (
                  <span className="muted" style={{ fontSize: 11, marginLeft: 'auto' }}>
                    {t('last queued')} {timeAgo(sched.lastEnqueuedAt)}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Job feed */}
      <div className="section-title" style={{ marginTop: 26 }}>
        <h2>{t('Recent jobs')} <span className="muted">· {jobs.length}</span></h2>
        <button className="linkbtn" onClick={load}><Refresh size={13} /> {t('refresh')}</button>
      </div>
      {loadErr != null && <LoadFailed what={t('the job list')} error={loadErr} onRetry={load} />}
      <div className="card">
        {!loaded && loadErr == null && <div className="empty"><span className="spin" /> {t('Loading…')}</div>}
        {loaded && loadErr == null && jobs.length === 0 && <div className="empty">{sourcesOff ? t('No jobs yet.') : t('No jobs yet. Press Run now on a source above.')}</div>}
        {jobs.map((j) => (
          <div className="lkrow" key={j.id} style={{ cursor: 'default' }}>
            <span className={`lk-accent ${statusTone(j.status)}`} />
            <span className="lk-main">
              <span className="lk-title">
                {sourceName(j.source)} <span className="muted" style={{ fontWeight: 400 }}>#{j.id}</span>
              </span>
              <span className="lk-meta">
                {j.triggerType === 'schedule' ? t('scheduled') : tp('by {who}', { who: j.requestedBy ?? '—' })}
                <span className="lk-dot">·</span>
                {timeAgo(j.createdAt)}
                {j.workerId && <><span className="lk-dot">·</span>{j.workerId}</>}
              </span>
              {resultLine(j, t, tp) && (
                <span className="muted" style={{ fontSize: 12 }}>{resultLine(j, t, tp)}</span>
              )}
              {j.status === 'error' && j.message && (
                <details className="muted adm-tech">
                  <summary>{t('Technical message')}</summary>
                  <span className="mono">{j.message}</span>
                </details>
              )}
            </span>
            {LIVE.includes(j.status) && j.status === 'pending' && (
              <button className="btn ghost danger" style={{ padding: '4px 10px', fontSize: 12 }}
                onClick={() => cancel(j.id)}>
                {t('Cancel')}
              </button>
            )}
            <span className={`vstatus ${statusTone(j.status)}`}>
              {LIVE.includes(j.status) && <span className="spin" />}
              {t(STATUS_LABEL[j.status] ?? j.status)}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../../api/client';
import { timeAgo } from '../../lib/format';
import { useToast } from '../../ui/Toast';
import { Refresh } from '../../ui/icons';

import type { WorkerJobRow as Job } from '../../api/types';

interface Schedule {
  enabled: boolean;
  intervalMinutes: number;
  lastEnqueuedAt?: string | null;
}

const SOURCES: { key: string; label: string; hint: string }[] = [
  { key: 'myauto', label: 'myauto.ge', hint: 'Georgian market listings (incremental)' },
  { key: 'copart', label: 'Copart', hint: 'US auction inventory export' },
  { key: 'iaai', label: 'IAAI', hint: 'US auction search export' },
  { key: 'autohelperbot', label: 'AutoHelperBot', hint: 'Per-VIN detail (needs office VPN)' },
];

const LIVE = ['pending', 'claimed', 'running'];

const statusTone = (s: Job['status']) =>
  s === 'success' ? 'ready' : s === 'error' ? 'error' : s === 'cancelled' ? 'partial' : 'gathering';

const resultLine = (j: Job) => {
  if (j.status === 'error') return j.message ?? 'failed';
  const r = j.result ?? {};
  const ingest = r.ingest as Record<string, unknown> | undefined;
  const bits: string[] = [];
  if (r.count != null) bits.push(`${r.count} scraped`);
  if (r.rows != null) bits.push(`${r.rows} rows`);
  if (ingest?.created != null) bits.push(`${ingest.created} new saved`);
  if (ingest?.imported != null) bits.push(`${ingest.imported} imported`);
  return bits.join(' · ') || j.message || '';
};

/** Admin → Workers: manual triggers, interval schedules and the live job feed. */
export function WorkersPanel() {
  const toast = useToast();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [schedules, setSchedules] = useState<Record<string, Schedule>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const load = useCallback(async () => {
    try {
      const [j, s] = await Promise.all([api.workerJobs(), api.workerSchedules()]);
      setJobs(j);
      setSchedules(s);
      window.clearTimeout(timer.current);
      if (j.some((x: Job) => LIVE.includes(x.status))) {
        timer.current = window.setTimeout(load, 3000);
      }
    } catch {
      /* transient */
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
      if (r.enqueued) toast.ok(`${source} job queued — a worker will pick it up.`);
      else toast.info(r.message ?? 'Already queued.');
      load();
    } catch (e) {
      toast.err(e instanceof ApiError ? e.message : 'Could not queue the job.');
    } finally {
      setBusy(null);
    }
  }

  async function saveSchedule(source: string, patch: Partial<Schedule>) {
    try {
      const s = await api.workerSetSchedule(source, patch);
      setSchedules((all) => ({ ...all, [source]: s }));
      toast.ok(`${source}: ${s.enabled ? `every ${s.intervalMinutes} min` : 'schedule off'}`);
    } catch (e) {
      toast.err(e instanceof ApiError ? e.message : 'Could not save.');
    }
  }

  return (
    <>
      <div className="section-title">
        <h2>Scraper workers</h2>
        <span className="muted" style={{ fontSize: 12 }}>
          jobs run on worker pods — trigger manually or on an interval
        </span>
      </div>

      {/* Source cards: run-now + schedule */}
      <div className="wgrid">
        {SOURCES.map(({ key, label, hint }) => {
          const sched = schedules[key] ?? { enabled: false, intervalMinutes: 1440 };
          const live = jobs.find((j) => j.source === key && LIVE.includes(j.status));
          return (
            <div className="card pad wcard" key={key}>
              <div className="wcard-head">
                <div>
                  <b>{label}</b>
                  <div className="muted" style={{ fontSize: 12 }}>{hint}</div>
                </div>
                <button
                  className="btn btn-primary"
                  disabled={busy === key || !!live}
                  onClick={() => runNow(key)}
                >
                  {live ? `${live.status}…` : busy === key ? 'Queuing…' : 'Run now'}
                </button>
              </div>

              <div className="wsched">
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={sched.enabled}
                    onChange={(e) => saveSchedule(key, { enabled: e.target.checked })}
                  />
                  <span className="slider" />
                </label>
                <span className="muted" style={{ fontSize: 13 }}>every</span>
                <select
                  value={sched.intervalMinutes}
                  onChange={(e) => saveSchedule(key, { intervalMinutes: Number(e.target.value) })}
                >
                  <option value={60}>1 hour</option>
                  <option value={180}>3 hours</option>
                  <option value={360}>6 hours</option>
                  <option value={720}>12 hours</option>
                  <option value={1440}>24 hours</option>
                </select>
                {sched.enabled && sched.lastEnqueuedAt && (
                  <span className="muted" style={{ fontSize: 11, marginLeft: 'auto' }}>
                    last queued {timeAgo(sched.lastEnqueuedAt)}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Job feed */}
      <div className="section-title" style={{ marginTop: 26 }}>
        <h2>Recent jobs <span className="muted">· {jobs.length}</span></h2>
        <button className="linkbtn" onClick={load}><Refresh size={13} /> refresh</button>
      </div>
      <div className="card">
        {jobs.length === 0 && <div className="empty">No jobs yet — press “Run now” on a source above.</div>}
        {jobs.map((j) => (
          <div className="lkrow" key={j.id} style={{ cursor: 'default' }}>
            <span className={`lk-accent ${statusTone(j.status)}`} />
            <span className="lk-main">
              <span className="lk-title">
                {j.source} <span className="muted" style={{ fontWeight: 400 }}>#{j.id}</span>
              </span>
              <span className="lk-meta">
                {j.triggerType === 'schedule' ? 'scheduled' : `by ${j.requestedBy ?? '—'}`}
                <span className="lk-dot">·</span>
                {timeAgo(j.createdAt)}
                {j.workerId && <><span className="lk-dot">·</span>{j.workerId}</>}
              </span>
              {resultLine(j) && (
                <span className="muted" style={{ fontSize: 12 }}>{resultLine(j)}</span>
              )}
            </span>
            {LIVE.includes(j.status) && j.status === 'pending' && (
              <button className="btn ghost danger" style={{ padding: '4px 10px', fontSize: 12 }}
                onClick={() => api.workerCancel(j.id).then(load)}>
                Cancel
              </button>
            )}
            <span className={`vstatus ${statusTone(j.status)}`}>
              {LIVE.includes(j.status) && <span className="spin" />}
              {j.status}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

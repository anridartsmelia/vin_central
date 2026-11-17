import { useEffect } from 'react';
import { nestGet } from '../../kit/http';
import { useLang, useT, useTp } from '../../kit/i18n';
import type { TranslateVars } from '../../kit/i18n';
import { date } from '../../kit/fmt';
import { useApi } from '../../kit/useApi';
import { FailState, Skeleton } from '../../kit/ui';
import type { OpsSnapshot, PlatformHealth } from './types';

/** "40 s", "12 min", "5 h", "10 days": an age in seconds, in the reader's language. */
export function ageText(s: number | null | undefined, tp: TranslateVars): string {
  if (s === null || s === undefined || !Number.isFinite(s)) return '—';
  if (s < 90) return tp('{n} sec', { n: Math.max(0, Math.round(s)) });
  if (s < 90 * 60) return tp('{n} min', { n: Math.round(s / 60) });
  if (s < 48 * 3600) return tp('{n} h', { n: Math.round(s / 3600) });
  return tp('{n} days', { n: Math.round(s / 86400) });
}

type Tone = 'good' | 'warn' | 'bad' | 'off';

function Tile({ label, value, note, tone }: { label: string; value: string; note?: string; tone: Tone }) {
  return (
    <div className={`ops-tile ops-tile--${tone}`}>
      <div className="ops-tile-label">{label}</div>
      <div className="ops-tile-value">{value}</div>
      {note && <div className="ops-tile-note">{note}</div>}
    </div>
  );
}

const REFRESH_MS = 30_000;

/**
 * The native "Platform status" panel: queues, workers, the serving snapshot's age, the
 * newest backup, the nightly steps and the checks, read from Nest only (/api/ops/overview and
 * /api/health/platform read Postgres directly), so it keeps working while the Python app is down.
 * Refreshes every 30 s. `full` adds the tables; without it, the four tiles and the attention list.
 */
export default function StatusPanel({ full = false }: { full?: boolean }) {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  const ov = useApi((signal) => nestGet<OpsSnapshot>('/ops/overview', { signal }), []);
  const hp = useApi((signal) => nestGet<PlatformHealth>('/health/platform', { signal }), []);
  const retryOv = ov.retry, retryHp = hp.retry;
  useEffect(() => {
    const id = window.setInterval(() => { retryOv(); retryHp(); }, REFRESH_MS);
    return () => window.clearInterval(id);
  }, [retryOv, retryHp]);

  if (!ov.data && ov.loading) return <section className="ops-status" aria-busy="true"><p className="ops-meta" role="status">{t('Loading the platform status…')}</p><Skeleton lines={3} /></section>;
  if (!ov.data) return <FailState what={t('the platform status')} onRetry={ov.retry} error={ov.error} />;

  const o = ov.data;
  const h = hp.data;
  const serving = o.serving.value?.serving ?? null;
  const queues = o.queues.value ?? [];
  const workers = o.workers.value ?? [];
  const alive = workers.filter((w) => w.state === 'alive').length;
  const waiting = queues.reduce((n, q) => n + q.queued + q.scheduled, 0);
  const running = queues.reduce((n, q) => n + q.running, 0);
  const oldest = queues.reduce<number | null>((m, q) => (q.oldest_pending_s && q.oldest_pending_s > (m ?? 0) ? q.oldest_pending_s : m), null);
  const age = serving?.data_age_days ?? null;
  const attention = h?.attention ?? o.attention ?? [];
  const failing = (h?.checks ?? []).filter((c) => !c.ok);

  const overall = h?.status ?? null;
  const overallText = overall === 'ok' ? t('Everything is working')
    : overall === 'degraded' ? t('Working, with warnings')
    : overall === 'down' ? t('Something needs fixing')
    : t('Checking…');

  return (
    <section className="ops-status" aria-label={t('Platform status')}>
      <div className="ops-status-head">
        <h2>{t('Platform status')}</h2>
        <span className={`ops-pill ops-pill--${overall === 'ok' ? 'good' : overall === 'degraded' ? 'warn' : overall === 'down' ? 'bad' : 'off'}`}>{overallText}</span>
        <span className="ops-meta">{tp('Read from the database at {time}; refreshes every 30 seconds.', { time: new Date(o.generated_at).toLocaleTimeString(lang === 'ka' ? 'ka-GE' : 'en-GB') })}</span>
      </div>

      <div className="ops-tiles">
        <Tile label={t('Data snapshot')}
              value={serving?.data_date ? date(serving.data_date, lang) : t('none serving')}
              note={age !== null ? tp('{n} days old · set {id}', { n: age, id: serving!.snapshot_set_id }) : undefined}
              tone={age === null ? 'bad' : age <= 3 ? 'good' : age <= 14 ? 'warn' : 'bad'} />
        <Tile label={t('Backup')}
              value={o.backup.configured ? ageText(o.backup.age_s, tp) : t('not visible')}
              note={o.backup.configured ? t('since the newest backup') : t('this server does not show backups')}
              tone={o.backup.configured ? ((o.backup.age_s ?? 1e9) < 36 * 3600 ? 'good' : 'warn') : 'off'} />
        <Tile label={t('Workers')}
              value={`${alive} / ${workers.length}`}
              note={workers.length ? workers.map((w) => w.worker).join(', ') : t('no worker has reported')}
              tone={workers.length === 0 ? 'bad' : alive === workers.length ? 'good' : 'warn'} />
        <Tile label={t('Queues')}
              value={tp('{w} waiting · {r} running', { w: waiting, r: running })}
              note={oldest ? tp('oldest waits {age}', { age: ageText(oldest, tp) }) : t('nothing is waiting')}
              tone={oldest && oldest > 600 ? 'warn' : 'good'} />
        <Tile label={t('Price service')}
              value={o.models.ready ? t('ready') : o.models.reachable ? t('starting') : t('not reachable')}
              note={o.models.ready ? t('prices and forecasts answer') : (o.models.reason ?? undefined)}
              tone={o.models.ready ? 'good' : 'bad'} />
        <Tile label={t('Nightly refresh')}
              value={h ? (h.scheduler_enabled ? t('on') : t('off')) : '—'}
              note={h && !h.scheduler_enabled ? t('switched off on this server: the data does not change by itself') : undefined}
              tone={h ? (h.scheduler_enabled ? 'good' : 'off') : 'off'} />
      </div>

      {(attention.length > 0 || failing.length > 0) && (
        <div className="ops-attention">
          <h3>{t('Needs attention')}</h3>
          <ul>
            {failing.filter((c) => !attention.some((a) => a.code === c.name)).map((c) => (
              <li key={'c-' + c.name} className={`ops-sev--${c.severity}`}><code>{c.name}</code> <span lang="en">{c.detail}</span></li>
            ))}
            {attention.map((a) => (
              <li key={'a-' + a.code} className={`ops-sev--${a.severity}`}><code>{a.code}</code> <span lang="en">{a.message}</span></li>
            ))}
          </ul>
        </div>
      )}

      {full && (
        <>
          <h3>{t('Queues')}</h3>
          {queues.length === 0 ? <p className="ops-meta">{t('No queue has any job yet.')}</p> : (
            <div className="ops-scroll adm-cards">
              <table className="ops-table">
                <thead><tr>
                  <th scope="col">{t('Queue')}</th><th scope="col">{t('Waiting')}</th><th scope="col">{t('Running')}</th>
                  <th scope="col">{t('Done in 24 h')}</th><th scope="col">{t('Failed in 24 h')}</th>
                  <th scope="col">{t('Oldest wait')}</th><th scope="col">{t('Workers')}</th>
                </tr></thead>
                <tbody>
                  {queues.map((q) => (
                    <tr key={q.queue}>
                      <th scope="row"><code>{q.queue}</code></th>
                      <td data-label={t('Waiting')} className="dl-mono">{q.queued + q.scheduled}</td>
                      <td data-label={t('Running')} className="dl-mono">{q.running}</td>
                      <td data-label={t('Done in 24 h')} className="dl-mono">{q.succeeded_24h ?? '—'}</td>
                      <td data-label={t('Failed in 24 h')} className={'dl-mono' + ((q.failed_24h ?? 0) > 0 ? ' ops-bad' : '')}>{q.failed_24h ?? '—'}</td>
                      <td data-label={t('Oldest wait')} className="dl-mono">{q.oldest_pending_s ? ageText(q.oldest_pending_s, tp) : '—'}</td>
                      <td data-label={t('Workers')} className={'dl-mono' + (q.workers_alive === 0 ? ' ops-warn' : '')}>{q.workers_alive}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <h3>{t('Workers')}</h3>
          {workers.length === 0 ? <p className="ops-meta">{t('No worker has reported.')}</p> : (
            <div className="ops-scroll adm-cards">
              <table className="ops-table">
                <thead><tr>
                  <th scope="col">{t('Worker')}</th><th scope="col">{t('Role')}</th><th scope="col">{t('Queues')}</th>
                  <th scope="col">{t('Last seen')}</th><th scope="col">{t('State')}</th>
                </tr></thead>
                <tbody>
                  {workers.map((w) => (
                    <tr key={w.worker}>
                      <th scope="row"><code>{w.worker}</code></th>
                      <td data-label={t('Role')}><code>{w.role ?? '—'}</code></td>
                      <td data-label={t('Queues')}><code>{w.queues.join(', ') || '—'}</code></td>
                      <td data-label={t('Last seen')} className="dl-mono">{ageText(w.age_s, tp)}</td>
                      <td data-label={t('State')}><span className={`ops-pill ops-pill--${w.state === 'alive' ? 'good' : w.state === 'stale' ? 'warn' : 'bad'}`}>
                        {w.state === 'alive' ? t('alive') : w.state === 'stale' ? t('late') : t('gone')}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <h3>{t('Serving data')}</h3>
          {serving ? (
            <dl className="ops-dl">
              <dt>{t('Snapshot set')}</dt><dd className="dl-mono">{serving.snapshot_set_id} ({serving.status})</dd>
              <dt>{t('Auction warehouse up to')}</dt><dd className="dl-mono">{serving.warehouse_date ? date(serving.warehouse_date, lang) : '—'}</dd>
              <dt>{t('Platform database up to')}</dt><dd className="dl-mono">{serving.central_date ? date(serving.central_date, lang) : '—'}</dd>
              <dt>{t('Forecasts built from data up to')}</dt><dd className="dl-mono">{serving.derived_date ? date(serving.derived_date, lang) : '—'}</dd>
              <dt>{t('Put in service')}</dt><dd className="dl-mono">{serving.promoted_age_s !== null ? tp('{age} ago', { age: ageText(serving.promoted_age_s, tp) }) : '—'}</dd>
            </dl>
          ) : <p className="ops-meta">{t('No snapshot set is serving.')}</p>}

          <h3>{t('Nightly steps')}</h3>
          {(o.nightly.value?.steps ?? []).length === 0 ? <p className="ops-meta">{t('No nightly step is defined.')}</p> : (
            <ul className="ops-steps">
              {(o.nightly.value?.steps ?? []).map((s) => (
                <li key={s.kind}>
                  <code>{s.kind}</code>
                  <span className={`ops-pill ops-pill--${s.state === 'succeeded' && !s.stale ? 'good' : s.state === 'failed' ? 'bad' : s.state === 'running' || s.state === 'queued' ? 'warn' : 'off'}`}>
                    {s.state === 'never_run' ? t('never run') : s.state === 'succeeded' ? t('succeeded') : s.state === 'failed' ? t('failed')
                      : s.state === 'running' ? t('running') : s.state === 'queued' ? t('queued') : t('cancelled')}
                  </span>
                  {s.age_s !== undefined && <span className="ops-meta">{tp('{age} ago', { age: ageText(s.age_s, tp) })}</span>}
                </li>
              ))}
            </ul>
          )}

          {h && (
            <>
              <h3>{t('Checks')}</h3>
              <ul className="ops-checks">
                {h.checks.map((c) => (
                  <li key={c.name}>
                    <span className={`ops-pill ops-pill--${c.ok ? 'good' : c.severity === 'critical' ? 'bad' : 'warn'}`}>{c.ok ? t('ok') : t('failing')}</span>
                    <code>{c.name}</code> <span className="ops-meta" lang="en">{c.detail}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {!h && hp.error && <FailState what={t('the health checks')} onRetry={hp.retry} error={hp.error} />}
        </>
      )}
    </section>
  );
}

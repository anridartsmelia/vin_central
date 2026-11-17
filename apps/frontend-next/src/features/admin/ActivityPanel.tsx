import { useEffect, useState } from 'react';
import { api } from '../../legacy/vc/api/client';
import type { RunRow } from '../../legacy/vc/api/types';
import { timeAgo } from '../../legacy/vc/lib/format';
import { useT, useTp } from '../../kit/i18n';
import { plainError, plainMessage, sourceLabel, statusLabel } from './plain';

/** vin-central's Activity drawer (features/activity), as the #/admin/activity page. */
export function ActivityPanel() {
  const t = useT();
  const tp = useTp();
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () => api.runs()
      .then((r) => { if (alive) { setRuns(r); setLoaded(true); setError(null); } })
      .catch(() => { if (alive) { setLoaded(true); setError('failed'); } });
    load();
    const id = setInterval(load, 3000);
    return () => { alive = false; clearInterval(id); };
  }, []);

  return (
    <>
      <div className="section-title">
        <h2>{t('Recent activity')}</h2>
        <span className="muted" style={{ fontSize: 12 }}>{t('Everything run, newest first')}</span>
      </div>
      <div className="card pad">
        {!loaded && <div className="empty"><span className="spin" /> {t('Loading…')}</div>}
        {error && <div className="empty">{t('Could not load activity.')}</div>}
        {loaded && !error && runs.length === 0 && <div className="empty">{t('Nothing yet.')}</div>}
        {runs.map((r) => (
          <div key={r.id} className="run">
            <div className="head">
              <span className={`status ${r.status}`}>{statusLabel(r.status, t)}</span>
              <b>{sourceLabel(r.source, t)}</b>
              {r.vin && <span className="mono muted" style={{ fontSize: 12 }}>{r.vin}</span>}
              <span className="muted" style={{ marginLeft: 'auto', fontSize: 12 }}>{timeAgo(r.startedAt)}</span>
            </div>
            {r.message && (
              r.status === 'error'
                ? (
                  <div style={{ fontSize: 13, marginTop: 4 }}>
                    {plainError(r.message, t)}
                    <details className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                      <summary style={{ cursor: 'pointer' }}>{t('Technical message')}</summary>
                      <span className="mono" style={{ overflowWrap: 'anywhere' }}>{r.message}</span>
                    </details>
                  </div>
                )
                : <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>{plainMessage(r.message, tp)}</div>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

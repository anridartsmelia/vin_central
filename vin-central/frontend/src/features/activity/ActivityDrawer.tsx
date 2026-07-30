import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import type { RunRow } from '../../api/types';
import { timeAgo } from '../../lib/format';
import { Drawer } from '../../ui/Drawer';

const LABEL: Record<string, string> = {
  collect_vin: 'Looked up a VIN',
  collect_carfax: 'CarFax report',
  import_copart: 'Imported Copart CSV',
  import_iaai: 'Imported IAAI CSV',
  scrape_copart: 'Refreshed Copart',
  scrape_iaai: 'Refreshed IAAI',
  scrape_autoastat: 'Refreshed autoAstat',
};

export function ActivityDrawer({ onClose }: { onClose: () => void }) {
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = () => api.runs().then((r) => { if (alive) { setRuns(r); setLoaded(true); } }).catch(() => {});
    load();
    const t = setInterval(load, 3000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  return (
    <Drawer title="Recent activity" subtitle="Everything you’ve run, newest first" onClose={onClose}>
      {loaded && runs.length === 0 && <div className="empty">Nothing yet.</div>}
      {runs.map((r) => (
        <div key={r.id} className="run">
          <div className="head">
            <span className={`status ${r.status}`}>{r.status === 'skipped' ? 'already had it' : r.status}</span>
            <b>{LABEL[r.source] ?? r.source}</b>
            {r.vin && <span className="mono muted" style={{ fontSize: 12 }}>{r.vin}</span>}
            <span className="muted" style={{ marginLeft: 'auto', fontSize: 12 }}>{timeAgo(r.startedAt)}</span>
          </div>
          {r.message && <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>{r.message}</div>}
        </div>
      ))}
    </Drawer>
  );
}

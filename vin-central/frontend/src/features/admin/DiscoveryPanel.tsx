import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../../api/client';
import { timeAgo } from '../../lib/format';
import { useToast } from '../../ui/Toast';
import { Refresh } from '../../ui/icons';

const money = (n: any) => (n == null ? '—' : `$${Math.round(Number(n)).toLocaleString()}`);
const km = (n: any) => (n == null ? '—' : `${Number(n).toLocaleString()} km`);

/** Copart/IAAI lots that matched the sourcing criteria. */
export function DiscoveryPanel({ onSelectVin }: { onSelectVin: (vin: string) => void }) {
  const toast = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [stats, setStats] = useState<any>(null);
  const [filter, setFilter] = useState('new');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api.discoveryCandidates(filter).then((r) => setItems(r.items)).catch(() => {});
    api.discoveryStats().then(setStats).catch(() => {});
  }, [filter]);
  useEffect(load, [load]);

  async function scan() {
    setBusy(true);
    toast.info('Scanning Copart + IAAI inventory…');
    try {
      const r = await api.discoveryScan();
      toast.ok(r.started
        ? `Scanned ${r.scanned.toLocaleString()} lots — ${r.created} new candidate(s).`
        : r.message);
      load();
    } catch (e) {
      toast.err(e instanceof ApiError ? e.message : 'Scan failed.');
    } finally { setBusy(false); }
  }

  async function mark(id: number, status: string) {
    try {
      await api.setCandidateStatus(id, status);
      setItems((xs) => xs.filter((x) => x.id !== id));
      api.discoveryStats().then(setStats).catch(() => {});
    } catch { toast.err('Could not update.'); }
  }

  const counts: Record<string, number> = {};
  (stats?.byStatus ?? []).forEach((s: any) => (counts[s.status] = s.count));

  return (
    <>
      <div className="section-title">
        <h2>Buying candidates <span className="muted">· {stats?.total?.toLocaleString() ?? 0}</span></h2>
        <button className="btn btn-primary" onClick={scan} disabled={busy}>
          {busy ? <><span className="spin" /> Scanning…</> : <><Refresh size={15} /> Scan now</>}
        </button>
      </div>

      <div className="chiprow" style={{ marginBottom: 14 }}>
        {['new', 'enriched', 'dismissed', ''].map((s) => (
          <button key={s || 'all'} className={`chip2 ${filter === s ? 'active' : ''}`} onClick={() => setFilter(s)}>
            {s || 'All'}{counts[s] != null && ` · ${counts[s]}`}
          </button>
        ))}
      </div>

      <div className="card">
        <table className="mtable">
          <thead>
            <tr><th>Vehicle</th><th>Source</th><th>Damage</th><th>Odometer</th><th>Price</th><th>Found</th><th></th></tr>
          </thead>
          <tbody>
            {items.map((c) => (
              <tr key={c.id} className="clickable" onClick={() => onSelectVin(c.vin)}>
                <td>
                  <b>{[c.year, c.make].filter(Boolean).join(' ') || 'Unknown'}</b>
                  <div className="mono muted" style={{ fontSize: 11 }}>{c.vin}</div>
                </td>
                <td><span className="srctag ok">{c.source}</span></td>
                <td>{c.damage ?? '—'}</td>
                <td>{km(c.odometerKm)}</td>
                <td>{money(c.priceUsd)}</td>
                <td className="muted" style={{ fontSize: 12 }}>{timeAgo(c.foundAt)}</td>
                <td onClick={(e) => e.stopPropagation()}>
                  {c.status === 'new' && (
                    <button className="btn ghost danger" style={{ padding: '5px 10px', fontSize: 12 }}
                      onClick={() => mark(c.id, 'dismissed')}>Dismiss</button>
                  )}
                </td>
              </tr>
            ))}
            {!items.length && (
              <tr><td colSpan={7} className="empty">
                No {filter || ''} candidates. Press <b>Scan now</b> to check the inventory.
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

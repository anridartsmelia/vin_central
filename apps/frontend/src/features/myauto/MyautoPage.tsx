import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, waitForWorkerJob } from '../../api/client';
import type { MyautoAnalytics, MyautoListing, MyautoStats } from '../../api/types';
import { useToast } from '../../ui/Toast';
import { Search, Refresh, ExtLink, ListIcon, GridIcon, Car } from '../../ui/icons';
import { MyautoDrawer } from './MyautoDrawer';

const money = (n: number | null | undefined) =>
  n == null ? '—' : `$${Math.round(Number(n)).toLocaleString()}`;
const km = (n: number | null | undefined) =>
  n == null ? '—' : `${Number(n).toLocaleString()} km`;

/** Simple horizontal bar — no chart library needed. */
function Bars({
  data, labelKey, valueKey, format,
}: { data: any[]; labelKey: string; valueKey: string; format?: (v: number) => string }) {
  const max = Math.max(1, ...data.map((d) => Number(d[valueKey]) || 0));
  return (
    <div className="bars">
      {data.map((d, i) => {
        const v = Number(d[valueKey]) || 0;
        return (
          <div className="bar-row" key={i}>
            <span className="bar-label">{String(d[labelKey] ?? '—')}</span>
            <span className="bar-track"><span className="bar-fill" style={{ width: `${(v / max) * 100}%` }} /></span>
            <span className="bar-val">{format ? format(v) : v.toLocaleString()}</span>
          </div>
        );
      })}
      {data.length === 0 && <p className="muted" style={{ fontSize: 13 }}>No data yet.</p>}
    </div>
  );
}

/** Year distribution as a compact column chart. */
function YearChart({ data }: { data: { year: number; count: number }[] }) {
  const recent = data.filter((d) => d.year >= 2000);
  const max = Math.max(1, ...recent.map((d) => d.count));
  if (!recent.length) return <p className="muted" style={{ fontSize: 13 }}>No data yet.</p>;
  return (
    <div className="cols">
      {recent.map((d) => (
        <div className="col" key={d.year} title={`${d.year}: ${d.count} listings`}>
          <span className="col-fill" style={{ height: `${(d.count / max) * 100}%` }} />
          <span className="col-lbl">{String(d.year).slice(2)}</span>
        </div>
      ))}
    </div>
  );
}

export function MyautoPage() {
  const toast = useToast();
  const [stats, setStats] = useState<MyautoStats | null>(null);
  const [analytics, setAnalytics] = useState<MyautoAnalytics | null>(null);
  const [rows, setRows] = useState<MyautoListing[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [term, setTerm] = useState('');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [lastRun, setLastRun] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [layout, setLayout] = useState<'grid' | 'table'>(
    () => (localStorage.getItem('vc.myauto.layout') as 'grid' | 'table') || 'grid',
  );
  const setLayoutPersist = (l: 'grid' | 'table') => { setLayout(l); localStorage.setItem('vc.myauto.layout', l); };

  const load = useCallback(() => {
    api.myautoStats().then(setStats).catch(() => {});
    api.myautoAnalytics().then(setAnalytics).catch(() => {});
    api.myautoListings(search, page)
      .then((r) => { setRows(r.items); setTotal(r.total); })
      .catch(() => {});
  }, [search, page]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { const t = setTimeout(() => setSearch(term.trim()), 350); return () => clearTimeout(t); }, [term]);
  useEffect(() => setPage(1), [search]);

  /** Enqueue a myauto scrape on the worker fleet, then watch the job. */
  async function collectNew() {
    setBusy(true);
    setLastRun(null);
    try {
      const r = await api.myautoCollect(40);
      if (!r.started || !r.jobId) {
        toast.err(r.message || 'A run is already in progress.');
        return;
      }
      toast.info('Queued — a worker is checking myauto.ge for new listings…');
      const job = await waitForWorkerJob(r.jobId);
      if (job.status !== 'success') {
        toast.err(job.message || 'Collection failed — see Admin → Workers.');
        return;
      }
      const res = (job.result ?? {}) as { pages?: number; ingest?: { created?: number } };
      const created = res.ingest?.created ?? 0;
      const pages = res.pages ?? 0;
      const msg = created
        ? `Added ${created} new listing${created === 1 ? '' : 's'} (scanned ${pages} page${pages === 1 ? '' : 's'}).`
        : `No new listings — you're up to date (scanned ${pages} page${pages === 1 ? '' : 's'}).`;
      setLastRun(msg);
      toast.ok(msg);
      load();
    } catch (e) {
      toast.err(e instanceof ApiError ? e.message : 'Collection failed.');
    } finally {
      setBusy(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / 25));
  const coverage = stats?.catalogueTotal
    ? Math.min(100, Math.round((stats.stored / stats.catalogueTotal) * 100))
    : null;

  return (
    <main className="container">
      <div className="hero hero-page">
        <h1>myauto.ge market data</h1>
        <p className="lead">Georgian marketplace listings — prices, mileage and their own value estimate.</p>
        <button className="btn btn-primary" onClick={collectNew} disabled={busy} style={{ marginTop: 14 }}>
          {busy ? <><span className="spin" /> Checking for new listings…</> : <><Refresh size={16} /> Fetch new listings</>}
        </button>
        {lastRun && <p className="muted" style={{ marginTop: 10, fontSize: 13 }}>{lastRun}</p>}
      </div>

      {/* KPIs */}
      <div className="kpis">
        <div className="kpi"><span className="kpi-val">{(stats?.stored ?? 0).toLocaleString()}</span><span className="kpi-lbl">listings stored</span></div>
        <div className="kpi"><span className="kpi-val">{stats?.catalogueTotal ? stats.catalogueTotal.toLocaleString() : '—'}</span><span className="kpi-lbl">on myauto.ge</span></div>
        <div className="kpi"><span className="kpi-val">{coverage != null ? `${coverage}%` : '—'}</span><span className="kpi-lbl">coverage</span></div>
        <div className="kpi"><span className="kpi-val">{(stats?.withVinPrefix ?? 0).toLocaleString()}</span><span className="kpi-lbl">with VIN prefix</span></div>
      </div>

      {/* Charts */}
      <div className="grid2">
        <div className="card pad">
          <h3 className="cardtitle">Top makes</h3>
          <Bars data={analytics?.topMakes ?? []} labelKey="make" valueKey="count" />
        </div>
        <div className="card pad">
          <h3 className="cardtitle">Price ranges</h3>
          <Bars data={analytics?.priceBands ?? []} labelKey="band" valueKey="count" />
        </div>
        <div className="card pad">
          <h3 className="cardtitle">Listings by model year</h3>
          <YearChart data={analytics?.byYear ?? []} />
        </div>
        <div className="card pad">
          <h3 className="cardtitle">Biggest gaps vs. estimate</h3>
          <div className="deals">
            {(analytics?.deals ?? []).map((d) => (
              <a className="deal" key={d.carId} href={d.url ?? '#'} target="_blank" rel="noreferrer">
                <span className="deal-name">{d.year} {d.make} {d.model}</span>
                <span className="deal-price">{money(d.priceUsd)} <span className="muted">vs est. {money(d.predictedPrice)}</span></span>
                <span className="deal-gap">+{money(d.predictedPrice - d.priceUsd)}</span>
              </a>
            ))}
            {!analytics?.deals?.length && <p className="muted" style={{ fontSize: 13 }}>No data yet.</p>}
          </div>
        </div>
      </div>

      {/* Listings table */}
      <div className="section-title"><h2>Listings <span className="muted">· {total.toLocaleString()}</span></h2></div>
      <div className="mtoolbar">
        <div className="listsearch" style={{ marginBottom: 0, flex: 1 }}>
          <Search size={20} />
          <input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search by make or model…" />
          {term && <button className="clear" onClick={() => setTerm('')} aria-label="Clear">×</button>}
        </div>
        <div className="seg">
          <button className={layout === 'grid' ? 'active' : ''} onClick={() => setLayoutPersist('grid')} aria-label="Grid view"><GridIcon size={16} /></button>
          <button className={layout === 'table' ? 'active' : ''} onClick={() => setLayoutPersist('table')} aria-label="Table view"><ListIcon size={16} /></button>
        </div>
      </div>

      {rows.length === 0 && (
        <div className="card"><div className="empty">
          <div className="big"><Car size={40} /></div>
          {search ? `Nothing matches “${search}”.` : 'No listings yet — press “Fetch new listings”.'}
        </div></div>
      )}

      {layout === 'grid' && rows.length > 0 && (
        <div className="lgrid">
          {rows.map((r) => {
            const gap = r.predictedPrice && r.priceUsd ? Number(r.predictedPrice) - Number(r.priceUsd) : null;
            const good = gap != null && Number(r.priceUsd) > 500 && gap > 0;
            return (
              <div className="lcard" key={r.carId} onClick={() => setSelected(r.carId)}>
                <div className="lcard-img">
                  {r.thumbnail
                    ? <img src={r.thumbnail} alt="" loading="lazy" />
                    : <span className="noimg"><Car size={28} /></span>}
                  {!!r.photoCount && <span className="imgcount">{r.photoCount} photos</span>}
                  {r.forRent && <span className="rentflag">rental</span>}
                </div>
                <div className="lcard-body">
                  <div className="lcard-title">{r.year} {r.make} {r.model}</div>
                  <div className="lcard-price">
                    <b>{money(r.priceUsd)}</b>
                    {good && <span className="gapbadge">est. {money(r.predictedPrice)}</span>}
                  </div>
                  <div className="chips">
                    <span className="chip">{km(r.runKm)}</span>
                    {!!r.engineVolume && <span className="chip">{(r.engineVolume / 1000).toFixed(1)}L</span>}
                    {!!r.hp && <span className="chip">{r.hp} hp</span>}
                    {r.customsPassed && <span className="chip ok">cleared</span>}
                  </div>
                  <div className="lcard-foot">
                    <span className="muted">{r.orderDate?.slice(0, 10) ?? '—'}</span>
                    {r.vinPrefix && <span className="mono muted">VIN {r.vinPrefix}…</span>}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {layout === 'table' && rows.length > 0 && (
        <div className="card">
          <table className="mtable">
            <thead>
              <tr><th></th><th>Vehicle</th><th>Price</th><th>Estimate</th><th>Mileage</th><th>Listed</th><th></th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.carId} className="clickable" onClick={() => setSelected(r.carId)}>
                  <td style={{ width: 64 }}>
                    {r.thumbnail && <img className="tthumb" src={r.thumbnail} alt="" loading="lazy" />}
                  </td>
                  <td>
                    <b>{r.year} {r.make} {r.model}</b>
                    {r.vinPrefix && <div className="mono muted" style={{ fontSize: 11 }}>VIN {r.vinPrefix}…</div>}
                  </td>
                  <td>{money(r.priceUsd)}</td>
                  <td className="muted">{money(r.predictedPrice)}</td>
                  <td>{km(r.runKm)}</td>
                  <td className="muted" style={{ fontSize: 12 }}>{r.orderDate?.slice(0, 10) ?? '—'}</td>
                  <td onClick={(e) => e.stopPropagation()}>
                    {r.url && <a href={r.url} target="_blank" rel="noreferrer" className="muted"><ExtLink size={15} /></a>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {total > 25 && (
        <div className="card" style={{ marginTop: 12 }}>
          <div className="pager">
            <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>← Prev</button>
            <span>Page {page} of {totalPages}</span>
            <button disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Next →</button>
          </div>
        </div>
      )}

      {selected && <MyautoDrawer carId={selected} onClose={() => setSelected(null)} />}
    </main>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import { timeAgo } from '../../lib/format';
import { UsersPanel } from './UsersPanel';
import { SettingsPanel } from './SettingsPanel';
import { LayoutPanel } from './LayoutPanel';
import { DiscoveryPanel } from './DiscoveryPanel';
import { WorkersPanel } from './WorkersPanel';
import { AiAssessmentsPanel } from '../ai/AiAssessmentsPanel';

type Section = 'overview' | 'ai' | 'workers' | 'discovery' | 'users' | 'history' | 'settings' | 'layout';

const num = (n: any) => Number(n ?? 0).toLocaleString();

/** Horizontal bars, reused for coverage/health. */
function Bars({ rows }: { rows: { label: string; value: number; sub?: string; tone?: string }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="bars">
      {rows.map((r) => (
        <div className="bar-row" key={r.label}>
          <span className="bar-label">{r.label}</span>
          <span className="bar-track">
            <span className={`bar-fill ${r.tone ?? ''}`} style={{ width: `${(r.value / max) * 100}%` }} />
          </span>
          <span className="bar-val">{r.sub ?? num(r.value)}</span>
        </div>
      ))}
      {!rows.length && <p className="muted" style={{ fontSize: 13 }}>No data yet.</p>}
    </div>
  );
}

function DayChart({ data }: { data: { day: string; count: number }[] }) {
  const max = Math.max(1, ...data.map((d) => d.count));
  return (
    <div className="cols">
      {data.map((d) => (
        <div className="col" key={d.day} title={`${d.day}: ${d.count} lookups`}>
          <span className="col-fill" style={{ height: `${(d.count / max) * 100}%` }} />
          <span className="col-lbl">{d.day.slice(8)}</span>
        </div>
      ))}
    </div>
  );
}

export function AdminPage({ onSelectVin }: { onSelectVin: (vin: string) => void }) {
  const [section, setSection] = useState<Section>('overview');
  const [data, setData] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [term, setTerm] = useState('');

  const load = useCallback(() => {
    api.adminOverview().then(setData).catch(() => {});
  }, []);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (section !== 'history') return;
    const t = setTimeout(() => {
      api.adminLookups(term.trim()).then(setHistory).catch(() => {});
    }, 300);
    return () => clearTimeout(t);
  }, [section, term]);

  const u = data?.usage, c = data?.coverage, h = data?.health, cost = data?.cost;

  return (
    <main className="container">
      <div className="hero hero-page">
        <h1>Admin</h1>
        <p className="lead">Usage, data coverage, source health and team management.</p>
      </div>

      <div className="tabs" style={{ marginLeft: 0, marginBottom: 18, display: 'inline-flex' }}>
        <button className={`tab ${section === 'overview' ? 'active' : ''}`} onClick={() => setSection('overview')}>Overview</button>
        <button className={`tab ${section === 'ai' ? 'active' : ''}`} onClick={() => setSection('ai')}>AI assessments</button>
        <button className={`tab ${section === 'workers' ? 'active' : ''}`} onClick={() => setSection('workers')}>Workers</button>
        <button className={`tab ${section === 'discovery' ? 'active' : ''}`} onClick={() => setSection('discovery')}>Candidates</button>
        <button className={`tab ${section === 'users' ? 'active' : ''}`} onClick={() => setSection('users')}>Users</button>
        <button className={`tab ${section === 'history' ? 'active' : ''}`} onClick={() => setSection('history')}>Search history</button>
        <button className={`tab ${section === 'settings' ? 'active' : ''}`} onClick={() => setSection('settings')}>Settings</button>
        <button className={`tab ${section === 'layout' ? 'active' : ''}`} onClick={() => setSection('layout')}>Layout</button>
      </div>

      {section === 'overview' && (
        <>
          <div className="kpis">
            <div className="kpi"><span className="kpi-val">{num(u?.totalLookups)}</span><span className="kpi-lbl">VIN lookups</span></div>
            <div className="kpi"><span className="kpi-val">{num(c?.totalVehicles)}</span><span className="kpi-lbl">vehicles stored</span></div>
            <div className="kpi"><span className="kpi-val">{num(u?.activeUsers)}/{num(u?.totalUsers)}</span><span className="kpi-lbl">active users</span></div>
            <div className="kpi"><span className="kpi-val">{num(cost?.apiAuctionsCalls + cost?.carfaxReports)}</span><span className="kpi-lbl">paid calls made</span></div>
          </div>

          <div className="grid2">
            <div className="card pad">
              <h3 className="cardtitle">Lookups · last 14 days</h3>
              <DayChart data={u?.perDay ?? []} />
            </div>

            <div className="card pad">
              <h3 className="cardtitle">Data coverage by source</h3>
              <Bars rows={(c?.bySource ?? []).map((s: any) => ({ label: s.source, value: s.vins }))} />
            </div>

            <div className="card pad">
              <h3 className="cardtitle">Source health</h3>
              <Bars rows={(h?.bySource ?? []).map((s: any) => ({
                label: s.source, value: s.successRate,
                sub: `${s.successRate}%`, tone: s.failed > 0 ? 'warn' : 'good',
              }))} />
              {(h?.deadLetters?.length ?? 0) > 0 && (
                <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>
                  {h.deadLetters.length} job(s) in the dead-letter queue.
                </p>
              )}
            </div>

            <div className="card pad">
              <h3 className="cardtitle">Cost &amp; quota</h3>
              <dl className="facts">
                <div style={{ display: 'contents' }}><dt>API Auctions calls</dt><dd>{num(cost?.apiAuctionsCalls)}</dd></div>
                <div style={{ display: 'contents' }}><dt>CarFax reports</dt><dd>{num(cost?.carfaxReports)}</dd></div>
                <div style={{ display: 'contents' }}><dt>Quota left</dt><dd>{cost?.quotaRemaining != null ? num(cost.quotaRemaining) : '—'}</dd></div>
                <div style={{ display: 'contents' }}><dt>Free sources</dt><dd className="muted">{(cost?.freeSources ?? []).join(', ')}</dd></div>
              </dl>
            </div>

            <div className="card pad">
              <h3 className="cardtitle">Most active users</h3>
              <Bars rows={(u?.topUsers ?? []).map((t: any) => ({
                label: t.name || t.email, value: t.lookups, sub: `${t.lookups}`,
              }))} />
            </div>

            <div className="card pad">
              <h3 className="cardtitle">Most searched VINs</h3>
              <div className="deals">
                {(u?.topVins ?? []).map((v: any) => (
                  <div className="deal" key={v.vin} style={{ cursor: 'pointer' }} onClick={() => onSelectVin(v.vin)}>
                    <span className="deal-name">{[v.year, v.make, v.model].filter(Boolean).join(' ') || v.vin}</span>
                    <span className="muted mono" style={{ fontSize: 11 }}>{v.vin}</span>
                    <span className="deal-gap">{v.lookups}×</span>
                  </div>
                ))}
                {!(u?.topVins ?? []).length && <p className="muted" style={{ fontSize: 13 }}>No lookups yet.</p>}
              </div>
            </div>
          </div>

          {(h?.recentErrors?.length ?? 0) > 0 && (
            <>
              <div className="section-title"><h2>Recent failures</h2></div>
              <div className="card">
                {h.recentErrors.map((e: any) => (
                  <div className="lookup" key={e.id} style={{ cursor: 'default' }}>
                    <div className="grow" style={{ minWidth: 0 }}>
                      <div className="name">{e.source}{e.vin ? ` · ${e.vin}` : ''}</div>
                      <div className="muted" style={{ fontSize: 12 }}>{e.message}</div>
                    </div>
                    <span className="muted" style={{ fontSize: 12 }}>{timeAgo(e.startedAt)}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}

      {section === 'ai' && <AiAssessmentsPanel onSelectVin={onSelectVin} />}

      {section === 'workers' && <WorkersPanel />}

      {section === 'discovery' && <DiscoveryPanel onSelectVin={onSelectVin} />}

      {section === 'users' && <UsersPanel />}

      {section === 'settings' && <SettingsPanel />}
      {section === 'layout' && <LayoutPanel />}

      {section === 'history' && (
        <>
          <div className="listsearch">
            <input value={term} onChange={(e) => setTerm(e.target.value)}
              placeholder="Filter by VIN, user email, make or model…" />
            {term && <button className="clear" onClick={() => setTerm('')} aria-label="Clear">×</button>}
          </div>
          <div className="card">
            <table className="mtable">
              <thead>
                <tr><th>User</th><th>VIN</th><th>Vehicle</th><th>Status</th><th>Times</th><th>Last</th></tr>
              </thead>
              <tbody>
                {history.map((r, i) => (
                  <tr key={i} className="clickable" onClick={() => onSelectVin(r.vin)}>
                    <td>
                      <b style={{ fontSize: 13 }}>{r.name || r.email}</b>
                      <div className="muted" style={{ fontSize: 11 }}>{r.role}</div>
                    </td>
                    <td className="mono" style={{ fontSize: 12 }}>{r.vin}</td>
                    <td>{[r.year, r.make, r.model].filter(Boolean).join(' ') || <span className="muted">—</span>}</td>
                    <td>{r.status && <span className={`vstatus ${r.status}`}>{r.status}</span>}</td>
                    <td>{r.lookupCount}×</td>
                    <td className="muted" style={{ fontSize: 12 }}>{timeAgo(r.lastLookedUpAt)}</td>
                  </tr>
                ))}
                {!history.length && (
                  <tr><td colSpan={6} className="empty">No lookups recorded yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </main>
  );
}

import { useEffect, useState } from 'react';
import { api, ApiError } from '../../api/client';
import { useToast } from '../../ui/Toast';

/** Spend cap + sourcing criteria — the two admin-configurable policies. */
export function SettingsPanel() {
  const toast = useToast();
  const [spend, setSpend] = useState<any>(null);
  const [criteria, setCriteria] = useState<any>(null);
  const [capUsd, setCapUsd] = useState('');
  const [perUserUsd, setPerUserUsd] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => {
    api.spendStatus()
      .then((s) => {
        setSpend(s);
        setCapUsd(String(s.capUsd));
        setPerUserUsd(String(s.cap?.perUserMonthlyUsd ?? 0));
      })
      .catch(() => {});
    api.settings().then((s) => setCriteria(s.sourcingCriteria)).catch(() => {});
  };
  useEffect(load, []);

  async function saveCap(enabled?: boolean) {
    setBusy(true);
    try {
      await api.setSpendCap({
        monthlyUsd: Number(capUsd) || 0,
        perUserMonthlyUsd: Number(perUserUsd) || 0,
        ...(enabled !== undefined ? { enabled } : {}),
      });
      toast.ok('Spend cap updated.');
      load();
    } catch (e) {
      toast.err(e instanceof ApiError ? e.message : 'Could not save.');
    } finally { setBusy(false); }
  }

  async function saveCriteria(patch: any) {
    setBusy(true);
    try {
      const next = await api.setCriteria(patch);
      setCriteria(next);
      toast.ok('Sourcing criteria updated.');
    } catch (e) {
      toast.err(e instanceof ApiError ? e.message : 'Could not save.');
    } finally { setBusy(false); }
  }

  if (!spend || !criteria) return <div className="empty"><span className="spin" /> Loading…</div>;

  return (
    <>
      {/* ---- Spend cap ---- */}
      <div className="section-title"><h2>Spend cap</h2></div>
      <div className="card pad">
        <div className="kpis" style={{ marginBottom: 16 }}>
          <div className="kpi"><span className="kpi-val">${spend.spentUsd.toFixed(2)}</span><span className="kpi-lbl">all sources, this month</span></div>
          <div className="kpi"><span className="kpi-val">${spend.capUsd}</span><span className="kpi-lbl">monthly cap</span></div>
          <div className="kpi"><span className="kpi-val">{spend.remainingUsd != null ? `$${spend.remainingUsd.toFixed(2)}` : '∞'}</span><span className="kpi-lbl">remaining</span></div>
          <div className="kpi"><span className={`kpi-val ${spend.blocked ? 'danger' : ''}`}>{spend.blocked ? 'BLOCKED' : 'OK'}</span><span className="kpi-lbl">paid calls</span></div>
        </div>

        <div className="capbar" title={`${spend.percentUsed}% of cap used`}>
          <span className={`capbar-fill ${spend.percentUsed > 90 ? 'bad' : spend.percentUsed > 70 ? 'warn' : ''}`}
            style={{ width: `${spend.percentUsed}%` }} />
        </div>
        {spend.blocked && (
          <p className="loginerr" style={{ marginTop: 12 }}>
            Cap reached — paid sources (API Auctions, CarFax) are blocked. Free sources still work.
          </p>
        )}

        <div className="actions" style={{ marginTop: 14, alignItems: 'center' }}>
          <label className="field" style={{ marginBottom: 0 }}>
            <span>Monthly cap (USD)</span>
            <input type="number" min={0} step="1" value={capUsd} onChange={(e) => setCapUsd(e.target.value)} style={{ width: 140 }} />
          </label>
          {/* The shared cap alone could not stop one person consuming the whole
              budget, and a single VIN search costs about a dollar. 0 = no
              individual limit. */}
          <label className="field" style={{ marginBottom: 0 }}>
            <span>Per-person allowance (USD)</span>
            <input type="number" min={0} step="1" value={perUserUsd}
              onChange={(e) => setPerUserUsd(e.target.value)} style={{ width: 160 }}
              title="Each user's own monthly ceiling. 0 means no individual limit." />
          </label>
          <button className="btn btn-primary" disabled={busy} onClick={() => saveCap()}>Save cap</button>
          <button className="btn ghost" disabled={busy} onClick={() => saveCap(!spend.cap.enabled)}>
            {spend.cap.enabled ? 'Disable cap' : 'Enable cap'}
          </button>
        </div>

        {spend.byUser?.length > 0 && (
          <>
            <div className="attr-name" style={{ marginTop: 16 }}>Spent this month, by person</div>
            <dl className="facts">
              {spend.byUser.map((u: any) => (
                <div key={u.email} style={{ display: 'contents' }}>
                  <dt>{u.email}</dt>
                  <dd>
                    ${u.usd.toFixed(2)}
                    {spend.cap?.perUserMonthlyUsd
                      ? ` of $${spend.cap.perUserMonthlyUsd}`
                      : ''}
                  </dd>
                </div>
              ))}
            </dl>
          </>
        )}

        {spend.bySource?.length > 0 && (
          <dl className="facts" style={{ marginTop: 14 }}>
            {spend.bySource.map((b: any) => (
              <div key={b.source} style={{ display: 'contents' }}>
                <dt>{b.source}</dt><dd>${b.usd.toFixed(2)} · {b.calls} call{b.calls === 1 ? '' : 's'}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>

      {/* ---- Sourcing criteria ---- */}
      <div className="section-title"><h2>Sourcing criteria</h2>
        <span className="muted" style={{ fontSize: 12 }}>used by the hourly Copart/IAAI watch</span>
      </div>
      <div className="card pad">
        <div className="critgrid">
          <label className="field"><span>Year from</span>
            <input type="number" defaultValue={criteria.yearFrom ?? ''}
              onBlur={(e) => saveCriteria({ yearFrom: e.target.value ? Number(e.target.value) : null })} /></label>
          <label className="field"><span>Year to</span>
            <input type="number" defaultValue={criteria.yearTo ?? ''}
              onBlur={(e) => saveCriteria({ yearTo: e.target.value ? Number(e.target.value) : null })} /></label>
          <label className="field"><span>Max price (USD)</span>
            <input type="number" defaultValue={criteria.priceMaxUsd ?? ''}
              onBlur={(e) => saveCriteria({ priceMaxUsd: e.target.value ? Number(e.target.value) : null })} /></label>
          <label className="field"><span>Max odometer (km)</span>
            <input type="number" defaultValue={criteria.odometerMaxKm ?? ''}
              onBlur={(e) => saveCriteria({ odometerMaxKm: e.target.value ? Number(e.target.value) : null })} /></label>
          <label className="field"><span>Makes (comma separated, blank = any)</span>
            <input defaultValue={(criteria.makes ?? []).join(', ')}
              onBlur={(e) => saveCriteria({ makes: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} /></label>
          <label className="field"><span>Exclude damage types</span>
            <input defaultValue={(criteria.excludeDamage ?? []).join(', ')}
              onBlur={(e) => saveCriteria({ excludeDamage: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} /></label>
        </div>
        <button className="btn ghost" disabled={busy} onClick={() => saveCriteria({ enabled: !criteria.enabled })}>
          {criteria.enabled ? 'Pause watching' : 'Resume watching'}
        </button>
        <span className="muted" style={{ marginLeft: 10, fontSize: 12 }}>
          {criteria.enabled ? 'Scanning hourly.' : 'Paused — no automatic scans.'}
        </span>
      </div>
    </>
  );
}

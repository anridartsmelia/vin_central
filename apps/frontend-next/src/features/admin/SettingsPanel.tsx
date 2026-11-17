import { useEffect, useState } from 'react';
import { api } from '../../legacy/vc/api/client';
import { useToast } from '../../legacy/vc/ui/Toast';
import { useT, useTp } from '../../kit/i18n';
import { LoadingState } from '../../kit/ui';
import { errorText } from '../../legacy/vc/lib/errorText';
import { LoadFailed } from '../../legacy/vc/ui/LoadFailed';
import { sourceName } from './plain';

/** A criteria field's value unchanged? Numbers may come back as text, lists in any spacing. */
function sameValue(a: unknown, b: unknown): boolean {
  const norm = (v: unknown) => (v == null || v === '' ? '' : Array.isArray(v) ? v.map((x) => String(x).trim()).join(',') : String(v).trim());
  return norm(a) === norm(b);
}

/**
 * Spend cap + sourcing criteria — the two admin-configurable policies.
 * `only` shows one of them (#/admin/spend shows the spend cap, #/admin/settings both).
 */
export function SettingsPanel({ only }: { only?: 'spend' | 'criteria' } = {}) {
  const t = useT();
  const tp = useTp();
  const toast = useToast();
  const [spend, setSpend] = useState<any>(null);
  const [criteria, setCriteria] = useState<any>(null);
  const [capUsd, setCapUsd] = useState('');
  const [perUserUsd, setPerUserUsd] = useState('');
  const [busy, setBusy] = useState(false);
  // fefix1: a failed load is said (with Try again); it used to read "Loading the spend cap" for ever.
  const [loadErr, setLoadErr] = useState<unknown>(null);
  const couldNotSave = (e: unknown) => errorText(e, { en: t('Could not save.'), ka: t('Could not save.') });

  const load = () => {
    setLoadErr(null);
    if (only !== 'criteria') {
      api.spendStatus()
        .then((s) => {
          setSpend(s);
          setCapUsd(String(s.capUsd));
          setPerUserUsd(String(s.cap?.perUserMonthlyUsd ?? 0));
        })
        .catch((e) => setLoadErr(e));
    }
    if (only !== 'spend') api.settings().then((s) => setCriteria(s.sourcingCriteria)).catch((e) => setLoadErr(e));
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
      toast.ok(t('Spend cap updated.'));
      load();
    } catch (e) {
      toast.err(couldNotSave(e));
    } finally { setBusy(false); }
  }

  /** fefix1: leaving a field saves only when its value changed (every blur used to save and say so). */
  function saveIfChanged(field: string, next: unknown) {
    if (sameValue(criteria?.[field], next)) return;
    saveCriteria({ [field]: next });
  }

  async function saveCriteria(patch: any) {
    setBusy(true);
    try {
      const next = await api.setCriteria(patch);
      setCriteria(next);
      toast.ok(t('Sourcing criteria updated.'));
    } catch (e) {
      toast.err(couldNotSave(e));
    } finally { setBusy(false); }
  }

  if ((only !== 'criteria' && !spend) || (only !== 'spend' && !criteria)) {
    const what = only === 'spend' ? t('the spend cap') : t('the settings');
    if (loadErr != null) return <LoadFailed what={what} error={loadErr} onRetry={load} />;
    return <LoadingState what={what} onRetry={load} />;
  }

  return (
    <>
      {only !== 'criteria' && (<>
      {/* ---- Spend cap ---- */}
      <div className="section-title"><h2>{t('Spend cap')}</h2></div>
      <div className="card pad">
        <div className="kpis" style={{ marginBottom: 16 }}>
          <div className="kpi"><span className="kpi-val">${spend.spentUsd.toFixed(2)}</span><span className="kpi-lbl">{t('all sources, this month')}</span></div>
          <div className="kpi"><span className="kpi-val">${spend.capUsd}</span><span className="kpi-lbl">{t('monthly cap')}</span></div>
          <div className="kpi"><span className="kpi-val">{spend.remainingUsd != null ? `$${spend.remainingUsd.toFixed(2)}` : '∞'}</span><span className="kpi-lbl">{t('remaining')}</span></div>
          <div className="kpi"><span className={`kpi-val ${spend.blocked ? 'danger' : ''}`}>{spend.blocked ? t('BLOCKED') : t('OK')}</span><span className="kpi-lbl">{t('paid calls')}</span></div>
        </div>

        <div className="capbar" title={`${spend.percentUsed}% of cap used`}>
          <span className={`capbar-fill ${spend.percentUsed > 90 ? 'bad' : spend.percentUsed > 70 ? 'warn' : ''}`}
            style={{ width: `${spend.percentUsed}%` }} />
        </div>
        {spend.blocked && (
          <p className="loginerr" style={{ marginTop: 12 }}>
            {t('Cap reached: paid sources (API Auctions, CarFax) are blocked. Free sources still work.')}
          </p>
        )}

        <div className="actions" style={{ marginTop: 14, alignItems: 'center' }}>
          <label className="field" style={{ marginBottom: 0 }}>
            <span>{t('Monthly cap (USD)')}</span>
            <input type="number" min={0} step="1" value={capUsd} onChange={(e) => setCapUsd(e.target.value)} style={{ width: 140 }} />
          </label>
          {/* The shared cap alone could not stop one person consuming the whole
              budget, and a single VIN search costs about a dollar. 0 = no
              individual limit. */}
          <label className="field" style={{ marginBottom: 0 }}>
            <span>{t('Per-person allowance (USD)')}</span>
            <input type="number" min={0} step="1" value={perUserUsd}
              onChange={(e) => setPerUserUsd(e.target.value)} style={{ width: 160 }}
              title={t("Each user's own monthly ceiling. 0 means no individual limit.")} />
          </label>
          <button className="btn btn-primary" disabled={busy} onClick={() => saveCap()}>{t('Save cap')}</button>
          <button className="btn ghost" disabled={busy} onClick={() => saveCap(!spend.cap.enabled)}>
            {spend.cap.enabled ? t('Switch the cap off') : t('Switch the cap on')}
          </button>
        </div>

        {spend.byUser?.length > 0 && (
          <>
            <div className="attr-name" style={{ marginTop: 16 }}>{t('Spent this month, by person')}</div>
            <dl className="facts">
              {spend.byUser.map((u: any) => (
                <div key={u.email} style={{ display: 'contents' }}>
                  <dt>{u.email}</dt>
                  <dd>
                    ${u.usd.toFixed(2)}
                    {spend.cap?.perUserMonthlyUsd
                      ? ` ${tp('of {usd}', { usd: '$' + spend.cap.perUserMonthlyUsd })}`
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
                <dt>{sourceName(b.source)}</dt><dd>${b.usd.toFixed(2)} · {tp(b.calls === 1 ? '{n} call' : '{n} calls', { n: b.calls })}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
      </>)}

      {only !== 'spend' && (<>
      {/* ---- Sourcing criteria ---- */}
      <div className="section-title"><h2>{t('Sourcing criteria')}</h2>
        <span className="muted" style={{ fontSize: 12 }}>{t('used by the hourly Copart/IAAI watch')}</span>
      </div>
      <div className="card pad">
        <div className="critgrid">
          <label className="field"><span>{t('Year from')}</span>
            <input type="number" defaultValue={criteria.yearFrom ?? ''}
              onBlur={(e) => saveIfChanged('yearFrom', e.target.value ? Number(e.target.value) : null)} /></label>
          <label className="field"><span>{t('Year to')}</span>
            <input type="number" defaultValue={criteria.yearTo ?? ''}
              onBlur={(e) => saveIfChanged('yearTo', e.target.value ? Number(e.target.value) : null)} /></label>
          <label className="field"><span>{t('Max price (USD)')}</span>
            <input type="number" defaultValue={criteria.priceMaxUsd ?? ''}
              onBlur={(e) => saveIfChanged('priceMaxUsd', e.target.value ? Number(e.target.value) : null)} /></label>
          <label className="field"><span>{t('Max odometer (km)')}</span>
            <input type="number" defaultValue={criteria.odometerMaxKm ?? ''}
              onBlur={(e) => saveIfChanged('odometerMaxKm', e.target.value ? Number(e.target.value) : null)} /></label>
          <label className="field"><span>{t('Makes (comma separated, blank = any)')}</span>
            <input defaultValue={(criteria.makes ?? []).join(', ')}
              onBlur={(e) => saveIfChanged('makes', e.target.value.split(',').map((x) => x.trim()).filter(Boolean))} /></label>
          <label className="field"><span>{t('Exclude damage types')}</span>
            <input defaultValue={(criteria.excludeDamage ?? []).join(', ')}
              onBlur={(e) => saveIfChanged('excludeDamage', e.target.value.split(',').map((x) => x.trim()).filter(Boolean))} /></label>
        </div>
        <button className="btn ghost" disabled={busy} onClick={() => saveCriteria({ enabled: !criteria.enabled })}>
          {criteria.enabled ? t('Pause watching') : t('Resume watching')}
        </button>
        <span className="muted" style={{ marginLeft: 10, fontSize: 12 }}>
          {criteria.enabled ? t('Scanning hourly.') : t('Paused: no automatic scans.')}
        </span>
      </div>
      </>)}
    </>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../legacy/vc/api/client';
import { errorText } from '../../legacy/vc/lib/errorText';
import { LoadFailed } from '../../legacy/vc/ui/LoadFailed';
import { count, usd } from '../../kit/fmt';
import { sourceName } from './plain';
import { damageWords } from '../../kit/auction';
import { timeAgo } from '../../legacy/vc/lib/format';
import { useToast } from '../../legacy/vc/ui/Toast';
import { Refresh } from '../../legacy/vc/ui/icons';
import { useLang, useT, useTp } from '../../kit/i18n';
import { OffNote, useOffReason, useSourceStatus } from './sourceStatus';

/* i18n:keys */
const FILTER_LABEL: Record<string, string> = { new: 'new', enriched: 'enriched', dismissed: 'dismissed', '': 'All' };
/* i18n:end */
// fefix1: separators written by the kit (the same in every browser), not by the browser's own number format.
const money = (n: any) => (n == null || !Number.isFinite(Number(n)) ? '—' : usd(Number(n)));
const km = (n: any) => (n == null || !Number.isFinite(Number(n)) ? '—' : `${count(Number(n))} km`);

/** Copart/IAAI lots that matched the sourcing criteria. */
export function DiscoveryPanel({ onSelectVin }: { onSelectVin: (vin: string) => void }) {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  const toast = useToast();
  const [items, setItems] = useState<any[] | null>(null);
  // fefix1: a failed load is said (with Try again), not "No candidates"; only the newest filter's answer is shown.
  const [loadErr, setLoadErr] = useState<unknown>(null);
  const seq = useRef(0);
  const [stats, setStats] = useState<any>(null);
  const [filter, setFilter] = useState('new');
  const [busy, setBusy] = useState(false);
  // GET /api/collect/status: without scrapers the backend refuses a scan (503), so the button is off with the reason.
  const off = useSourceStatus()?.scrapers === false;
  const offReason = useOffReason();

  const load = useCallback(() => {
    const mine = ++seq.current;
    setLoadErr(null);
    // The rows on screen belong to the filter that was chosen; another filter's rows never stand in for them.
    setItems(null);
    api.discoveryCandidates(filter).then(
      (r) => { if (mine === seq.current) setItems(r.items ?? []); },
      (e) => { if (mine === seq.current) { setItems(null); setLoadErr(e); } },
    );
    api.discoveryStats().then(setStats).catch(() => {});
  }, [filter]);
  useEffect(load, [load]);

  async function scan() {
    setBusy(true);
    toast.info(t('Scanning Copart + IAAI inventory…'));
    try {
      const r = await api.discoveryScan();
      toast.ok(r.started
        ? tp('Scanned {n} lots: {m} new candidate(s).', { n: count(Number(r.scanned) || 0), m: r.created })
        : (lang === 'ka' ? t('The scan did not start.') : (r.message || t('The scan did not start.'))));
      load();
    } catch (e) {
      toast.err(errorText(e, { en: t('Scan failed.'), ka: t('Scan failed.') }));
    } finally { setBusy(false); }
  }

  async function mark(id: number, status: string) {
    try {
      await api.setCandidateStatus(id, status);
      setItems((xs) => (xs ?? []).filter((x) => x.id !== id));
      api.discoveryStats().then(setStats).catch(() => {});
    } catch (e) { toast.err(errorText(e, { en: t('Could not update.'), ka: t('Could not update.') })); }
  }

  const counts: Record<string, number> = {};
  (stats?.byStatus ?? []).forEach((s: any) => (counts[s.status] = s.count));

  return (
    <>
      <div className="section-title">
        <h2>{t('Buying candidates')} <span className="muted">· {count(Number(stats?.total ?? 0))}</span></h2>
        <button className="btn btn-primary" onClick={scan} disabled={busy || off} title={off ? offReason : undefined}>
          {busy ? <><span className="spin" /> {t('Scanning…')}</> : <><Refresh size={15} /> {t('Scan now')}</>}
        </button>
      </div>

      {off && (
        <div style={{ marginBottom: 14 }}>
          <OffNote what={t('Scanning Copart and IAAI needs the scrapers, which do not run on this instance. Candidates found earlier are still listed.')} />
        </div>
      )}

      <div className="chiprow" style={{ marginBottom: 14 }}>
        {['new', 'enriched', 'dismissed', ''].map((s) => (
          <button key={s || 'all'} className={`chip2 ${filter === s ? 'active' : ''}`} onClick={() => setFilter(s)}>
            {t(FILTER_LABEL[s])}{counts[s] != null && ` · ${counts[s]}`}
          </button>
        ))}
      </div>

      {loadErr != null && <LoadFailed what={t('the buying candidates')} error={loadErr} onRetry={load} />}
      {items == null && loadErr == null && <div className="card"><div className="empty"><span className="spin" /> {t('Loading…')}</div></div>}
      {items != null && <div className="card adm-cards">
        <table className="mtable">
          <thead>
            <tr><th>{t('Car')}</th><th>{t('Source')}</th><th>{t('Damage')}</th><th>{t('Odometer')}</th><th>{t('Price')}</th><th>{t('Found')}</th><th><span className="dl-sr-only">{t('Actions')}</span></th></tr>
          </thead>
          <tbody>
            {items.map((c) => (
              <tr key={c.id} className="clickable" onClick={() => onSelectVin(c.vin)}>
                <td className="adm-primary">
                  <b>{[c.year, c.make].filter(Boolean).join(' ') || t('Unknown')}</b>
                  <div className="mono muted" style={{ fontSize: 11 }}>{c.vin}</div>
                </td>
                <td data-label={t('Source')}><span className="srctag ok">{sourceName(c.source)}</span></td>
                <td data-label={t('Damage')}>{(() => { const w = damageWords(c.damage); return w ? (lang === 'ka' ? w.ka : w.en) : '—'; })()}</td>
                <td data-label={t('Odometer')}>{km(c.odometerKm)}</td>
                <td data-label={t('Price')} className="mono">{money(c.priceUsd)}</td>
                <td data-label={t('Found')} className="muted" style={{ fontSize: 12 }}>{timeAgo(c.foundAt)}</td>
                <td data-label="" onClick={(e) => e.stopPropagation()}>
                  {c.status === 'new' && (
                    <button className="btn ghost danger" style={{ padding: '5px 10px', fontSize: 12 }}
                      onClick={() => mark(c.id, 'dismissed')}>{t('Dismiss')}</button>
                  )}
                </td>
              </tr>
            ))}
            {!items.length && (
              <tr><td colSpan={7} className="empty">
                {off ? t('No candidates here yet.') : t('No candidates here yet. Press Scan now to check the inventory.')}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>}
    </>
  );
}

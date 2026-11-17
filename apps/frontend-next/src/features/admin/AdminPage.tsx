import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { api } from '../../legacy/vc/api/client';
import { timeAgo } from '../../legacy/vc/lib/format';
import { useAuth } from '../../legacy/vc/auth/AuthContext';
import { useRoute } from '../../kit/route';
import { useT, useTp } from '../../kit/i18n';
import { UsersPanel } from './UsersPanel';
import { SettingsPanel } from './SettingsPanel';
import { LayoutPanel } from './LayoutPanel';
import { DiscoveryPanel } from './DiscoveryPanel';
import { WorkersPanel } from './WorkersPanel';
import { ActivityPanel } from './ActivityPanel';
import { ToolsPanel } from './ToolsPanel';
import { CollectHero } from './CollectHero';
import { openVin } from './openVin';
import AdminHeader from './AdminHeader';
import { LoadingState, StatRow, StatTile } from '../../kit/ui';
import { SECTIONS } from './sections';
import { plainError, sourceLabel, sourceName } from './plain';
import { count } from '../../kit/fmt';
import { LoadFailed } from '../../legacy/vc/ui/LoadFailed';
import { ROLE_LABEL, isRole } from '../../auth/roles';
import type { Section } from './sections';

export { SECTIONS };
export type { Section };

/**
 * The admin area (#/admin and #/admin/<section>), ported from vin-central's AdminPage plus its
 * header drawers (Tools, Activity) and the Collect box. vin-central switched sections in local
 * state; here each section is an address, so it can be bookmarked and shared.
 *
 * vin-central's "AI assessments" tab (features/ai) belongs to the AI port and is not here.
 */
// fefix1: separators written by the kit (the same in every browser), not by the browser's own number format.
const num = (n: any) => count(Number(n ?? 0));

/* i18n:keys */
/** A look-up's gathering status (gathering/status.ts) as the history table says it. */
const LOOKUP_STATUS: Record<string, string> = {
  pending: 'Queued', gathering: 'Gathering', ready: 'Ready', partial: 'Partial', error: 'Failed',
};
/* i18n:end */

/** Enter and Space open it, as on a button (fefix1: the rows below were mouse-only). */
const keyOpen = (open: () => void) => ({
  tabIndex: 0,
  onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } },
});

/** Horizontal bars, reused for coverage/health. */
function Bars({ rows }: { rows: { label: string; value: number; sub?: string; tone?: string }[] }) {
  const t = useT();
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
      {!rows.length && <p className="muted" style={{ fontSize: 13 }}>{t('No data yet.')}</p>}
    </div>
  );
}

function DayChart({ data }: { data: { day: string; count: number }[] }) {
  const tp = useTp();
  const max = Math.max(1, ...data.map((d) => d.count));
  return (
    <div className="cols">
      {data.map((d) => (
        <div className="col" key={d.day} title={tp('{day}: {n} lookups', { day: d.day, n: d.count })}>
          <span className="col-fill" style={{ height: `${(d.count / max) * 100}%` }} />
          <span className="col-lbl">{d.day.slice(8)}</span>
        </div>
      ))}
    </div>
  );
}

export function AdminPage() {
  const t = useT();
  const tp = useTp();
  const route = useRoute();
  const { atLeast } = useAuth();
  const onSelectVin = openVin;
  const visible = SECTIONS.filter((s) => atLeast(s.min));
  const asked = (route.path[1] ?? 'overview') as Section;
  const section: Section | null = SECTIONS.some((s) => s.id === asked) ? asked : null;
  const allowed = section != null && visible.some((s) => s.id === section);
  const [data, setData] = useState<any>(null);
  // fefix1: a failed request is said (with Try again); it used to read as "Loading" for ever and a row of zeros.
  const [dataErr, setDataErr] = useState<unknown>(null);
  const [history, setHistory] = useState<any[] | null>(null);
  const [historyErr, setHistoryErr] = useState<unknown>(null);
  const [historyTick, setHistoryTick] = useState(0);
  const historySeq = useRef(0);
  const [term, setTerm] = useState('');

  const load = useCallback(() => {
    setDataErr(null);
    api.adminOverview().then((d) => { setData(d); setDataErr(null); }, (e) => { setData(null); setDataErr(e); });
  }, []);
  useEffect(() => { if (section === 'overview' && allowed) load(); }, [load, section, allowed]);

  useEffect(() => {
    if (section !== 'history' || !allowed) return;
    const t = setTimeout(() => {
      // Only the newest filter may write: a slow answer for an older one never replaces it.
      const mine = ++historySeq.current;
      setHistoryErr(null);
      api.adminLookups(term.trim()).then(
        (rows) => { if (mine === historySeq.current) setHistory(rows); },
        (e) => { if (mine === historySeq.current) { setHistory(null); setHistoryErr(e); } },
      );
    }, 300);
    return () => clearTimeout(t);
  }, [section, term, allowed, historyTick]);
  const roleWord = (r: string) => (isRole(r) ? t(ROLE_LABEL[r]) : r);
  const statusWord = (s: string) => (LOOKUP_STATUS[s] ? t(LOOKUP_STATUS[s]) : s);

  const u = data?.usage, c = data?.coverage, h = data?.health, cost = data?.cost;

  return (
    <main className="container adm-main">
      {/* An expert only reaches #/admin/collect, so they get that page's own title, not the admin one */}
      {section === 'collect' && !atLeast('admin')
        ? <AdminHeader active="collect" title={t('Collect a VIN')} sub={t('Gather what the sources know about one car.')} />
        : <AdminHeader active={section} title={t('Admin')}
            sub={t('Usage, data coverage, source health and team management.')}
            source={t('Read live from the platform database when the page opens.')} />}

      {!allowed && (
        <div className="card pad">
          <p style={{ margin: 0 }}>
            {section == null ? t('There is no such admin page.') : t('Your role cannot open this admin page.')}
          </p>
        </div>
      )}

      {allowed && section === 'overview' && (
        <>
          {!data && dataErr == null && <LoadingState what={t('the admin overview')} onRetry={load} />}
          {!data && dataErr != null && <LoadFailed what={t('the admin overview')} error={dataErr} onRetry={load} />}
          {data && <>
          <div className="adm-stats">
            <StatRow>
              <StatTile label={t('VIN lookups')} value={num(u?.totalLookups)} sub={t('searches by everyone, all time')} />
              <StatTile label={t('cars stored')} value={num(c?.totalVehicles)} sub={t('cars the platform holds data on')} />
              <StatTile label={t('active users')} value={`${num(u?.activeUsers)} / ${num(u?.totalUsers)}`} sub={t('accounts switched on, of all accounts')} />
              <StatTile label={t('paid calls made')} value={num((cost?.apiAuctionsCalls ?? 0) + (cost?.carfaxReports ?? 0))} sub={t('API Auctions and CarFax together; each one cost money')} />
            </StatRow>
          </div>

          <div className="grid2">
            <div className="card pad">
              <h3 className="cardtitle">{t('Lookups · last 14 days')}</h3>
              <DayChart data={u?.perDay ?? []} />
            </div>

            <div className="card pad">
              <h3 className="cardtitle">{t('Data coverage by source')}</h3>
              <Bars rows={(c?.bySource ?? []).map((s: any) => ({ label: sourceName(s.source), value: s.vins }))} />
            </div>

            <div className="card pad">
              <h3 className="cardtitle">{t('Source health')}</h3>
              <Bars rows={(h?.bySource ?? []).map((s: any) => ({
                label: sourceName(s.source), value: s.successRate,
                sub: `${s.successRate}%`, tone: s.failed > 0 ? 'warn' : 'good',
              }))} />
              {(h?.deadLetters?.length ?? 0) > 0 && (
                <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>
                  {tp('{n} job(s) failed for good and wait in the dead-letter queue.', { n: h.deadLetters.length })}
                </p>
              )}
            </div>

            <div className="card pad">
              <h3 className="cardtitle">{t('Cost and quota')}</h3>
              <dl className="facts">
                <div style={{ display: 'contents' }}><dt>{t('API Auctions calls')}</dt><dd>{num(cost?.apiAuctionsCalls)}</dd></div>
                <div style={{ display: 'contents' }}><dt>{t('CarFax reports')}</dt><dd>{num(cost?.carfaxReports)}</dd></div>
                <div style={{ display: 'contents' }}><dt>{t('Quota left')}</dt><dd>{cost?.quotaRemaining != null ? num(cost.quotaRemaining) : '—'}</dd></div>
                <div style={{ display: 'contents' }}><dt>{t('Free sources')}</dt><dd className="muted">{(cost?.freeSources ?? []).join(', ')}</dd></div>
              </dl>
            </div>

            <div className="card pad">
              <h3 className="cardtitle">{t('Most active users')}</h3>
              <Bars rows={(u?.topUsers ?? []).map((t: any) => ({
                label: t.name || t.email, value: t.lookups, sub: `${t.lookups}`,
              }))} />
            </div>

            <div className="card pad">
              <h3 className="cardtitle">{t('Most searched VINs')}</h3>
              <div className="deals">
                {(u?.topVins ?? []).map((v: any) => (
                  <div className="deal" key={v.vin} style={{ cursor: 'pointer' }} role="button" onClick={() => onSelectVin(v.vin)} {...keyOpen(() => onSelectVin(v.vin))}>
                    <span className="deal-name">{[v.year, v.make, v.model].filter(Boolean).join(' ') || v.vin}</span>
                    <span className="muted mono" style={{ fontSize: 11 }}>{v.vin}</span>
                    <span className="deal-gap">{v.lookups}×</span>
                  </div>
                ))}
                {!(u?.topVins ?? []).length && <p className="muted" style={{ fontSize: 13 }}>{t('No lookups yet.')}</p>}
              </div>
            </div>
          </div>

          {(h?.recentErrors?.length ?? 0) > 0 && (
            <>
              <div className="section-title"><h2>{t('Recent failures')}</h2></div>
              <div className="card">
                {h.recentErrors.map((e: any) => (
                  <div className="lookup" key={e.id} style={{ cursor: 'default' }}>
                    <div className="grow" style={{ minWidth: 0 }}>
                      <div className="name">{sourceLabel(e.source, t)}{e.vin ? <span className="mono muted" style={{ fontWeight: 400 }}> · {e.vin}</span> : null}</div>
                      <div style={{ fontSize: 13 }}>{plainError(e.message, t)}</div>
                      {e.message && (
                        <details className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                          <summary style={{ cursor: 'pointer' }}>{t('Technical message')}</summary>
                          <span className="mono" style={{ overflowWrap: 'anywhere' }}>{e.message}</span>
                        </details>
                      )}
                    </div>
                    <span className="muted" style={{ fontSize: 12 }}>{timeAgo(e.startedAt)}</span>
                  </div>
                ))}
              </div>
            </>
          )}
          </>}
        </>
      )}

      {allowed && section === 'collect' && <CollectHero onCollected={onSelectVin} />}
      {allowed && section === 'tools' && <ToolsPanel />}
      {allowed && section === 'activity' && <ActivityPanel />}
      {allowed && section === 'spend' && <SettingsPanel only="spend" />}

      {allowed && section === 'workers' && <WorkersPanel />}

      {allowed && section === 'discovery' && <DiscoveryPanel onSelectVin={onSelectVin} />}

      {allowed && section === 'users' && <UsersPanel />}

      {allowed && section === 'settings' && <SettingsPanel />}
      {allowed && section === 'layout' && <LayoutPanel />}

      {allowed && section === 'history' && (
        <>
          <div className="listsearch">
            <input value={term} onChange={(e) => setTerm(e.target.value)}
              placeholder={t('Filter by VIN, user email, make or model…')} aria-label={t('Filter the search history')} />
            {term && <button className="clear" onClick={() => setTerm('')} aria-label={t('Clear')}>×</button>}
          </div>
          {historyErr != null && <LoadFailed what={t('the search history')} error={historyErr} onRetry={() => setHistoryTick((n) => n + 1)} />}
          {history == null && historyErr == null && <LoadingState what={t('the search history')} />}
          {history != null && <div className="card adm-cards">
            <table className="mtable">
              <thead>
                <tr><th>{t('User')}</th><th>VIN</th><th>{t('Car')}</th><th>{t('Status')}</th><th>{t('Times')}</th><th>{t('Last')}</th></tr>
              </thead>
              <tbody>
                {history.map((r, i) => (
                  <tr key={i} className="clickable" onClick={() => onSelectVin(r.vin)} {...keyOpen(() => onSelectVin(r.vin))}>
                    <td className="adm-primary">
                      <b style={{ fontSize: 13 }}>{r.name || r.email}</b>
                      <div className="muted" style={{ fontSize: 11 }}>{roleWord(String(r.role ?? ''))}</div>
                    </td>
                    <td data-label="VIN" className="mono" style={{ fontSize: 12 }}>{r.vin}</td>
                    <td data-label={t('Car')}>{[r.year, r.make, r.model].filter(Boolean).join(' ') || <span className="muted">—</span>}</td>
                    <td data-label={t('Status')}>{r.status && <span className={`vstatus ${r.status}`}>{statusWord(r.status)}</span>}</td>
                    <td data-label={t('Times')}>{r.lookupCount}×</td>
                    <td data-label={t('Last')} className="muted" style={{ fontSize: 12 }}>{timeAgo(r.lastLookedUpAt)}</td>
                  </tr>
                ))}
                {!history.length && (
                  <tr><td colSpan={6} className="empty">{term.trim() ? t('No lookup matches this filter.') : t('No lookups recorded yet.')}</td></tr>
                )}
              </tbody>
            </table>
          </div>}
        </>
      )}
    </main>
  );
}

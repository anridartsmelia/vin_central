import { useState } from 'react';
import type { FormEvent } from 'react';
import { useLang, useT, useTp } from '../../kit/i18n';
import { REPAIR_INPUT } from '../car/carRoute';
import { navigate } from '../../kit/route';
import { dateTime } from '../../kit/fmt';
import { useApi } from '../../kit/useApi';
import { EmptyState, ErrorState, LoadingState, PageHeader, Section } from '../../kit/ui';
import { Chevron } from '../../kit/ui/icons';
import { useAuth, mayCall, ROLE_LABEL } from '../../auth';
import type { Role } from '../../auth';
import { VIN_RE, resolve } from '../../shell/routes';
import { reportsApi } from '../report/api';
import type { ReportListItem, ReportStatus } from '../report/types';
import FreshnessBanner from './Freshness';
import './home.css';

type TileId = 'car' | 'cars' | 'market' | 'learn' | 'dealers' | 'admin' | 'ops' | 'about';
interface Tile { id: TileId; href: string; gate?: string; title: string; text: string }

/* i18n:keys */
const TITLE: Record<TileId, string> = {
  car: 'Car', cars: 'All cars', market: 'Market', learn: 'Learn', dealers: 'Dealers', admin: 'Admin',
  ops: 'Ops', about: 'About this demo',
};
const TEXT: Record<TileId, string> = {
  car: 'Price a car by VIN: what it sells for in Georgia, and the most to offer at auction.',
  cars: 'Every car the company has data on, and the myauto.ge listings.',
  market: 'How many cars of each kind will sell in the coming months.',
  learn: 'How every number is made, the words explained, and how the methods were tested.',
  dealers: 'Georgian dealers: what they buy, and which cars to offer them.',
  admin: 'Users and roles, spending limits, and the data workers.',
  ops: 'Training runs, forecast outcomes and the health of the platform.',
  about: 'What is live in this demo, and what is switched off.',
};
const STATUS: Record<ReportStatus, string> = {
  queued: 'Report waiting to start', running: 'Report being made', done: 'Report ready', partial: 'Report partly ready',
  failed: 'Report could not be made', cancelled: 'Report stopped',
};
/* i18n:end */

const TILES: Tile[] = (
  [['car', '#/car'], ['cars', '#/car/list'], ['market', '#/market'], ['dealers', '#/dealers', 'dealers.list'],
   ['learn', '#/learn'], ['admin', '#/admin', 'users.list'], ['ops', '#/admin/ops', 'ops.overview'], ['about', '#/about']] as [TileId, string, string?][]
).map(([id, href, gate]) => ({ id, href, gate, title: TITLE[id], text: TEXT[id] }));

/** Each role's main page, best first; the first one a real page answers wins (Admin may not be ported yet). */
const MAIN: Record<Role, TileId[]> = {
  expert: ['car'],
  admin: ['car'],
  superadmin: ['car'],
};

/** Some real page answers this href (not the "not built yet" page, not nothing). */
function answers(href: string): boolean {
  const r = resolve(href.replace(/^#/, '').split('?')[0].split('/').filter(Boolean));
  return !!r.page && !r.key.startsWith('soon-') && r.key !== 'missing';
}

export function mainTile(role: Role, tiles: Tile[], ok: (href: string) => boolean = answers): Tile {
  const open = tiles.filter((x) => !x.gate || mayCall(role, x.gate));
  for (const id of MAIN[role]) {
    const tile = open.find((x) => x.id === id);
    if (tile && ok(tile.href)) return tile;
  }
  return open.find((x) => x.id === 'car') ?? open[0];
}

/**
 * Example cars a first-time reader can open without a VIN of their own (verify finding: the
 * example chips were gone). The golden Camry first: its numbers are the documented reference.
 */
export const EXAMPLE_VINS: { vin: string; car: string }[] = [
  { vin: '4T1BF1FK2EU336816', car: '2014 Toyota Camry' },
  { vin: 'KMHDH4AE4DU753231', car: '2013 Hyundai Elantra' },
  { vin: 'JTMRJREV7HD129743', car: '2017 Toyota RAV4 Hybrid' },
];

/** The VIN box: a 17-character VIN opens its answer and report on the Car page (D22). */
function VinBox() {
  const t = useT();
  const [vin, setVin] = useState('');
  const [repair, setRepair] = useState('');
  const [bad, setBad] = useState(false);
  const clean = vin.toUpperCase().replace(/[^A-Z0-9]/g, '');
  function go(e: FormEvent) {
    e.preventDefault();
    if (!VIN_RE.test(clean)) { setBad(true); return; }
    const r = Number(repair.replace(/[^0-9.]/g, ''));
    navigate(`#/car/vin/${clean}${r > 0 ? `?repair=${Math.round(r)}` : ''}`);
  }
  return (
    <form className="home-vin" onSubmit={go} role="search" aria-label={t('Check a car by VIN')}>
      <p className="home-vin-kicker">{t('Check a car')}</p>
      <p className="home-vin-text">{t('Type a VIN to see the most to bid, what it sells for in Georgia and how fast. The full report fills in below the answer.')}</p>
      <div className={`home-vin-row${REPAIR_INPUT ? '' : ' home-vin-row--vin-only'}`}>
        <label className="home-vin-field">
          <span>{t('VIN')}</span>
          <input value={vin} onChange={(e) => { setVin(e.target.value); setBad(false); }} maxLength={24}
                 autoComplete="off" spellCheck={false} inputMode="text"
                 aria-invalid={bad || undefined} aria-describedby={bad ? 'home-vin-err' : undefined} />
        </label>
        {REPAIR_INPUT && <label className="home-vin-field home-vin-field--small">
          <span>{t('Repair estimate, $')}</span>
          <input value={repair} onChange={(e) => setRepair(e.target.value)} inputMode="numeric" autoComplete="off" />
        </label>}
        <button type="submit" className="dl-btn home-vin-go">{t('Open the answer')}</button>
      </div>
      {bad && <p id="home-vin-err" className="home-vin-err" role="alert">{t('A VIN has 17 letters and digits (no I, O or Q).')}</p>}
      <div className="home-vin-examples">
        <span className="home-vin-examples-label">{t('No VIN at hand? Try an example:')}</span>
        <ul>
          {EXAMPLE_VINS.map((x) => (
            <li key={x.vin}>
              <a className="home-vin-chip" href={`#/car/vin/${x.vin}`} data-example={x.vin}>
                <span>{x.car}</span><span className="dl-mono">{x.vin}</span>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </form>
  );
}

function RecentReports() {
  const t = useT();
  const { lang } = useLang();
  const q = useApi((signal) => reportsApi.list({ mine: true, page: 1, size: 3 }, signal), []);
  const items: ReportListItem[] = q.data?.items?.slice(0, 3) ?? [];
  const status = q.loading && !q.data ? 'loading' : q.error ? 'error' : items.length ? 'ready' : 'empty';
  return (
    <Section title={t('Your recent reports')} sub={t('The last three cars you checked. Each link opens the car with its report.')}
             status={status === 'ready' || status === 'empty' ? undefined : status}
             actions={<a className="dl-link" href="#/car/reports">{t('All my reports')}</a>}>
      {status === 'loading' ? <LoadingState what={t('your reports')} lines={3} onRetry={q.retry} />
        : status === 'error' ? <ErrorState what={t('your reports')} error={q.error} onRetry={q.retry} />
        : status === 'empty' ? <EmptyState title={t('No reports yet')} body={t('Check a car above: its report is kept here.')} />
        : (
          <ul className="home-reports">
            {items.map((r) => (
              <li key={r.id}>
                <a className="home-report" href={`#/car/report/${encodeURIComponent(r.id)}`}>
                  <span className="home-report-vin dl-mono">{r.vin}</span>
                  <span className={`home-report-status home-report-status--${r.status}`}>{t(STATUS[r.status] ?? r.status)}</span>
                  <span className="home-report-date">{dateTime(r.finished_at ?? r.created_at, lang)}</span>
                  <Chevron size={16} />
                </a>
              </li>
            ))}
          </ul>
        )}
    </Section>
  );
}

/**
 * #/home, the signed-in landing page (UX refactor section 1): a VIN box that opens the Car page
 * (the answer and its report, D22), the last three reports, how old the data is, and the other
 * places this role may open. Every number on it comes from elsewhere: /meta for the data date,
 * /api/reports for the reports.
 */
export default function HomePage() {
  const t = useT();
  const tp = useTp();
  const { user } = useAuth();
  const role: Role = user?.role ?? 'expert';
  const open = TILES.filter((x) => !x.gate || mayCall(role, x.gate));
  const main = mainTile(role, TILES);
  const rest = open.filter((x) => x.id !== main.id && answers(x.href));
  const first = (user?.name ?? '').trim().split(/\s+/)[0];

  return (
    <main className="dl-page dl-page--wide home-page" id="dl-main">
      <PageHeader title={first ? tp('Welcome, {name}', { name: first }) : t('Welcome')}
                  sub={tp('Signed in as {role}.', { role: t(ROLE_LABEL[role]) })} />

      <VinBox />

      <div className="home-grid">
        <RecentReports />
        <Section title={t('The data')} sub={t('Every price and forecast describes the market on this date.')}>
          <FreshnessBanner />
        </Section>
      </div>

      <h2 className="home-h2">{t('Everything else you can open')}</h2>
      <ul className="home-tiles">
        {rest.map((x) => (
          <li key={x.id}>
            <a className="home-tile" href={x.href} data-tile={x.id}>
              <span className="home-tile-title">{t(x.title)}</span>
              <span className="home-tile-text">{t(x.text)}</span>
            </a>
          </li>
        ))}
      </ul>
    </main>
  );
}

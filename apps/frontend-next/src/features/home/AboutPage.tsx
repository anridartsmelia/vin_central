import { useEffect } from 'react';
import { nestGet } from '../../kit/http';
import { useT } from '../../kit/i18n';
import { useApi } from '../../kit/useApi';
import { useAuth, mayCall } from '../../auth';
import FreshnessBanner from './Freshness';
import './home.css';

interface Schedules { [source: string]: { enabled: boolean; lastEnqueuedAt?: string } }
interface Platform { scheduler_enabled: boolean; overview?: { models?: { ready: boolean } } }

type State = 'on' | 'off' | 'unknown';

/* i18n:keys */
const LIVE: string[] = [
  'One sign-in for everybody, with three roles: expert, administrator and super administrator. The menu shows what your role may open.',
  'Car: price a car by VIN (what it sells for in Georgia, new and at auction) and the most to offer, from the frozen data shown above.',
  'Market, Signals and Learn: demand forecasts by kind of car, models selling more or less, and how each method was tested.',
  'Dealers for experts and above, Admin for administrators, as far as each screen has been moved into this app.',
  'Ops for administrators: the training monitor, forecast outcomes and the platform status.',
  'English and Georgian on Car, Market, Signals, Learn and Dealers; light and dark themes.',
];
const OFF: string[] = [
  'Scrapers (Copart, IAAI, myauto.ge, AutoHelperBot) are off. Auction lots and listings are not refreshed.',
  'The nightly refresh is off. The data stays at the date above, and new auctions do not appear.',
  'Paid lookups have no keys on this server: CarFax reports and auction history from APIAuctions do not run.',
  'The AI assessment has no key: a new AI report cannot be made. Learn shows how the AI methods did in earlier tests.',
  'Backups of this demo copy are not shown in the app.',
  'Georgian is not finished on the screens carried over from VIN Central: All cars, myauto.ge, the AI decision and Admin are partly or wholly in English for now.',
];
/* i18n:end */

function Chip({ state }: { state: State }) {
  const t = useT();
  return <span className={`home-chip home-chip--${state}`}>{state === 'on' ? t('on') : state === 'off' ? t('off') : t('unknown')}</span>;
}

/**
 * #/about: "About this demo". The fixed list says what this copy is built to show and what is
 * switched off on purpose; the "Checked just now" rows ask the server where it can say
 * (AI key for everybody; scraper schedules, nightly refresh and the price service for admins).
 */
export default function AboutPage() {
  const t = useT();
  // The shell keeps the previous Learn page's title on this address (same menu entry): name this page (sp-final).
  const pageTitle = t('About this demo');
  useEffect(() => {
    const set = () => { document.title = `${pageTitle} - VIN Central`; };
    set();
    const id = window.setTimeout(set, 0);
    return () => window.clearTimeout(id);
  }, [pageTitle]);
  const { user } = useAuth();
  const role = user?.role ?? null;
  const admin = mayCall(role, 'workers.schedules_get');
  const ai = useApi((signal) => nestGet<{ configured: boolean }>('/ai/status', { signal }), []);
  const sched = useApi((signal) => nestGet<Schedules>('/workers/schedules', { signal }), [admin], { enabled: admin });
  const plat = useApi((signal) => nestGet<Platform>('/health/platform', { signal }), [admin], { enabled: admin && mayCall(role, 'health.platform') });

  const aiState: State = ai.data ? (ai.data.configured ? 'on' : 'off') : 'unknown';
  const sources = sched.data ? Object.entries(sched.data) : [];
  const scrapersOn = sources.filter(([, s]) => s.enabled).map(([k]) => k);
  const scrapeState: State = sched.data ? (scrapersOn.length ? 'on' : 'off') : 'unknown';
  const nightly: State = plat.data ? (plat.data.scheduler_enabled ? 'on' : 'off') : 'unknown';
  const models: State = plat.data?.overview?.models ? (plat.data.overview.models.ready ? 'on' : 'off') : 'unknown';

  return (
    <main className="dl-page home-page" id="dl-main">
      <h1>{t('About this demo')}</h1>
      <p className="home-lede">{t('VIN Central brings the car pricing, the market forecasts and the dealer tools into one app with one sign-in. This copy runs on a staging server for a demo: everything works on a frozen copy of the data, and anything that costs money or changes data outside the app is switched off.')}</p>

      <h2 className="home-h2">{t('The data')}</h2>
      <FreshnessBanner showAboutLink={false} />

      <h2 className="home-h2">{t('What is live')}</h2>
      <ul className="home-list home-list--on">{LIVE.map((s) => <li key={s}>{t(s)}</li>)}</ul>

      <h2 className="home-h2">{t('What is switched off')}</h2>
      <ul className="home-list home-list--off">{OFF.map((s) => <li key={s}>{t(s)}</li>)}</ul>

      <h2 className="home-h2">{t('Checked just now')}</h2>
      <table className="home-checks">
        <tbody>
          <tr><th scope="row">{t('AI assessment key')}</th><td><Chip state={aiState} /></td></tr>
          {admin && (
            <tr><th scope="row">{t('Scrapers')}</th><td><Chip state={scrapeState} />
              {scrapersOn.length > 0 && <span className="home-meta"> {scrapersOn.join(', ')}</span>}</td></tr>
          )}
          {admin && <tr><th scope="row">{t('Nightly refresh')}</th><td><Chip state={nightly} /></td></tr>}
          {admin && <tr><th scope="row">{t('Price service')}</th><td><Chip state={models} /></td></tr>}
        </tbody>
      </table>
      {!admin && <p className="home-meta">{t('Administrators see more checks here: scrapers, the nightly refresh and the price service.')}</p>}

      <h2 className="home-h2">{t('Old links')}</h2>
      <p>{t('Links saved from the older company tools (the old car price, market and VIN Central pages) still work: they open the matching page here.')}</p>
    </main>
  );
}

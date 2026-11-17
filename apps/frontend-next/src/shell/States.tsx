import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { useT } from '../kit/i18n';
import { Fold, Skeleton } from '../kit/ui';
import { Warn } from '../kit/ui/icons';
import type { Need } from './routes';

/**
 * What the shell shows when a page cannot: the data it needs is not in this copy
 * (Unavailable, spec 11.3 WP2.4: "a FailState with the reason, instead of a disabled tab"),
 * the address matches no page (NotFound), or the page itself crashed (PageBoundary).
 * Each one says what is missing and what still works, never a blank (spec 2.10, 4.21).
 */

export function Unavailable({ need }: { need: Need }) {
  const t = useT();
  return (
    <main className="dl-page" id="dl-main">
      <h1>{need === 'price' ? t('Price a car by model') : t('Did the AI win?')}</h1>
      <div className="dl-fail" role="status">
        <Warn size={20} />
        <div>
          {need === 'price' ? (
            <>
              <p>{t('This copy of the market data has no sale prices, so a car cannot be priced by model here. '
                + 'This is missing, not zero.')}</p>
              <p>{t('Pricing by VIN still works: it uses its own data.')}</p>
              <a className="dl-btn" href="#/car">{t('Price a car by VIN')}</a>
            </>
          ) : (
            <>
              <p>{t('This copy of the market data has no test of the AI methods against the simpler ones, '
                + 'so there is no result to show here.')}</p>
              <p>{t('Every method, the AI ones included, is still explained in the methods library.')}</p>
              <a className="dl-btn" href="#/learn/methods">{t('Open the methods library')}</a>
            </>
          )}
        </div>
      </div>
    </main>
  );
}

/**
 * A menu area whose screens are built in a later phase (Dealers, Admin). The entry and the
 * address exist so the role-gated menu is real from day one; the page says what it is.
 */
type SoonArea = 'dealers' | 'admin';
/* i18n:keys */
const AREA_TITLE: Record<SoonArea, string> = { dealers: 'Dealers', admin: 'Admin' };
/* i18n:end */

export function AreaSoon({ area }: { area: SoonArea }) {
  const t = useT();
  return (
    <main className="dl-page" id="dl-main">
      <h1>{t(AREA_TITLE[area])}</h1>
      <p className="dl-soon">{t('This area is not built yet. It will appear here when it is ready.')}</p>
      <a className="dl-btn" href="#/car">{t('Go to Car')}</a>
    </main>
  );
}

export function NotFound() {
  const t = useT();
  return (
    <main className="dl-page" id="dl-main">
      <h1>{t('There is no page at this address')}</h1>
      <p>{t('The link may be from an older version of the app. Every screen is still reachable from the menu.')}</p>
      <a className="dl-btn" href="#/car">{t('Go to Car')}</a>
    </main>
  );
}

/** While a page's code is still loading (a few hundred ms at most, on the first visit). */
export function PageLoading() {
  return <main className="dl-page" id="dl-main"><Skeleton lines={4} /></main>;
}

// A page whose code could not be loaded at all (a module that failed to load, or a deploy
// that replaced it): the browser keeps that failure, so Try again reloads the page.
const LOAD_FAILED = /dynamically imported module|Importing a module script failed|error loading dynamically/i;

function Crashed({ error, onRetry }: { error: string; onRetry: () => void }) {
  const t = useT();
  const retry = LOAD_FAILED.test(error) ? () => location.reload() : onRetry;
  return (
    <main className="dl-page" id="dl-main">
      <h1>{t('This screen could not be drawn')}</h1>
      <div className="dl-fail" role="alert">
        <Warn size={20} />
        <div>
          <p>{t('Something in this screen failed. The other screens still work: pick one from the menu.')}</p>
          <button type="button" className="dl-btn" onClick={retry}>{t('Try again')}</button>
          <Fold title={t('For technical readers')}><p className="dl-mono">{error}</p></Fold>
        </div>
      </div>
    </main>
  );
}

/**
 * One crashing page must not blank the whole app (the header, the nav and the other three
 * destinations keep working). Reset by `resetKey` (the address), or by Try again.
 */
export class PageBoundary extends Component<{ resetKey: string; children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };

  static getDerivedStateFromError(e: unknown) {
    return { error: e instanceof Error ? `${e.name}: ${e.message}` : String(e) };
  }

  componentDidCatch(e: unknown, info: ErrorInfo) {
    console.error('[shell] page crashed', e, info.componentStack);
  }

  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    if (this.state.error) return <Crashed error={this.state.error} onRetry={() => this.setState({ error: null })} />;
    return this.props.children;
  }
}

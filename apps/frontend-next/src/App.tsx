import { Suspense, useEffect, useRef } from 'react';
import { api, registrySource } from './api/client';
import { LangProvider } from './lib/i18n';
import { CarProvider } from './lib/car';
import { useLang, useT } from './kit/i18n';
import { ExplainProvider, screenForPath, useExplain } from './kit/explain';
import { applyTheme, readTheme } from './kit/theme';
import { navigate, useRoute } from './kit/route';
import { useApi } from './kit/useApi';
import { ServerBanner, ToastProvider } from './kit/ui';
import { AuthGate, AuthProvider, RequireRole, useAuth } from './auth';
import { APP_NAME } from './config';
import Header from './shell/Header';
import { BottomNav, DEST_LABEL, MoreNav, TopNav, useFocusAfterNav, useRememberPlace, useWide } from './shell/Nav';
import { areaOf, destOf, redirectTo, resolve } from './shell/routes';
import { MORE_LABEL } from './shell/menu';
import { NotFound, PageBoundary, PageLoading, Unavailable } from './shell/States';
import { TourProvider, useStartTour } from './shell/tour';
import './shell/shell.css';

/**
 * The app: providers, the sign-in gate, then the shell (spec 3, 11.3 WP2).
 *
 *   LangProvider            lib/i18n (kit/i18n; the Georgian dictionary loads when it is needed)
 *     ToastProvider         kit/ui: short messages that do not move the page
 *       AuthProvider        auth: the cookie session; a 401 anywhere ends up at the gate
 *         AuthGate          the sign-in page while nobody is signed in, else the app
 *           ExplainProvider kit/explain: registry, sheet stack in ?sheet=, Explain mode,
 *                           narrator flag; renders the open sheet itself
 *             CarProvider   lib/car: the car the old model-mode screens share
 *               TourProvider  shell/tour: "Show me around" for the page on screen
 *                 Shell     header, server banner, the page for this address, the nav
 *
 * Every state is a URL (spec 2.9): the page and its car live in the hash, read by each page
 * with useRoute(). Old tab ids and VIN Oracle's address redirect (shell/routes.tsx redirectTo).
 * The sign-in page is not a route, so a deep link, a reload and a 401 mid-session all return
 * to the same hash route after signing in.
 */
export default function App() {
  return (
    <LangProvider>
      <ToastProvider>
        <AuthProvider>
          <AuthGate>
            <ExplainProvider source={registrySource}>
              <CarProvider>
                <Routed />
              </CarProvider>
            </ExplainProvider>
          </AuthGate>
        </AuthProvider>
      </ToastProvider>
    </LangProvider>
  );
}

function Routed() {
  const route = useRoute();
  const dest = destOf(route.path);
  return (
    <TourProvider page={dest ?? 'shell'}>
      <Shell />
    </TourProvider>
  );
}

function Shell() {
  const t = useT();
  const { lang, set: setLang } = useLang();
  const { user } = useAuth();
  const route = useRoute();
  const explain = useExplain();
  const startTour = useStartTour();
  const wide = useWide();
  const hash = typeof location === 'undefined' ? '' : location.hash;

  // ---- old addresses: rewrite the history entry, so Back does not bounce through them
  const redirect = redirectTo(route);
  useEffect(() => { if (redirect) navigate(redirect, true); }, [redirect]);

  // ---- ?lang= / ?theme= on a link opened inside the running app (on first load the
  // providers and index.html already read them). Keyed on the URL value only, so the
  // reader's own toggle is not undone by a stale ?lang= still in the address.
  const qLang = route.query.get('lang');
  useEffect(() => {
    if ((qLang === 'en' || qLang === 'ka') && qLang !== lang) setLang(qLang);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qLang]);
  const qTheme = route.query.get('theme');
  useEffect(() => { if (qTheme) applyTheme(readTheme()); }, [qTheme]);

  // ---- what this copy of the data can answer (meta: data date, AI results; targets: prices)
  const meta = useApi(() => api.meta(), []);
  const targets = useApi(() => api.targets(), []);
  const priceReady = targets.data ? targets.data.price.available : true;
  const aiReady = meta.data ? (meta.data.ai_grains?.length ?? 0) > 0 : true;

  const r = resolve(route.path);
  const unmet = r.needs.find((n) => (n === 'price' ? !priceReady : !aiReady));
  const area = areaOf(route.path) ?? r.area;

  // ---- nav memory, focus after a nav tap, the document title
  useRememberPlace(r.dest, hash);
  const markNav = useFocusAfterNav(route.path.join('/'));
  useEffect(() => {
    const label = r.dest ? t(DEST_LABEL[r.dest]) : r.area === 'dealers' || r.area === 'admin' ? t(MORE_LABEL[r.area]) : null;
    document.title = label ? `${label} - ${APP_NAME}` : APP_NAME;
  }, [r.dest, r.area, t]);

  // ---- "?" key: explain this screen (spec 10), unless the reader is typing or a sheet is open
  const openHelp = (from?: HTMLElement | null) =>
    explain.open(`screen:${screenForPath(route.path)}`, from ?? null);
  const openHelpRef = useRef(openHelp);
  openHelpRef.current = openHelp;
  const stackOpen = explain.stack.length > 0;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey || stackOpen) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      e.preventDefault();
      openHelpRef.current(document.activeElement as HTMLElement | null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [stackOpen]);

  const skip = () => {
    const el = document.querySelector<HTMLElement>('.dl-shell-body main')
      ?? document.querySelector<HTMLElement>('.dl-shell-body h1');
    if (!el) return;
    if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
    el.focus();
  };

  if (redirect) return null;

  const Page = r.page;
  let body;
  if (!Page) body = <NotFound />;
  else if (unmet) body = <Unavailable need={unmet} />;
  else if (r.minRole) body = <RequireRole min={r.minRole}><Page /></RequireRole>;
  else body = <Page />;

  return (
    <div className="dl-shell">
      <button type="button" className="dl-skip" onClick={skip}>{t('Skip to the answer')}</button>
      <Header
        asof={meta.data?.asof ?? null}
        asofState={meta.data ? 'ok' : meta.loading ? 'loading' : 'failed'}
        nav={wide ? <TopNav current={r.dest} onGo={markNav} /> : null}
        more={wide ? <MoreNav current={area} role={user?.role ?? null} onGo={markNav} /> : null}
        wide={wide}
        onHelp={() => openHelp(document.activeElement as HTMLElement | null)}
        onTour={startTour}
      />
      <ServerBanner />
      <div className={'dl-shell-body' + (wide ? '' : ' dl-shell-body--nav')}>
        <PageBoundary resetKey={route.path.join('/')}>
          <Suspense fallback={<PageLoading />}>{body}</Suspense>
        </PageBoundary>
      </div>
      {!wide && <BottomNav current={r.dest} onGo={markNav} />}
    </div>
  );
}

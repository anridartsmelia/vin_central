import { useCallback, useEffect, useState } from 'react';
import { api, setSessionLost } from './api';
import { Header, Rail, useRecent } from './components';
import { History } from './pages/History';
import { Home } from './pages/Home';
import { Report } from './pages/Report';
import { SignIn } from './pages/SignIn';
import { go, href, useNarrow, useRoute } from './router';
import type { Me } from './types';

/**
 * The session decides the page (no session: sign in, then back where the user was). On a computer the start page and a
 * report sit in the workspace (the rail on the left); history and the phone layout are one column.
 */
export function App() {
  const route = useRoute();
  const narrow = useNarrow();
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [recentKey, setRecentKey] = useState(0);
  const refreshRecent = useCallback(() => setRecentKey((k) => k + 1), []);
  const reportId = route.page === 'search' ? route.id : null;
  const recent = useRecent(me ? `${recentKey}:${reportId ?? 'home'}` : null);

  const toLogin = useCallback(() => {
    setMe(null);
    const here = window.location.pathname + window.location.search;
    go(here.startsWith(href('/login')) ? here : `/login?next=${encodeURIComponent(here)}`, true);
  }, []);

  useEffect(() => {
    setSessionLost(toLogin);
    api.me().then(setMe, () => setMe(null));
    return () => setSessionLost(null);
  }, [toLogin]);

  useEffect(() => {
    if (me === null && route.page !== 'login') toLogin();
  }, [me, route.page, toLogin]);

  const logout = async () => {
    try {
      await api.logout();
    } finally {
      setMe(null);
      go('/login', true);
    }
  };

  if (me === undefined) return <p className="sr" role="status">იტვირთება</p>;
  if (route.page === 'login') {
    return (
      <SignIn
        onDone={(u) => {
          setMe(u);
          go(route.next, true);
        }}
      />
    );
  }
  if (!me) return null;

  const body =
    route.page === 'history' ? (
      <History narrow={narrow} />
    ) : narrow ? (
      route.id === null ? <Home narrow recent={recent} /> : <div className="a-c"><Report key={route.id} id={route.id} onChanged={refreshRecent} /></div>
    ) : (
      <div className="ws">
        <Rail items={recent} current={route.id} withVin={route.id !== null} />
        <main className="main">
          {route.id === null ? <Home narrow={false} recent={recent} /> : <div className="a-c"><Report key={route.id} id={route.id} onChanged={refreshRecent} /></div>}
        </main>
      </div>
    );

  return (
    <div className={`m ${narrow ? 'mob' : 'web'} v-b`}>
      <Header narrow={narrow} here={route.page === 'history' ? 'history' : 'search'} onLogout={() => void logout()} />
      {body}
    </div>
  );
}

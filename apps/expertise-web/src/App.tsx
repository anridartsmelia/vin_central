import { useCallback, useEffect, useState } from 'react';
import { api, setSessionLost } from './api';
import { Header } from './components';
import { History } from './pages/History';
import { Search } from './pages/Search';
import { SignIn } from './pages/SignIn';
import { go, useRoute } from './router';
import type { Me } from './types';

/** The session decides the page: no session, the sign-in page (and back to where the user was after it). */
export function App() {
  const route = useRoute();
  const [me, setMe] = useState<Me | null | undefined>(undefined);

  const toLogin = useCallback(() => {
    setMe(null);
    const here = window.location.pathname + window.location.search;
    go(here.startsWith('/login') ? here : `/login?next=${encodeURIComponent(here)}`, true);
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

  return (
    <>
      <Header onLogout={logout} here={route.page === 'history' ? 'history' : 'search'} />
      {route.page === 'history' ? <History /> : <Search key={route.id ?? 'start'} id={route.id} />}
    </>
  );
}

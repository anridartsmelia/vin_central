import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { api, ApiError, type Me } from './api';
import { t, type Key, type Lang } from './i18n';
import { CarMark } from './icons';

/**
 * Signing in without leaving the chat. The chat used to send a signed-out visitor to the main app, which then stayed
 * there; now the platform's own sign-in (POST /api/auth/login, the same cookie) is done here, so the person lands back in the
 * chat, at the conversation of the address, with whatever they had typed. The same form serves the first visit (a page) and a
 * session that ends while the chat is open (a dialog over it).
 */
function SignInForm({ lang, email: initial, onDone }: { lang: Lang; email?: string; onDone: (me: Me) => void }) {
  const [email, setEmail] = useState(initial ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Key | null>(null);
  const [locked, setLocked] = useState(0);
  const first = useRef<HTMLInputElement | null>(null);
  const second = useRef<HTMLInputElement | null>(null);
  const alertRef = useRef<HTMLParagraphElement | null>(null);

  useEffect(() => {
    (initial ? second : first).current?.focus();
  }, [initial]);
  useEffect(() => {
    if (locked <= 0) return;
    const id = window.setTimeout(() => setLocked((n) => n - 1), 1000);
    return () => window.clearTimeout(id);
  }, [locked]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || locked > 0) return;
    if (!/^\S+@\S+$/.test(email.trim()) || !password) {
      setProblem('fillLogin');
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      await api.login(email.trim(), password);
      let me: Me | null = null;
      try {
        me = await api.me();
      } catch {
        me = null;
      }
      if (!me) {
        setProblem('cookieNotKept');
        return;
      }
      onDone(me);
    } catch (err) {
      if (err instanceof ApiError && (err.code === 'login_throttled' || err.status === 429)) setLocked(Math.max(1, err.retryAfterS ?? 60));
      else if (err instanceof ApiError && err.code === 'account_disabled') setProblem('disabledTitle');
      else if (err instanceof ApiError && err.status === 401) setProblem('wrongLogin');
      else if (err instanceof ApiError && err.status === 422) setProblem('fillLogin');
      else if (err instanceof ApiError && (err.status === 0 || err.status >= 500)) setProblem('loginUnreachable');
      else setProblem('note.error');
      setPassword('');
      window.setTimeout(() => alertRef.current?.focus(), 0);
    } finally {
      setBusy(false);
    }
  };

  const shown = locked > 0 ? t(lang, 'throttled', { n: locked }) : problem ? t(lang, problem) : null;
  return (
    <form className="signin-form" onSubmit={submit} noValidate>
      {shown && <p className="form-problem" role="alert" tabIndex={-1} ref={alertRef}>{shown}</p>}
      <label className="field">
        <span>{t(lang, 'email')}</span>
        <input ref={first} type="email" name="email" autoComplete="username" inputMode="email" autoCapitalize="none" spellCheck={false} value={email} disabled={busy} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label className="field">
        <span>{t(lang, 'password')}</span>
        <input ref={second} type="password" name="password" autoComplete="current-password" value={password} disabled={busy} onChange={(e) => setPassword(e.target.value)} />
      </label>
      <button type="submit" className="btn primary wide" disabled={busy || locked > 0}>{busy ? t(lang, 'signingIn') : t(lang, 'signInBtn')}</button>
    </form>
  );
}

function Brand() {
  return (
    <p className="brand big" lang="en">
      <span className="brand-mark" aria-hidden="true"><CarMark size={19} /></span>
      <span className="brand-name">VIN Central</span>
    </p>
  );
}

/** The whole page when nobody is signed in, the account is off, or the server cannot be reached. */
export function SignInPage(props: { lang: Lang; mode: 'out' | 'disabled' | 'offline'; onLang: () => void; onDone: (me: Me) => void; onRetry: () => void }) {
  const { lang } = props;
  let body: ReactNode;
  if (props.mode === 'disabled') {
    body = (
      <>
        <h1>{t(lang, 'disabledTitle')}</h1>
        <p className="sub">{t(lang, 'disabledSub')}</p>
        <a className="btn ghost" href="/">{t(lang, 'backToApp')}</a>
      </>
    );
  } else if (props.mode === 'offline') {
    body = (
      <>
        <h1>{t(lang, 'offlineTitle')}</h1>
        <p className="sub">{t(lang, 'offlineSub')}</p>
        <button type="button" className="btn primary" onClick={props.onRetry}>{t(lang, 'tryAgain')}</button>
      </>
    );
  } else {
    body = (
      <>
        <h1>{t(lang, 'signInTitle')}</h1>
        <p className="sub">{t(lang, 'signInSub')}</p>
        <SignInForm lang={lang} onDone={props.onDone} />
      </>
    );
  }
  return (
    <main className="signin-page">
      <div className="signin-top">
        <Brand />
        <button type="button" className="btn ghost small" lang={lang === 'en' ? 'ka' : 'en'} onClick={props.onLang}>{lang === 'en' ? 'ქართული' : 'English'}</button>
      </div>
      <div className="signin-card">
        <p className="eyebrow">{t(lang, 'appName')}</p>
        {body}
      </div>
    </main>
  );
}

/** Over the chat, when the session ends while it is open: sign in again and carry on where you were. */
export function SessionDialog(props: { lang: Lang; mode: 'expired' | 'disabled'; email?: string; onDone: (me: Me) => void }) {
  const { lang } = props;
  return (
    <div className="dialog-scrim">
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="session-title" aria-describedby="session-sub">
        {props.mode === 'disabled' ? (
          <>
            <h2 id="session-title">{t(lang, 'disabledTitle')}</h2>
            <p id="session-sub" className="sub">{t(lang, 'disabledSub')}</p>
            <a className="btn ghost" href="/">{t(lang, 'backToApp')}</a>
          </>
        ) : (
          <>
            <h2 id="session-title">{t(lang, 'expiredTitle')}</h2>
            <p id="session-sub" className="sub">{t(lang, 'expiredSub')}</p>
            <SignInForm lang={lang} email={props.email} onDone={props.onDone} />
          </>
        )}
      </div>
    </div>
  );
}

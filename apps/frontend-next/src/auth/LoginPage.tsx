import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useT, useTp } from '../kit/i18n';
import { Field } from '../kit/ui';
import { Lock, Warn } from '../kit/ui/icons';
import { HttpError, TimeoutError } from '../kit/http';
import LangToggle from '../ui/LangToggle';
import Brand from '../shell/Brand';
import { useAuth } from './AuthProvider';
import type { OutReason } from './AuthProvider';

/**
 * The sign-in page. It is what the app shows instead of its pages while nobody is
 * signed in, at whatever address was asked for, so signing in lands on that page
 * (AuthProvider explains why). One form, email and password, Enter submits.
 *
 * What it says (docs/contracts/error-and-states.md section 2):
 *   401 invalid_credentials   "Wrong email or password." The same words whichever was wrong.
 *   429 login_throttled       "Too many attempts. Try again in {n} s", counted down, button off.
 *   the cookie was not kept   asks the person to allow cookies for this site.
 *   server unreachable        says so and that nothing was lost.
 * and, above the form, why the person is here when it is not the first visit.
 */

/* i18n:keys */
const NOTICE: Record<Exclude<OutReason, null>, { text: string; assertive: boolean }> = {
  expired: { text: 'Your session has expired. Sign in again.', assertive: false },
  disabled: { text: 'This account is no longer active.', assertive: true },
  signed_out: { text: 'You have been signed out.', assertive: false },
};
/* i18n:end */

function notice(reason: OutReason) {
  return reason ? NOTICE[reason] : null;
}

export default function LoginPage() {
  const t = useT();
  const tp = useTp();
  const { login, reason } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [locked, setLocked] = useState(0);
  const first = useRef<HTMLInputElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);

  useEffect(() => { first.current?.focus(); }, []);

  // The throttle countdown: one tick a second until the server's number is used up.
  useEffect(() => {
    if (locked <= 0) return;
    const id = window.setTimeout(() => setLocked((n) => n - 1), 1000);
    return () => window.clearTimeout(id);
  }, [locked]);

  const note = notice(reason);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || locked > 0) return;
    if (!/^\S+@\S+$/.test(email.trim()) || !password) {
      setProblem(t('Enter your email and your password.'));
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      await login(email.trim(), password);
    } catch (err) {
      if (err instanceof HttpError && err.code === 'cookie_not_kept') {
        setProblem(t('Your browser did not keep the sign-in. Allow cookies for this site, then try again.'));
      } else if (err instanceof HttpError && err.code === 'login_throttled') {
        const n = Math.max(1, err.retryAfterS ?? 60);
        setLocked(n);
        setProblem(null);
      } else if (err instanceof HttpError && err.kind === 'busy') {
        const n = Math.max(1, err.retryAfterS ?? 5);
        setLocked(n);
        setProblem(null);
      } else if (err instanceof HttpError && err.status === 401) {
        setProblem(t('Wrong email or password.'));
      } else if (err instanceof HttpError && (err.kind === 'invalid')) {
        setProblem(t('Enter your email and your password.'));
      } else if (err instanceof TimeoutError || err instanceof TypeError || (err instanceof HttpError && err.kind === 'unavailable')) {
        setProblem(t('Cannot sign in right now: the server is not reachable. Try again in a moment.'));
      } else {
        setProblem(t('Something went wrong on our side.') + (err instanceof HttpError && err.rid ? ` (${err.rid})` : ''));
      }
      setPassword('');
      window.setTimeout(() => alertRef.current?.focus(), 0);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="dl-shell dl-login-shell">
      <header className="dl-shell-head">
        <div className="dl-shell-bar">
          <Brand />
          <div className="dl-shell-tools"><LangToggle /></div>
        </div>
      </header>
      <main className="dl-page dl-login" id="dl-main">
        <h1>{t('Sign in')}</h1>
        {note && (
          <div className="dl-login-note" role={note.assertive ? 'alert' : 'status'}>
            <Lock size={18} /><span>{t(note.text)}</span>
          </div>
        )}
        <form onSubmit={submit} noValidate aria-describedby={problem || locked > 0 ? 'login-problem' : undefined}>
          {(problem || locked > 0) && (
            <div id="login-problem" className="dl-fail" role="alert" tabIndex={-1} ref={alertRef}>
              <Warn size={20} />
              <div>
                <p>{locked > 0 ? tp('Too many attempts. Try again in {n} s', { n: locked }) : problem}</p>
              </div>
            </div>
          )}
          <Field label={t('Email')} hint={t('The address your account was made with.')}>
            <input type="email" name="email" ref={first} autoComplete="username" inputMode="email"
                   autoCapitalize="none" spellCheck={false} value={email} disabled={busy}
                   onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label={t('Password')} hint={t('It is not shown and not kept on this device.')}>
            <input type="password" name="password" autoComplete="current-password" value={password}
                   disabled={busy} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <button type="submit" className="dl-btn dl-login-submit" disabled={busy || locked > 0}>
            {busy ? t('Signing in') : t('Sign in')}
          </button>
        </form>
      </main>
    </div>
  );
}

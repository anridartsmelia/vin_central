import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { HttpError, clearSharedGets, setSessionHandlers } from '../kit/http';
import { navigate } from '../kit/route';
import { fetchMe, postLogin, postLogout, probeMe } from './session';
import { atLeast } from './roles';
import type { AuthUser, Role } from './roles';

/**
 * The session, for the whole app. One provider, one rule: **the URL is the
 * return-to**. The sign-in page is not a route, it is what the app shows instead of its
 * pages while nobody is signed in, at the same address. So a deep link such as
 * `#/car/vin/<VIN>`, a reload, and a 401 in the middle of a session all end in the same
 * place: sign in, and the page that was asked for appears. (An explicit sign-out resets the
 * address to the start page, so the next person does not land on the last person's car.)
 *
 *   loading   asking `GET /api/auth/me` whether the cookie is good
 *   out       no session; `reason` says why when it is not the first visit
 *   in        `user` is set
 *
 * A 401 from any request (the kit's http calls `onUnauthorized`) moves `in` to `out`:
 * `session_expired` and any plain 401 read "Your session has expired"; `account_disabled`
 * reads "This account is no longer active" (the server re-checks the user every 10 s).
 * A 403 csrf_required reloads the session once (`refreshSession`) and the kit repeats the
 * request.
 */

export type OutReason = 'expired' | 'disabled' | 'signed_out' | null;
export type Phase = 'loading' | 'out' | 'in';

export interface AuthCtx {
  phase: Phase;
  user: AuthUser | null;
  reason: OutReason;
  /** Throws the kit's HttpError (401 invalid_credentials, 429 login_throttled ...) for the form. */
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  /** Has any of these roles. */
  can: (...roles: Role[]) => boolean;
  /** Has this role or a higher one. */
  atLeast: (min: Role) => boolean;
}

const Ctx = createContext<AuthCtx | null>(null);

export function useAuth(): AuthCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth must be used inside <AuthProvider>');
  return c;
}

/** The address a signed-out reader starts from after an explicit sign-out. */
export const HOME_AFTER_SIGN_OUT = '#/home';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [reason, setReason] = useState<OutReason>(null);
  const hadUser = useRef(false);

  const signedIn = useCallback((u: AuthUser) => {
    hadUser.current = true;
    setUser(u); setReason(null); setPhase('in');
  }, []);

  const signedOut = useCallback((why: OutReason) => {
    hadUser.current = false;
    setUser(null); setReason(why); setPhase('out');
  }, []);

  // The kit's http reports a lost session here and asks for a session reload on csrf_required.
  useEffect(() => {
    setSessionHandlers({
      onUnauthorized: (e: HttpError) => {
        // Several requests are usually in flight when a session ends, and each gets its own 401.
        // Only the first one says why; the rest must not overwrite the reason with "nothing".
        if (!hadUser.current) return;
        signedOut(e.code === 'account_disabled' ? 'disabled' : 'expired');
      },
      refreshSession: async () => {
        const u = await fetchMe();
        if (u) signedIn(u); else if (hadUser.current) signedOut('expired');
      },
    });
    return () => setSessionHandlers({});
  }, [signedIn, signedOut]);

  // First load: is the cookie good?
  useEffect(() => {
    const ctl = new AbortController();
    probeMe(ctl.signal).then(
      (p) => {
        if (p.user) signedIn(p.user);
        // A returning person with a stale cookie is told why (not just shown a form); no cookie at all is just the form.
        else signedOut(p.code === 'session_expired' ? 'expired' : p.code === 'account_disabled' ? 'disabled' : null);
      },
      (e) => { if (!ctl.signal.aborted) { console.error('[auth] could not ask who is signed in', e); signedOut(null); } },
    );
    return () => ctl.abort();
  }, [signedIn, signedOut]);

  const login = useCallback(async (email: string, password: string) => {
    await postLogin(email, password);
    // The login answered 200; make sure the browser really kept the session cookie. A page on
    // a blocked-cookie browser would otherwise "sign in" and fail on its first data request.
    const me = await fetchMe();
    if (!me) throw new HttpError(401, '/auth/me', 'the browser did not keep the session', { kind: 'auth', code: 'cookie_not_kept' });
    signedIn(me);
  }, [signedIn]);

  /** Throws when the server could not be told: the person stays signed in and the menu says so. */
  const logout = useCallback(async () => {
    await postLogout();
    clearSharedGets();
    navigate(HOME_AFTER_SIGN_OUT, true);
    signedOut('signed_out');
  }, [signedOut]);

  const value = useMemo<AuthCtx>(() => ({
    phase, user, reason, login, logout,
    can: (...roles) => !!user && roles.includes(user.role),
    atLeast: (min) => atLeast(user?.role, min),
  }), [phase, user, reason, login, logout]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

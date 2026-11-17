import type { ReactNode } from 'react';
import { useT, useTp } from '../kit/i18n';
import { Skeleton } from '../kit/ui';
import { Lock } from '../kit/ui/icons';
import LoginPage from './LoginPage';
import { useAuth } from './AuthProvider';
import { ROLE_LABEL, ROLE_OR_HIGHER_LABEL, atLeast } from './roles';
import type { Role } from './roles';

/**
 * The two page-sized auth states (docs/contracts/error-and-states.md section 4):
 *
 *   401  the sign-in page, in place of the app (AuthGate). Not a route: see AuthProvider.
 *   403  "This page is for {role} accounts. You are signed in as {yourRole}." (Forbidden),
 *        the backend's veto or RequireRole's. It never redirects to sign-in: the person is
 *        signed in, they are just not allowed here. No retry button.
 *
 * Both are text with an icon, reachable by keyboard; the 403 page has a way back.
 */

/** While the cookie is being checked on first load. */
function Checking() {
  const t = useT();
  return (
    <main className="dl-page" id="dl-main">
      <Skeleton lines={3} label={t('Checking your session')} />
    </main>
  );
}

/** Everything inside shows only to a signed-in person; otherwise the sign-in page. */
export function AuthGate({ children }: { children: ReactNode }) {
  const { phase } = useAuth();
  if (phase === 'loading') return <Checking />;
  if (phase === 'out') return <LoginPage />;
  return <>{children}</>;
}

export function Forbidden({ min, role }: { min: Role; role: Role }) {
  const t = useT();
  const tp = useTp();
  return (
    <main className="dl-page" id="dl-main">
      <h1>{t('Not available for your role')}</h1>
      <div className="dl-fail" role="status">
        <Lock size={20} />
        <div>
          <p>{tp('This page is for {role} accounts. You are signed in as {yourRole}.',
                 { role: t(ROLE_OR_HIGHER_LABEL[min]), yourRole: t(ROLE_LABEL[role]) })}</p>
          <a className="dl-btn" href="#/car">{t('Go to Car')}</a>
        </div>
      </div>
    </main>
  );
}

/**
 * Show the children only to this role or higher; everyone else gets the 403 page. The route
 * table wraps every page that has a `minRole` in this, so a person is stopped before the
 * request. The backend still refuses the data: this is the courtesy, not the control.
 */
export function RequireRole({ min, children }: { min: Role; children: ReactNode }) {
  const { user } = useAuth();
  if (!user) return null; // AuthGate shows the sign-in page
  if (!atLeast(user.role, min)) return <Forbidden min={min} role={user.role} />;
  return <>{children}</>;
}

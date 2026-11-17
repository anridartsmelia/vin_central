import type { ReactNode } from 'react';
import { useAuth as usePlatformAuth } from '../../../auth';
import type { AuthUser, Role } from '../api/types';

/**
 * vin-central's AuthContext, as a shim over the platform session (src/auth).
 *
 * A ported screen keeps `import { useAuth } from '.../auth/AuthContext'` and gets the same
 * shape it had: `{ user, loading, login, logout, can }`. The values come from the platform
 * AuthProvider (cookie session, GET /api/auth/me); there is no token and nothing here stores
 * anything. Roles are the same three names in both apps (superadmin, admin, expert).
 *
 * `AuthProvider` is a pass-through so an old `<AuthProvider>` wrapper compiles; the real one is
 * mounted once by the app (main.tsx). The backend is authoritative: `can()` only hides UI.
 */
interface AuthCtx {
  user: AuthUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
  /** true if the current user has any of the given roles */
  can: (...roles: Role[]) => boolean;
  /** Platform extra: has this role or a higher one. */
  atLeast: (min: Role) => boolean;
}

export const useAuth = (): AuthCtx => {
  const a = usePlatformAuth();
  return {
    user: a.user,
    loading: a.phase === 'loading',
    login: a.login,
    logout: () => { void a.logout(); },
    can: a.can,
    atLeast: a.atLeast,
  };
};

export function AuthProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

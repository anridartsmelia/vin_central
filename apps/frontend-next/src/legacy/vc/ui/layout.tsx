import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import {
  resolveModules,
  type ModuleOverrides,
  type ResolvedModule,
  type Surface,
} from './modules';

interface LayoutValue {
  overrides: ModuleOverrides;
  /** Modules of one surface, ordered and filtered, ready to render. */
  modules: (surface: Surface) => ResolvedModule[];
  /** Take a fresh copy after an admin saves. */
  reload: () => Promise<void>;
  loaded: boolean;
  /**
   * The last load failed (fefix1). The pages still render the shipped defaults (quietly, as below), but the admin's
   * layout editor must not present those defaults as the saved layout: it says so and offers Try again.
   */
  failed: unknown;
}

const Ctx = createContext<LayoutValue | null>(null);

/**
 * The admin's layout, fetched once per session.
 *
 * Failure is deliberately quiet. If the request 404s on an older backend, or
 * the network drops, `resolveModules` falls back to the catalogue defaults and
 * the app renders exactly as it shipped — the layout is a preference, and
 * losing a preference must never cost someone the report. Nothing here blocks
 * the first paint for the same reason.
 */
export function LayoutProvider({ children }: { children: React.ReactNode }) {
  const [overrides, setOverrides] = useState<ModuleOverrides>({});
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState<unknown>(null);

  const load = useCallback(async () => {
    try {
      const r = await api.layout();
      setOverrides(r?.modules ?? {});
      setFailed(null);
    } catch (e) {
      setOverrides({});
      setFailed(e);
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const value = useMemo<LayoutValue>(
    () => ({
      overrides,
      modules: (surface) => resolveModules(surface, overrides),
      reload: load,
      loaded,
      failed,
    }),
    [overrides, loaded, load, failed],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useLayout(): LayoutValue {
  const v = useContext(Ctx);
  // Usable outside the provider — tests, and anything rendered before it
  // mounts — with the shipped defaults rather than an exception.
  return (
    v ?? {
      overrides: {},
      modules: (surface) => resolveModules(surface, {}),
      reload: async () => {},
      loaded: true,
      failed: null,
    }
  );
}

/**
 * The modules of one surface, as a lookup.
 *
 * Callers render a map of `id -> node` and ask this for the order, so a module
 * that is switched off simply never has its node read.
 */
export function useModules(surface: Surface): ResolvedModule[] {
  const { modules } = useLayout();
  return useMemo(() => modules(surface), [modules, surface]);
}

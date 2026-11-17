import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Tour } from '../kit/explain';
import type { TourStep } from '../kit/explain';
import { useT } from '../kit/i18n';

/**
 * "Show me around" (spec 5.7): which tour runs, and when.
 *
 * The steps belong to the pages (WP3 features/car/tour.ts, WP5 Market, WP6 Signals); the
 * shell owns only the trigger (settings, and the "Start here" card through useStartTour)
 * and the one place the <Tour> is mounted. A page hands its steps over with
 *
 *   useRegisterTour('car', steps, prepare?)     // steps already translated, data-tour ids
 *
 * and any button can start the current page's tour with `useStartTour()()`.
 * A page that registered nothing gets the shell tour below (the nav, the data date, the
 * language, "?" and settings), so "Show me around" always does something.
 * The tour never auto-plays: it is not in the URL, so a shared link cannot start one.
 */

interface Registered { steps: TourStep[]; prepare?: () => void }

interface TourApi {
  register: (page: string, r: Registered | null) => void;
  registerStarter: (page: string, fn: (() => void) | null) => void;
  start: () => void;
}

const Ctx = createContext<TourApi>({ register: () => {}, registerStarter: () => {}, start: () => {} });

/**
 * For a page that mounts its own <Tour> (Car, Market, Signals start theirs from the URL or
 * local state): hand the shell the function that starts it, so settings' "Show me around"
 * runs the page's tour and not the shell tour. A starter wins over registered steps.
 */
export function useRegisterTourStarter(page: string, start: () => void): void {
  const { registerStarter } = useContext(Ctx);
  const fn = useRef(start);
  fn.current = start;
  useEffect(() => {
    registerStarter(page, () => fn.current());
    return () => registerStarter(page, null);
  }, [page, registerStarter]);
}

/** Start the tour of the page on screen (or the shell tour when the page has none). */
export function useStartTour(): () => void {
  return useContext(Ctx).start;
}

/**
 * Register a page's tour steps while the page is mounted. `prepare` runs before the first
 * step (e.g. load a sample VIN, so the tour also works in the baked demo copy).
 * Steps are compared by content, so passing a fresh array on every render is fine.
 */
export function useRegisterTour(page: string, steps: TourStep[] | null, prepare?: () => void): void {
  const { register } = useContext(Ctx);
  const prep = useRef(prepare);
  prep.current = prepare;
  const sig = steps ? JSON.stringify(steps) : '';
  useEffect(() => {
    if (!steps || !steps.length) return;
    register(page, { steps, prepare: () => prep.current?.() });
    return () => register(page, null);
    // `sig` stands for `steps`: content, not identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, sig, register]);
}

/** The tour of the shell itself: what is on every screen. Targets are in shell/Header.tsx and the navs. */
function useShellSteps(): TourStep[] {
  const t = useT();
  return useMemo(() => [
    { target: 'shell.nav', title: t('The menu'),
      body: t('Car answers what to bid on one car and holds its full report. All cars lists every car we hold. '
        + 'Market says where sales are heading; Signals is a tab there. Dealers shows who buys what. '
        + 'Learn explains every method and word. You see only what your role may open.') },
    { target: 'shell.lang', title: t('English or Georgian'),
      body: t('Switch the language at any time. Your choice is remembered on this device.') },
    { target: 'shell.help', title: t('Explain this screen'),
      body: t('Tap ? on any screen for what it answers and how to read it. '
        + 'Any number with a dotted underline opens its own explanation too.') },
    { target: 'shell.settings', title: t('Settings'),
      body: t('Light or dark, and Explain mode for presenting: larger text and an explanation on every card.') },
  ], [t]);
}

/**
 * Holds the registered tours and mounts the active one. `page` is the destination on
 * screen (the first path segment), so a tour registered by Car runs only on Car.
 */
export function TourProvider({ page, children }: { page: string; children: ReactNode }) {
  const reg = useRef(new Map<string, Registered>());
  const [, bump] = useState(0);
  const [active, setActive] = useState<{ page: string; steps: TourStep[]; run: number } | null>(null);
  const shellSteps = useShellSteps();

  const register = useCallback((p: string, r: Registered | null) => {
    if (r) reg.current.set(p, r); else reg.current.delete(p);
    bump((n) => n + 1);
  }, []);
  const starters = useRef(new Map<string, () => void>());
  const registerStarter = useCallback((p: string, fn: (() => void) | null) => {
    if (fn) starters.current.set(p, fn); else starters.current.delete(p);
  }, []);

  const pageRef = useRef(page);
  pageRef.current = page;
  const shellRef = useRef(shellSteps);
  shellRef.current = shellSteps;
  const start = useCallback(() => {
    const p = pageRef.current;
    const own = starters.current.get(p);
    if (own) { own(); return; }
    const r = reg.current.get(p);
    r?.prepare?.();
    setActive((a) => ({ page: p, steps: r?.steps ?? shellRef.current, run: (a?.run ?? 0) + 1 }));
  }, []);

  // Leaving the page ends its tour: its targets are gone.
  useEffect(() => { setActive((a) => (a && a.page !== page ? null : a)); }, [page]);

  // A language switch mid-tour re-reads the (re-translated) steps.
  const live = active ? (reg.current.get(active.page)?.steps ?? shellSteps) : null;

  const api = useMemo(() => ({ register, registerStarter, start }), [register, registerStarter, start]);
  return (
    <Ctx.Provider value={api}>
      {children}
      {active && live && (
        <Tour key={active.run} id={active.page} steps={live} onEnd={() => setActive(null)} />
      )}
    </Ctx.Provider>
  );
}

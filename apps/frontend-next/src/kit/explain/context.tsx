import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
} from 'react';
import type { ReactNode } from 'react';
import { urlParams } from '../i18n';
import { applyTheme, readTheme } from '../theme';
import { KEYS, storageGet, storageSet } from '../storage';
import { buildHash, currentRoute, navigate, useRoute } from '../route';
import { httpSource } from './registry';
import type {
  CardFull, CardIndexEntry, GlossaryResponse, Health, ModelsResponse, ModelStatus,
  NumberSpec, RegistrySource, SheetRef, Term, Vocabulary,
} from './types';

/**
 * The explanation layer's state (spec sections 5.1 and 6): the registry fetched once at
 * boot, the sheet stack mirrored in `?sheet=a>b>c`, Explain mode, and the narrator flag.
 *
 * Mount once, inside LangProvider, around everything that shows numbers:
 *   Demand Lab:  <ExplainProvider source={registrySource}>   (api/client.ts)
 *   VIN Oracle:  <ExplainProvider apiBase="">                 (its own /api)
 * It renders the open sheet itself (SheetHost), so pages only call open().
 */

export const MAX_STACK = 3;
const EXPLAIN_KEY = KEYS.explain;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface NumberEntry { spec: NumberSpec<any>; data: unknown }
export interface ScreenDef { title: string; render: () => ReactNode }

interface Registry {
  models: ModelsResponse | null;
  terms: Map<string, Term> | null;
  error: string | null;
}

export interface ExplainApi {
  /** Open a sheet on top of the stack. `from` gets focus back when the stack closes. */
  open: (ref: SheetRef, from?: HTMLElement | null) => void;
  /** Open a number sheet for a spec + data that may not be registered on this page. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  openNumber: (spec: NumberSpec<any>, data: unknown, from?: HTMLElement | null) => void;
  back: () => void;
  closeAll: () => void;
  stack: SheetRef[];
  explainMode: boolean;
  setExplainMode: (on: boolean) => void;
  narrator: boolean;
  health: Health | null;
  /** The API could not be reached at all (for ServerBanner). */
  serverDown: boolean;
  recheck: () => void;
  source: RegistrySource;
  registry: Registry;
  retryRegistry: () => void;
  /** Card text, cached for the session; `live` adds data + accuracy. */
  loadCard: (id: string, live: boolean) => Promise<CardFull>;
  numberEntry: (id: string) => NumberEntry | undefined;
  screenEntry: (id: string) => ScreenDef | undefined;
  /** Registration plumbing for useRegisterNumbers / useRegisterScreens. */
  _register: (kind: 'number' | 'screen', id: string, v: NumberEntry | ScreenDef | null) => void;
  /** Bumps when registrations change, so sheets re-read their entries. */
  _version: number;
  /** Whether a real provider is mounted (false: the inert default). */
  mounted: boolean;
}

const noop = () => {};
const inertSource = httpSource('');
const Ctx = createContext<ExplainApi>({
  open: noop, openNumber: noop, back: noop, closeAll: noop, stack: [],
  explainMode: false, setExplainMode: noop, narrator: false, health: null, serverDown: false,
  recheck: noop, source: inertSource, registry: { models: null, terms: null, error: null },
  retryRegistry: noop, loadCard: (id, live) => inertSource.card(id, live),
  numberEntry: () => undefined, screenEntry: () => undefined, _register: noop, _version: 0,
  mounted: false,
});

export function useExplain(): ExplainApi {
  return useContext(Ctx);
}

const REF_RE = /^(model|term|number|screen):.+$/;
export function parseStack(s: string | null): SheetRef[] {
  if (!s) return [];
  return s.split('>').filter((r) => REF_RE.test(r)).slice(-MAX_STACK) as SheetRef[];
}

function readExplainMode(): boolean {
  if (urlParams().get('explain') === '1') return true;
  return storageGet(EXPLAIN_KEY) === '1';
}

export function ExplainContextProvider({ source, apiBase, children, sheetHost }: {
  /** Where the registry comes from. Default: httpSource(apiBase). */
  source?: RegistrySource;
  apiBase?: string;
  children: ReactNode;
  /** The component that renders the open sheet. Injected to avoid an import cycle. */
  sheetHost?: ReactNode;
}) {
  const src = useMemo(() => source ?? httpSource(apiBase ?? ''), [source, apiBase]);
  const route = useRoute();
  const stack = useMemo(() => parseStack(route.query.get('sheet')), [route.query]);

  // ---- registry, fetched once
  const [registry, setRegistry] = useState<Registry>({ models: null, terms: null, error: null });
  const [regTick, setRegTick] = useState(0);
  useEffect(() => {
    const ctl = new AbortController();
    Promise.allSettled([src.models(ctl.signal), src.glossary(ctl.signal)]).then(([m, g]) => {
      if (ctl.signal.aborted) return;
      const terms = g.status === 'fulfilled'
        ? new Map((g.value as GlossaryResponse).terms.map((t) => [t.id, t])) : null;
      const err = [m, g].filter((x) => x.status === 'rejected')
        .map((x) => String((x as PromiseRejectedResult).reason)).join('; ') || null;
      setRegistry({ models: m.status === 'fulfilled' ? m.value : null, terms, error: err });
    });
    return () => ctl.abort();
  }, [src, regTick]);
  const retryRegistry = useCallback(() => setRegTick((n) => n + 1), []);

  // ---- health: boot, then every 60 s while the server is down
  const [health, setHealth] = useState<Health | null>(null);
  const [serverDown, setServerDown] = useState(false);
  const [hTick, setHTick] = useState(0);
  useEffect(() => {
    const ctl = new AbortController();
    src.health(ctl.signal).then(
      (h) => { setHealth(h); setServerDown(false); },
      () => { if (!ctl.signal.aborted) setServerDown(true); });
    return () => ctl.abort();
  }, [src, hTick]);
  useEffect(() => {
    if (!serverDown) return;
    const id = setInterval(() => setHTick((n) => n + 1), 60_000);
    return () => clearInterval(id);
  }, [serverDown]);
  const recheck = useCallback(() => { setHTick((n) => n + 1); setRegTick((n) => n + 1); }, []);

  // ---- card cache (session)
  const cards = useRef(new Map<string, Promise<CardFull>>());
  const loadCard = useCallback((id: string, live: boolean) => {
    const k = `${id}|${live}`;
    let p = cards.current.get(k);
    if (!p) {
      p = src.card(id, live);
      p.catch(() => cards.current.delete(k));
      cards.current.set(k, p);
    }
    return p;
  }, [src]);

  // ---- registrations
  const numbers = useRef(new Map<string, NumberEntry>());
  const transient = useRef(new Map<string, NumberEntry>());
  const screens = useRef(new Map<string, ScreenDef>());
  const [version, setVersion] = useState(0);
  const _register = useCallback((kind: 'number' | 'screen', id: string, v: NumberEntry | ScreenDef | null) => {
    const m = (kind === 'number' ? numbers.current : screens.current) as Map<string, unknown>;
    if (v === null) m.delete(id); else m.set(id, v);
    setVersion((n) => n + 1);
  }, []);
  const numberEntry = useCallback((id: string) => numbers.current.get(id) ?? transient.current.get(id), []);
  const screenEntry = useCallback((id: string) => screens.current.get(id), []);

  // ---- sheet stack <-> URL
  const pushed = useRef(0);
  const returnTo = useRef<HTMLElement | null>(null);
  const writeStack = useCallback((next: SheetRef[], push: boolean) => {
    const r = currentRoute();
    const q = new URLSearchParams(r.query);
    if (next.length) q.set('sheet', next.join('>')); else q.delete('sheet');
    navigate(buildHash(r.path, q), !push);
  }, []);
  const open = useCallback((ref: SheetRef, from?: HTMLElement | null) => {
    const cur = parseStack(currentRoute().query.get('sheet'));
    if (!cur.length) returnTo.current = from ?? (document.activeElement as HTMLElement | null);
    if (cur[cur.length - 1] === ref) return;
    const next = cur.length >= MAX_STACK ? [...cur.slice(0, MAX_STACK - 1), ref] : [...cur, ref];
    pushed.current++;
    writeStack(next, true);
  }, [writeStack]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const openNumber = useCallback((spec: NumberSpec<any>, data: unknown, from?: HTMLElement | null) => {
    if (!numbers.current.has(spec.id) || numbers.current.get(spec.id)!.data !== data) {
      transient.current.set(spec.id, { spec, data });
      setVersion((n) => n + 1);
    }
    open(`number:${spec.id}`, from);
  }, [open]);
  const focusBack = () => {
    const el = returnTo.current;
    returnTo.current = null;
    if (el && document.contains(el)) setTimeout(() => el.focus(), 0);
  };
  const back = useCallback(() => {
    const cur = parseStack(currentRoute().query.get('sheet'));
    if (pushed.current > 0) { pushed.current--; history.back(); }
    else writeStack(cur.slice(0, -1), false);
    if (cur.length <= 1) focusBack();
  }, [writeStack]);
  const closeAll = useCallback(() => {
    if (pushed.current > 0) {
      const n = pushed.current;
      pushed.current = 0;
      history.go(-n);
    } else writeStack([], false);
    focusBack();
  }, [writeStack]);
  // A stack closed by browser Back resets the push count.
  useEffect(() => { if (!stack.length) pushed.current = 0; }, [stack.length]);

  // ---- Explain mode and theme
  const [explainMode, setExplainModeState] = useState(readExplainMode);
  const setExplainMode = useCallback((on: boolean) => {
    storageSet(EXPLAIN_KEY, on ? '1' : '0');
    setExplainModeState(on);
  }, []);
  useEffect(() => {
    const el = document.documentElement;
    if (explainMode) el.setAttribute('data-explain', '1'); else el.removeAttribute('data-explain');
  }, [explainMode]);
  useEffect(() => { applyTheme(readTheme()); }, []);

  const value: ExplainApi = {
    open, openNumber, back, closeAll, stack, explainMode, setExplainMode,
    narrator: health?.narrator?.available === true, health, serverDown, recheck,
    source: src, registry, retryRegistry, loadCard, numberEntry, screenEntry, _register,
    _version: version, mounted: true,
  };
  return <Ctx.Provider value={value}>{children}{sheetHost}</Ctx.Provider>;
}

// ---- hooks ---------------------------------------------------------------------------------

export function useCardIndex(): CardIndexEntry[] | null {
  return useExplain().registry.models?.cards_index ?? null;
}

export function useVocabulary(): Vocabulary | null {
  return useExplain().registry.models?.vocabulary ?? null;
}

export function useModelStatus(id: string): ModelStatus | null {
  const m = useExplain().registry.models?.models;
  return m?.find((x) => x.card === id || x.name === id) ?? null;
}

export function useTerm(id: string): Term | null {
  return useExplain().registry.terms?.get(id) ?? null;
}

export interface CardState { data: CardFull | null; error: string | null; loading: boolean }

/** One card. `live: false` (tips) is text only; `live: true` (sheets) adds data and accuracy. */
export function useCard(id: string | null, { live }: { live: boolean }): CardState {
  const { loadCard } = useExplain();
  const [s, setS] = useState<CardState>({ data: null, error: null, loading: !!id });
  useEffect(() => {
    if (!id) { setS({ data: null, error: null, loading: false }); return; }
    let on = true;
    setS((p) => ({ ...p, loading: true, error: null }));
    loadCard(id, live).then(
      (data) => { if (on) setS({ data, error: null, loading: false }); },
      (e) => { if (on) setS({ data: null, error: String(e), loading: false }); });
    return () => { on = false; };
  }, [id, live, loadCard]);
  return s;
}

/**
 * Register a page's number specs with the data on screen, so `?sheet=number:<id>` reopens
 * the sheet on reload or from a shared link. Call once per page with all its specs.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function useRegisterNumbers(specs: Record<string, NumberSpec<any>>, data: unknown): void {
  const { _register } = useExplain();
  useEffect(() => {
    if (data === null || data === undefined) return;
    const ids = Object.values(specs).map((s) => s.id);
    for (const s of Object.values(specs)) _register('number', s.id, { spec: s, data });
    return () => { for (const id of ids) _register('number', id, null); };
  }, [specs, data, _register]);
}

/** Register screen sheets (`screen:<id>`) this page can render, e.g. 'car_facts'. */
export function useRegisterScreens(defs: Record<string, ScreenDef>): void {
  const { _register } = useExplain();
  useEffect(() => {
    const ids = Object.keys(defs);
    for (const id of ids) _register('screen', id, defs[id]);
    return () => { for (const id of ids) _register('screen', id, null); };
  }, [defs, _register]);
}

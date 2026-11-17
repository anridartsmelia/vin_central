import { useCallback, useEffect, useState } from 'react';
import type { VinPrice, VpStatistical, VpStatMethod } from '../../api/client';
import { storageGet, storageSet } from '../../kit/storage';
import type { BuyView } from './buyView';

/**
 * How the car page makes its figures (2026-10-26, the user's request for a mode that is "not AI").
 *
 *   'blend'        the default answer: each target's backtest champion (the resale's is the blend,
 *                  whose tree half is machine learning). Nothing changes for anyone who never switches.
 *   'statistical'  the server's `statistical` block of the same answer: the price formula for the
 *                  resale (the price regression, labelled, where the formula refuses the car), the
 *                  best statistical method for the new and auction prices, the hazard model for the
 *                  time to sell, and the bid and the deal fed with those. Never a machine-learning figure.
 *
 * The choice is per user and per browser: there is no server-side user preference in this app, so it
 * lives in local storage (kit/storage: every access inside try/catch), keyed by the signed-in user's id
 * so two people on one computer keep their own choice. Storage that fails keeps the default.
 */
export type PriceMode = 'blend' | 'statistical';
export const PRICE_MODES: readonly PriceMode[] = ['blend', 'statistical'];
export const DEFAULT_PRICE_MODE: PriceMode = 'blend';

/** The storage key for one user (`vp.car.priceMode.<id>`); `anon` when nobody is known. */
export function priceModeKey(userId: string | number | null | undefined): string {
  const id = userId == null || userId === '' ? 'anon' : String(userId).replace(/[^A-Za-z0-9_-]/g, '_');
  return `vp.car.priceMode.${id}`;
}

export function readPriceMode(userId: string | number | null | undefined): PriceMode {
  const v = storageGet(priceModeKey(userId));
  return v === 'statistical' || v === 'blend' ? v : DEFAULT_PRICE_MODE;
}

/** True when the choice was stored (false: it holds for this page only). */
export function writePriceMode(userId: string | number | null | undefined, mode: PriceMode): boolean {
  return storageSet(priceModeKey(userId), mode);
}

/** [mode, set] for the signed-in user; re-read when the user changes. */
export function usePriceMode(userId: string | number | null | undefined): [PriceMode, (m: PriceMode) => void] {
  const [mode, setMode] = useState<PriceMode>(() => readPriceMode(userId));
  useEffect(() => { setMode(readPriceMode(userId)); }, [userId]);
  const set = useCallback((m: PriceMode) => {
    setMode(m);
    writePriceMode(userId, m);
  }, [userId]);
  return [mode, set];
}

// ---- the statistical answer ------------------------------------------------------------------

/** Families statistical mode may show (the server's own list is checked against this). */
export const STAT_FAMILIES: readonly string[] = ['statistical', 'baseline'];

/** What a BuyView carries in statistical mode, beside its figures: who made each one and the working. */
export interface StatInfo {
  methods: NonNullable<VpStatistical['methods']>;
  math: NonNullable<VpStatistical['math']>;
  /** The resale's own role: the price formula, or the price regression as the fallback. */
  resaleRole: 'engine' | 'fallback' | null;
  resaleOk: boolean;
  reason: string | null;
  acceptanceDate: string | null;
}

/**
 * The answer as statistical mode shows it: the default answer with the statistical targets, bid,
 * deal and caveats in place of the default ones, or null when the server sent no usable statistical
 * block (an older server, or a failure it reported). Never mixes the two: every figure that
 * BuyView reads (targets, max_bid, deal) is replaced, and anything not replaced is a fact about the
 * car (provenance, resolution, the price formula's statuses), not a price.
 */
export function statisticalAnswer(r: VinPrice | null | undefined): VinPrice | null {
  const s = r?.statistical;
  if (!r || !r.ok || !s || !s.ok || !s.targets) return null;
  if (!isStatistical(s)) return null;
  return { ...r, targets: s.targets, max_bid: s.max_bid, deal: s.deal, caveats: s.caveats ?? [] };
}

/** True when no figure in the block comes from a family outside STAT_FAMILIES (belt and braces). */
export function isStatistical(s: VpStatistical): boolean {
  for (const t of Object.values(s.targets ?? {})) {
    if (!t) continue;
    if (t.champion && !STAT_FAMILIES.includes(t.champion.family)) return false;
    for (const e of t.approaches ?? []) if (!STAT_FAMILIES.includes(e.family)) return false;
  }
  return true;
}

export function statInfo(r: VinPrice | null | undefined): StatInfo | null {
  const s = r?.statistical;
  if (!s || !s.ok) return null;
  const role = s.targets?.resale?.champion?.role;
  return {
    methods: s.methods ?? {},
    math: s.math ?? {},
    resaleRole: role === 'engine' || role === 'fallback' ? role : null,
    resaleOk: s.resale_ok ?? !!s.targets?.resale?.ok,
    reason: s.reason ?? null,
    acceptanceDate: s.acceptance_date ?? null,
  };
}

/** The BuyView of the statistical answer, carrying its StatInfo; null when there is none. */
export function withStat(view: BuyView | null, info: StatInfo | null): BuyView | null {
  return view && info ? { ...view, stat: info } : view;
}

/** The method behind one figure, or null. */
export function methodOf(info: StatInfo | undefined | null, figure: keyof NonNullable<VpStatistical['methods']>): VpStatMethod | null {
  return info?.methods?.[figure] ?? null;
}

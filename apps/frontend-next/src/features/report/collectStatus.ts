import { useEffect, useState } from 'react';
import { apiUrl } from '../../kit/apiBase';
import { request } from '../../kit/http';
import type { ModuleId } from './types';
import { isMock } from './api';

/**
 * GET /api/collect/status (every role): which paid sources are set up on this instance
 * ({paid_off, apiauctions, carfax, ai, scrapers}; false = not configured). Read once per page load and
 * shared, so the paid rows are off before anyone ticks them. A failed read leaves the rows to the estimate.
 */
export interface CollectStatus { paid_off?: boolean; apiauctions?: boolean; carfax?: boolean; ai?: boolean; autohelperbot?: boolean; scrapers?: boolean }

let probe: Promise<CollectStatus | null> | null = null;
export function collectStatus(): Promise<CollectStatus | null> {
  if (isMock()) return Promise.resolve(null);
  probe ??= request<CollectStatus>(apiUrl('/collect/status'), { timeoutMs: 8000 }).catch(() => { probe = null; return null; });
  return probe;
}

const KEY: Partial<Record<ModuleId, keyof CollectStatus>> = {
  'collect.apiauctions': 'apiauctions',
  'collect.carfax': 'carfax',
  'ai.guarantee': 'ai',
};

/** True when the status says this paid part cannot run here. */
export function offHere(id: ModuleId, st: CollectStatus | null): boolean {
  const k = KEY[id];
  if (!st || !k) return false;
  return st[k] === false || (st.paid_off === true && st[k] !== true);
}

export function useCollectStatus(): CollectStatus | null {
  const [st, setSt] = useState<CollectStatus | null>(null);
  useEffect(() => { let on = true; void collectStatus().then((s) => { if (on) setSt(s); }); return () => { on = false; }; }, []);
  return st;
}

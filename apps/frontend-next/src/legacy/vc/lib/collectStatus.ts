import { useEffect, useState } from 'react';
import { req } from '../api/client';

/**
 * GET /api/collect/status (every signed-in role): which collection sources this instance can run.
 * Only whether a key is set, never its value. One request per page load, shared by every screen
 * that disables a collect / scrape / fetch button before anyone clicks it.
 *
 * `null` while unknown (and when an older backend has no such route): callers then leave their
 * buttons as they were, so nothing is disabled on a guess.
 */
export interface CollectStatus {
  paid_off?: boolean;
  demo_paid_off?: boolean;
  scrapers?: boolean;
  apiauctions?: boolean;
  carfax?: boolean;
  autohelperbot?: boolean;
  ai?: boolean;
}

let probe: Promise<CollectStatus | null> | null = null;

export function loadCollectStatus(): Promise<CollectStatus | null> {
  return (probe ??= req<CollectStatus>('/collect/status').catch(() => null));
}

export function useCollectStatus(): CollectStatus | null {
  const [s, setS] = useState<CollectStatus | null>(null);
  useEffect(() => {
    let live = true;
    loadCollectStatus().then((v) => { if (live) setS(v); });
    return () => { live = false; };
  }, []);
  return s;
}

/** The reason shown next to a switched-off button, in the reader's language. Georgian is a [native] draft. */
export const NOT_CONFIGURED_TEXT = {
  en: 'Not configured on this instance',
  ka: 'ამ სერვერზე არ არის გამართული', // [native]
};

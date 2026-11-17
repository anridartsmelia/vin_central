import { useMemo } from 'react';
import type { Forward, Meta } from '../../api/client';
import { useCard } from '../../kit/explain/context';
import { useApi } from '../../kit/useApi';
import type { ApiState } from '../../kit/useApi';
import { matchTest } from './forward';
import { forwardShared, metaShared } from './load';
import type { ForwardView, TestState } from './forward';

/**
 * One live forecast plus the test record of the method that ran it.
 *
 * The record is the `forward` registry card's live accuracy (cached for the session by
 * the explanation layer, so a page with eight body types fetches it once). The forecast
 * comes first: the verdict waits for the record only to decide whether its up-or-down
 * call may be printed, and says so in words if the record never arrives.
 */
export function useForwardView(grain: string, key: string, scope: string, enabled = true): {
  fw: ApiState<Forward>;
  view: ForwardView | null;
} {
  const fw = useApi(() => forwardShared({ grain, key }), [grain, key], { enabled, timeoutMs: 30_000 });
  const card = useCard(enabled ? 'forward' : null, { live: true });
  const view = useMemo<ForwardView | null>(() => {
    if (!fw.data) return null;
    const test = card.data ? matchTest(card.data.accuracy, fw.data) : null;
    const testState: TestState = card.loading ? 'loading' : card.error ? 'failed' : card.data ? 'ok' : 'none';
    return { f: fw.data, test, testState, scope };
  }, [fw.data, card.data, card.loading, card.error, scope]);
  return { fw, view };
}

/** /api/meta for the Market pages (which levels and body types a forecast exists for). */
export function useMeta(): ApiState<Meta> {
  return useApi(() => metaShared(), []);
}

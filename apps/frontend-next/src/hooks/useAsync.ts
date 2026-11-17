import { useEffect, useRef, useState } from 'react';

export interface Async<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
}

/**
 * Fetch, with the two things every call here needs and kept getting by hand.
 *
 * **Staleness.** Every component was repeating a `let live = true` closure to
 * stop a slow response overwriting a newer one. Getting that wrong is invisible
 * until someone drags the origin slider and watches the chart settle on the
 * wrong month, so it belongs in one place.
 *
 * **Local failure.** A panel that cannot load says so. An earlier version let
 * one 404 blank the whole page, which is how a race on the grain switch turned
 * into a white screen.
 *
 * `enabled` skips the call entirely rather than firing and discarding it —
 * some of these are model calls.
 */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[],
                            enabled = true): Async<T> {
  const [state, setState] = useState<Async<T>>({ data: null, error: null, loading: enabled });
  const seq = useRef(0);

  useEffect(() => {
    // Bump the sequence on the way out, or a request that was already in
    // flight when this became disabled still matches `seq` when it lands and
    // repopulates the state we just cleared — the card comes back to life
    // after the input that asked for it is gone.
    if (!enabled) { seq.current++; setState({ data: null, error: null, loading: false }); return; }
    const mine = ++seq.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    fn().then(
      (data) => { if (mine === seq.current) setState({ data, error: null, loading: false }); },
      (e) => { if (mine === seq.current) setState({ data: null, error: String(e), loading: false }); },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, enabled]);

  return state;
}

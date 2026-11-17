import { useCallback, useEffect, useRef, useState } from 'react';
import { useLang } from './i18n';
import { HttpError, TIMEOUT_MS, TimeoutError, failKind } from './http';
import type { FailKind, PendingInfo, RequestOptions } from './http';

/** What a request function may use to report progress: pass these to the kit's request calls. */
export interface ApiHooks {
  onPending: NonNullable<RequestOptions['onPending']>;
  onBusy: NonNullable<RequestOptions['onBusy']>;
}

export interface ApiState<T> {
  data: T | null;
  /** The error as text (technical; screens say it in words through FailState). */
  error: string | null;
  kind: FailKind | null;
  /** The error itself when it came from the kit's http (code, rid, retry_after_s, job). */
  cause: HttpError | null;
  loading: boolean;
  /** A compute route answered 202: the result is being prepared (JobPending shows it). */
  pending: PendingInfo | null;
  /** The system said busy: waiting `waitS` seconds before trying again. */
  busy: { waitS: number; attempt: number } | null;
  /** Run the request again. */
  retry: () => void;
}

/**
 * `useApi((signal, hooks) => api.x(..., { signal, ...hooks }), [deps])`: a fetch hook for
 * every screen.
 *
 * What it adds to hooks/useAsync:
 * - **lang is a dependency automatically.** Server prose is composed in the language the
 *   request asked for, so a request that does not refetch on a language switch leaves
 *   English on a Georgian page (spec section 8.6).
 * - **15 s timeout** per request. A skeleton for up to 15 s, then a failure state in words;
 *   never "loading..." forever (section 4.21). A 202 is not a failure: while a result is
 *   being prepared `pending` is set (and `loading` stays true), for up to 90 s of polling.
 * - **retry()** for the FailState button.
 * - **Stale data kept while reloading,** so re-pricing a car dims the answer instead of
 *   blanking it. A failure clears it: a stale answer must not pass for a current one.
 * - **Staleness guard:** a slow response never overwrites a newer one.
 *
 * A function that ignores `hooks` works as before; one that passes them on gets `pending`
 * and `busy` for free.
 */
export function useApi<T>(fn: (signal: AbortSignal, hooks: ApiHooks) => Promise<T>, deps: unknown[],
                          opts: { enabled?: boolean; timeoutMs?: number } = {}): ApiState<T> {
  const { lang } = useLang();
  const enabled = opts.enabled ?? true;
  const ms = opts.timeoutMs ?? TIMEOUT_MS;
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<Omit<ApiState<T>, 'retry'>>(
    { data: null, error: null, kind: null, cause: null, loading: enabled, pending: null, busy: null });
  const seq = useRef(0);

  useEffect(() => {
    if (!enabled) {
      seq.current++;
      setState({ data: null, error: null, kind: null, cause: null, loading: false, pending: null, busy: null });
      return;
    }
    const mine = ++seq.current;
    const ctl = new AbortController();
    let timedOut = false;
    // The per-request timeout is the kit's; this outer timer only guards a function that
    // never settles. A job being polled can legitimately take longer, so it is generous.
    const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, ms + 100_000);
    setState((s) => ({ ...s, loading: true, error: null, kind: null, cause: null, pending: null, busy: null }));
    const hooks: ApiHooks = {
      onPending: (p) => { if (mine === seq.current) setState((s) => ({ ...s, pending: p, busy: null })); },
      onBusy: (b) => { if (mine === seq.current) setState((s) => ({ ...s, busy: b })); },
    };
    fn(ctl.signal, hooks).then(
      (data) => { if (mine === seq.current) setState({ data, error: null, kind: null, cause: null, loading: false, pending: null, busy: null }); },
      (e) => {
        if (mine !== seq.current) return;
        const err = timedOut ? new TimeoutError('request', ms) : e;
        setState({
          data: null, error: String(err), kind: failKind(err), cause: err instanceof HttpError ? err : null,
          loading: false, pending: null, busy: null,
        });
      },
    ).finally(() => clearTimeout(timer));
    return () => { clearTimeout(timer); ctl.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, lang, enabled, tick]);

  const retry = useCallback(() => setTick((n) => n + 1), []);
  return { ...state, retry };
}

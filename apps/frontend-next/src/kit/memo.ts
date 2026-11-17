/**
 * One request shared by every screen that asks for the same slow-changing answer within `ttlMs`.
 *
 * Why: the stage probe (2026-10-21) counted about 40 calls of /api/m/lab/vinprice/meta per session
 * per user, plus one model-card fetch per card on Learn > methods, and normal browsing hit the
 * gateway's 120/min limit. These answers change once a day (the snapshot) or are cached 15 minutes
 * on the server anyway.
 *
 * - A failed request is not kept: the next caller asks again (a 401 after sign-out is never cached).
 * - The shared request runs without any caller's AbortSignal, so one screen closing does not cancel
 *   it for another; each caller's own signal still rejects that caller's promise with an AbortError.
 * - In memory only, per tab; a reload starts empty.
 */
interface Entry { at: number; p: Promise<unknown> }
const MEMO = new Map<string, Entry>();

export function memoRequest<T>(key: string, ttlMs: number, run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  const now = Date.now();
  let e = MEMO.get(key);
  if (!e || now - e.at > ttlMs) {
    const p = run();
    e = { at: now, p };
    MEMO.set(key, e);
    p.catch(() => { if (MEMO.get(key)?.p === p) MEMO.delete(key); });
  }
  const shared = e.p as Promise<T>;
  if (!signal) return shared;
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new DOMException('The request was cancelled.', 'AbortError'));
    if (signal.aborted) { abort(); return; }
    signal.addEventListener('abort', abort, { once: true });
    shared.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

/** Forget everything (sign-out, tests). */
export function clearMemo(): void { MEMO.clear(); }

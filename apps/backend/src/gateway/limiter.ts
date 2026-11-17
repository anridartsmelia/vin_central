/**
 * A limit on how many things one key (a user, an upstream) has running at once, with a short, bounded wait for a free place.
 *
 * Why wait at all: a page opens six panels at the same moment, and a hard refusal of the 4th would make every page load look broken.
 * A request waits up to `waitMs` for a place; past that, or when `queueMax` are already waiting, it is refused and the caller answers
 * 429 concurrency_limited (a user) or 503 busy (an upstream). Waiting is cancelled when the client goes away.
 *
 * Per process: with two replicas a user may have 2 x 3 in flight (documented in the gateway README).
 */
export class LimitRejected extends Error {
  constructor(readonly reason: 'queue_full' | 'timeout' | 'aborted') {
    super(`limit rejected: ${reason}`);
  }
}

interface Waiter {
  grant: () => void;
  reject: (e: LimitRejected) => void;
  timer: NodeJS.Timeout;
  onAbort?: () => void;
  signal?: AbortSignal;
}

interface Slot {
  active: number;
  waiters: Waiter[];
}

export class KeyedLimiter {
  private readonly slots = new Map<string, Slot>();

  constructor(
    private readonly queueMax: number,
    private readonly waitMs: number,
  ) {}

  /** Places taken now for a key (0 when it has none). */
  active(key: string): number {
    return this.slots.get(key)?.active ?? 0;
  }

  waiting(key: string): number {
    return this.slots.get(key)?.waiters.length ?? 0;
  }

  /** Total places taken across all keys. */
  totalActive(): number {
    let n = 0;
    for (const s of this.slots.values()) n += s.active;
    return n;
  }

  /**
   * Takes a place under `limit` for `key`. Resolves to a release function (safe to call more than once). Rejects with LimitRejected.
   */
  acquire(key: string, limit: number, signal?: AbortSignal): Promise<() => void> {
    let slot = this.slots.get(key);
    if (!slot) {
      slot = { active: 0, waiters: [] };
      this.slots.set(key, slot);
    }
    const s = slot;
    if (signal?.aborted) return Promise.reject(new LimitRejected('aborted'));
    if (s.active < limit) {
      s.active++;
      return Promise.resolve(this.releaser(key, s));
    }
    if (s.waiters.length >= this.queueMax || this.waitMs <= 0) return Promise.reject(new LimitRejected('queue_full'));
    return new Promise((resolve, reject) => {
      const w: Waiter = {
        timer: setTimeout(() => {
          this.drop(s, w);
          this.cleanup(key, s);
          reject(new LimitRejected('timeout'));
        }, this.waitMs),
        grant: () => {
          clearTimeout(w.timer);
          if (w.signal && w.onAbort) w.signal.removeEventListener('abort', w.onAbort);
          // the place stays counted: it passes from the releaser to this waiter
          resolve(this.releaser(key, s));
        },
        reject,
        signal,
      };
      if (signal) {
        w.onAbort = () => {
          clearTimeout(w.timer);
          this.drop(s, w);
          this.cleanup(key, s);
          reject(new LimitRejected('aborted'));
        };
        signal.addEventListener('abort', w.onAbort, { once: true });
      }
      s.waiters.push(w);
    });
  }

  private releaser(key: string, s: Slot): () => void {
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const next = s.waiters.shift();
      if (next) {
        next.grant();
        return;
      }
      s.active--;
      this.cleanup(key, s);
    };
  }

  private drop(s: Slot, w: Waiter): void {
    const i = s.waiters.indexOf(w);
    if (i >= 0) s.waiters.splice(i, 1);
  }

  private cleanup(key: string, s: Slot): void {
    if (s.active <= 0 && s.waiters.length === 0 && this.slots.get(key) === s) this.slots.delete(key);
  }
}

/**
 * The last good answer of a catalog route (GET /m/models*, /m/glossary), kept so the Learn pages survive a Python restart
 * (docs/contracts/error-and-states.md section 3: "the stale-on-error cache answers the catalog routes from the last good copy with
 * X-Served-From: cache and Warning: 110 - stale").
 *
 * Only routes the policy marks `cache: stale_on_error` are ever stored, and only a 200 that was not content-encoded. The body is the
 * same for every user (a catalog carries no user data), so the key is the method, path and query, never the user. A bounded LRU by
 * bytes: entries older than `maxAgeMs` are not served.
 */
export interface CachedAnswer {
  status: number;
  /** Response headers worth replaying (content-type, etag, last-modified, cache-control). */
  headers: Record<string, string>;
  body: Buffer;
  storedAt: number;
}

export class StaleCache {
  private readonly map = new Map<string, CachedAnswer>();
  private bytes = 0;

  constructor(
    private readonly maxBytes: number,
    private readonly maxEntryBytes: number,
    private readonly maxAgeMs: number,
  ) {}

  /** The largest body worth collecting while streaming. */
  get entryLimit(): number {
    return this.maxEntryBytes;
  }

  set(key: string, a: CachedAnswer): boolean {
    if (a.body.length > this.maxEntryBytes) return false;
    const old = this.map.get(key);
    if (old) {
      this.bytes -= old.body.length;
      this.map.delete(key);
    }
    this.map.set(key, a);
    this.bytes += a.body.length;
    // Least recently used first (Map keeps insertion order; get() re-inserts).
    for (const [k, v] of this.map) {
      if (this.bytes <= this.maxBytes) break;
      if (k === key) continue;
      this.map.delete(k);
      this.bytes -= v.body.length;
    }
    return true;
  }

  /** The cached answer, or null. A hit becomes the most recently used. */
  get(key: string, now: number = Date.now()): CachedAnswer | null {
    const v = this.map.get(key);
    if (!v) return null;
    if (now - v.storedAt > this.maxAgeMs) {
      this.map.delete(key);
      this.bytes -= v.body.length;
      return null;
    }
    this.map.delete(key);
    this.map.set(key, v);
    return v;
  }

  stats(): { entries: number; bytes: number } {
    return { entries: this.map.size, bytes: this.bytes };
  }
}

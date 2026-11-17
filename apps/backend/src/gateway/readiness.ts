import * as http from 'http';
import * as https from 'https';
import { UpstreamDef } from './gateway.config';

/**
 * What the gateway knows about a platform upstream (the merged Python app) from its /readyz, which answers any caller without an
 * assertion and returns status only (docs/contracts/identity-assertion.md section 2.2, apps/models/.../readiness.py):
 *   200 {"status":"ready","state":"ready|swapping","store_generation":n,"last_assertion_skew_s":x}
 *   503 {"status":"not_ready","state":"starting|loading","reason":"store_loading|db_unavailable|pointer_missing|..."}
 *
 * Used for two things: a per-car route answers 202 `warming` (never a verdict, never an error) while the store is still being
 * built, and /api/health/* reads status() to report whether the models service is up and what clock skew it measured.
 * An answer is reused for `ttlMs` so a burst of lookups costs one probe.
 */
export interface Readiness {
  /** The upstream answered the probe at all. */
  reachable: boolean;
  ready: boolean;
  /** Python's reason code when not ready; null when ready or unreachable. */
  reason: string | null;
  state: string | null;
  skewS: number | null;
  generation: number | null;
  checkedAt: number;
}

const WARMING_REASONS = new Set(['starting', 'store_loading']);

/** The contract's reason_code for a 202 warming, or null when the reason is not a warm-up (the caller answers 503 models_unavailable). */
export function warmingReason(r: Readiness): 'store_loading' | 'pointer_swapping' | null {
  if (!r.reachable) return null;
  if (!r.ready && r.reason && WARMING_REASONS.has(r.reason)) return 'store_loading';
  if (!r.ready && !r.reason && r.state === 'loading') return 'store_loading';
  if (r.state === 'swapping' && !r.ready) return 'pointer_swapping';
  return null;
}

export class ReadinessProbe {
  private readonly cache = new Map<string, Readiness>();
  private readonly inflight = new Map<string, Promise<Readiness>>();

  constructor(
    private readonly ttlMs = 2000,
    private readonly timeoutMs = 1500,
  ) {}

  /** The last answer for an upstream without probing (null before the first probe). */
  last(u: UpstreamDef): Readiness | null {
    return this.cache.get(u.name) ?? null;
  }

  async check(u: UpstreamDef, maxAgeMs: number = this.ttlMs): Promise<Readiness> {
    const hit = this.cache.get(u.name);
    if (hit && Date.now() - hit.checkedAt < maxAgeMs) return hit;
    const running = this.inflight.get(u.name);
    if (running) return running;
    const p = this.probe(u).finally(() => this.inflight.delete(u.name));
    this.inflight.set(u.name, p);
    const r = await p;
    this.cache.set(u.name, r);
    return r;
  }

  /** Forget what is known (a request just failed to connect: the next check must look again). */
  markDown(u: UpstreamDef): void {
    this.cache.set(u.name, { reachable: false, ready: false, reason: null, state: null, skewS: null, generation: null, checkedAt: Date.now() });
  }

  private probe(u: UpstreamDef): Promise<Readiness> {
    return new Promise((resolve) => {
      const down: Readiness = { reachable: false, ready: false, reason: null, state: null, skewS: null, generation: null, checkedAt: Date.now() };
      const lib = u.url.protocol === 'https:' ? https : http;
      const req = lib.request(
        { protocol: u.url.protocol, hostname: u.url.hostname.replace(/^\[|\]$/g, ''), port: u.url.port || undefined, path: u.readyPath, method: 'GET', headers: { accept: 'application/json' }, timeout: this.timeoutMs },
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (c: Buffer) => {
            size += c.length;
            if (size <= 8192) chunks.push(c);
          });
          res.on('end', () => {
            let j: Record<string, unknown> = {};
            try {
              j = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
            } catch {
              /* a probe answer that is not JSON still tells us the status code */
            }
            const ready = res.statusCode === 200 && (j.status === undefined || j.status === 'ready');
            resolve({
              reachable: true,
              ready,
              reason: ready ? null : typeof j.reason === 'string' ? j.reason : null,
              state: typeof j.state === 'string' ? j.state : null,
              skewS: typeof j.last_assertion_skew_s === 'number' ? j.last_assertion_skew_s : null,
              generation: typeof j.store_generation === 'number' ? j.store_generation : null,
              checkedAt: Date.now(),
            });
          });
          res.on('error', () => resolve(down));
        },
      );
      req.on('timeout', () => req.destroy());
      req.on('error', () => resolve(down));
      req.end();
    });
  }
}

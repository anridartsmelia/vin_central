import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface ModelsStatus {
  /** MODELS_URL is set. */
  configured: boolean;
  /** The Python app answered at all. */
  reachable: boolean;
  /** It answered /readyz with 200 (the store is built). */
  ready: boolean;
  /** ready | swapping | loading, as the Python app reports it (readiness.py). */
  state?: string;
  reason?: string;
  store_generation?: number;
  /** Seconds between this clock and the last assertion the Python app verified (a clock or key problem shows here first). */
  assertion_skew_s?: number;
  latency_ms?: number;
  checked_at: string;
}

/**
 * Asks the Python app whether it is up: GET {MODELS_URL}/readyz, which answers status only and needs no assertion on the pod
 * network (docs/contracts/access-matrix.md section 8, rule 5). Never sends a credential, never reads more than a status document.
 * The answer is cached for a few seconds and concurrent callers share one request, so a probe every second from Kubernetes plus
 * a metrics scrape cannot turn into a load on Python.
 */
@Injectable()
export class ModelsProbeService {
  private readonly url: string | null;
  private readonly timeoutMs: number;
  private readonly ttlMs: number;
  private cached: { at: number; value: ModelsStatus } | null = null;
  private inflight: Promise<ModelsStatus> | null = null;

  constructor(config: ConfigService) {
    const raw = (config.get<string>('MODELS_URL') ?? '').trim().replace(/\/+$/, '');
    this.url = /^https?:\/\//i.test(raw) ? raw : null;
    this.timeoutMs = Math.max(200, Number(config.get<string>('MODELS_PROBE_TIMEOUT_MS', '1500')) || 1500);
    this.ttlMs = Math.max(0, Number(config.get<string>('MODELS_PROBE_TTL_MS', '3000')) || 0);
  }

  async status(): Promise<ModelsStatus> {
    if (!this.url) return { configured: false, reachable: false, ready: false, reason: 'MODELS_URL is not set', checked_at: new Date().toISOString() };
    const now = Date.now();
    if (this.cached && now - this.cached.at < this.ttlMs) return this.cached.value;
    if (!this.inflight) {
      this.inflight = this.fetchStatus().finally(() => {
        this.inflight = null;
      });
    }
    const value = await this.inflight;
    this.cached = { at: Date.now(), value };
    return value;
  }

  private async fetchStatus(): Promise<ModelsStatus> {
    const t0 = Date.now();
    const checked_at = new Date().toISOString();
    try {
      const r = await fetch(`${this.url}/readyz`, { method: 'GET', signal: AbortSignal.timeout(this.timeoutMs), redirect: 'error', headers: { accept: 'application/json' } });
      const latency_ms = Date.now() - t0;
      let body: Record<string, unknown> = {};
      try {
        const parsed: unknown = JSON.parse((await r.text()).slice(0, 4096));
        if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
      } catch {
        /* a body that is not JSON is treated as no detail */
      }
      const out: ModelsStatus = { configured: true, reachable: true, ready: r.status === 200 && body.status !== 'not_ready', latency_ms, checked_at };
      if (typeof body.state === 'string') out.state = body.state.slice(0, 20);
      if (typeof body.reason === 'string') out.reason = body.reason.slice(0, 80);
      if (typeof body.store_generation === 'number') out.store_generation = body.store_generation;
      if (typeof body.last_assertion_skew_s === 'number') out.assertion_skew_s = body.last_assertion_skew_s;
      if (!out.ready && !out.reason) out.reason = `readyz answered ${r.status}`;
      return out;
    } catch (e) {
      const name = (e as { name?: string }).name;
      return {
        configured: true,
        reachable: false,
        ready: false,
        reason: name === 'TimeoutError' || name === 'AbortError' ? 'no answer in time' : 'connection refused or failed',
        latency_ms: Date.now() - t0,
        checked_at,
      };
    }
  }
}

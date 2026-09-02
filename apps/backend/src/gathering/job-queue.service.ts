import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface QueuedWork {
  /** Grouping key — a VIN. Duplicate keys are coalesced, not queued twice. */
  key: string;
  /** Which pool handles it, so slow scrapers can't starve fast API lookups. */
  pool: string;
  run: () => Promise<unknown>;
}

interface Pool {
  name: string;
  size: number;
  active: number;
  queue: QueuedWork[];
  /** Keys currently queued or running in this pool. */
  inFlight: Set<string>;
}

/**
 * In-process job queue with per-pool worker concurrency.
 *
 * This replaces "do everything inside the HTTP request" with submit-and-return:
 * work is queued, a bounded set of workers drains it, and progress is observable
 * through the gathering_jobs / VIN status already written to Postgres.
 *
 * NOTE: this is an in-process queue, not RabbitMQ. It survives nothing if the
 * process restarts — jobs left `pending`/`running` in the DB are the recovery
 * signal. Swapping this class for a broker-backed one later needs no changes
 * to callers.
 */
@Injectable()
export class JobQueueService {
  private readonly logger = new Logger(JobQueueService.name);
  private readonly pools = new Map<string, Pool>();

  constructor(private readonly config: ConfigService) {
    // Fast API lookups get more workers; browser scrapers stay serial.
    this.definePool('api', Number(this.config.get('POOL_API_WORKERS', 3)));
    this.definePool('scraper', Number(this.config.get('POOL_SCRAPER_WORKERS', 1)));
  }

  private definePool(name: string, size: number) {
    this.pools.set(name, { name, size: Math.max(1, size), active: 0, queue: [], inFlight: new Set() });
  }

  private pool(name: string): Pool {
    return this.pools.get(name) ?? this.pools.get('api')!;
  }

  /** True if this key is already queued or running in that pool. */
  isInFlight(key: string, pool = 'api'): boolean {
    return this.pool(pool).inFlight.has(key);
  }

  /**
   * Add work. Returns `queued:false` when the same key is already in flight —
   * the caller should treat that as "already being gathered".
   */
  enqueue(work: QueuedWork): { queued: boolean; position: number } {
    const p = this.pool(work.pool);
    if (p.inFlight.has(work.key)) {
      return { queued: false, position: p.queue.findIndex((w) => w.key === work.key) + 1 };
    }
    p.inFlight.add(work.key);
    p.queue.push(work);
    const position = p.queue.length;
    // Kick workers on the next tick so the HTTP response returns first.
    setImmediate(() => this.drain(p));
    return { queued: true, position };
  }

  private drain(p: Pool) {
    while (p.active < p.size && p.queue.length > 0) {
      const work = p.queue.shift()!;
      p.active++;
      void work
        .run()
        .catch((err) =>
          this.logger.error(`[${p.name}] ${work.key} failed: ${err?.message ?? err}`),
        )
        .finally(() => {
          p.active--;
          p.inFlight.delete(work.key);
          this.drain(p);
        });
    }
  }

  /** Queue depth per pool — surfaced in the admin dashboard. */
  stats() {
    return [...this.pools.values()].map((p) => ({
      pool: p.name,
      workers: p.size,
      active: p.active,
      waiting: p.queue.length,
    }));
  }
}

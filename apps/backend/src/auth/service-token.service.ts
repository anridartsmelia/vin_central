import { createHash, timingSafeEqual } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/** The scopes a service token can carry (docs/contracts/identity-assertion.md section 3; schemas/common.schema.json serviceScope). */
export const SERVICE_SCOPES = ['worker:claim', 'internal:spend', 'internal:profile'] as const;
export type ServiceScope = (typeof SERVICE_SCOPES)[number];

/** What a ServiceAuth route learns about its caller (attached to the request as `serviceClient`). */
export interface ServiceClientInfo {
  /** ops.service_client.id; 0 for the legacy shared token. */
  id: number;
  /** The class: models-api, worker-batch, worker-gpu, worker-scrape (or legacy-worker-token). */
  name: string;
  scopes: string[];
  /** What a worker of this class may advertise when it claims (the HTTP worker API; Postgres-connected workers are bound by ops.queue_grant). */
  capabilities: string[];
  queues: string[];
  /** true for the old shared WORKER_TOKEN: the job queue treats it as "the old scrapers", with no per-class limits. */
  legacy: boolean;
}

export const LEGACY_CLIENT: ServiceClientInfo = Object.freeze({
  id: 0,
  name: 'legacy-worker-token',
  scopes: ['worker:claim'],
  capabilities: [],
  queues: [],
  legacy: true,
}) as ServiceClientInfo;

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * The comparison of the old shared worker token, moved here from
 * worker-jobs.controller.ts (which re-exports it). Both sides are hashed to a
 * fixed length first, so the comparison neither depends on where the strings
 * differ nor on how long the guess is, and timingSafeEqual (which throws on
 * unequal lengths) always gets two buffers of the same size. An empty
 * configured token never matches, so an unset WORKER_TOKEN keeps the legacy
 * path closed rather than open.
 */
export function workerTokenMatches(expected: string, supplied: unknown): boolean {
  if (!expected || typeof supplied !== 'string' || supplied.length === 0) return false;
  const a = createHash('sha256').update(expected).digest();
  const b = createHash('sha256').update(supplied).digest();
  return timingSafeEqual(a, b);
}

/** How long a lookup result (found or not) is reused. A revoked token stops working within this time (same margin as the user check: 5 s for a 10 s promise). */
const CACHE_MS = 5_000;
/** last_used_at is written at most this often per client, so a worker polling every few seconds is not a stream of UPDATEs. */
const TOUCH_EVERY_MS = 60_000;
const MAX_PRESENTED_LENGTH = 512;

interface Cached {
  at: number;
  client: ServiceClientInfo | null;
}

/**
 * Scoped, hashed service tokens (ops.service_client).
 *
 * Only the SHA-256 of a token is stored. The presented value is hashed, the
 * row is looked up by that hash (is_active, not expired), and the two digests
 * are compared with timingSafeEqual. A token has at least 32 random bytes, so
 * a fast hash is enough: there is nothing to brute-force.
 *
 * The old shared WORKER_TOKEN (header X-Worker-Token) is accepted only while
 * WORKER_TOKEN_LEGACY=true. It is OFF unless that is set explicitly: leaving
 * the old token working should be a decision somebody wrote down, not what
 * happens when a key is missing.
 */
@Injectable()
export class ServiceTokenService {
  private readonly logger = new Logger(ServiceTokenService.name);
  private readonly cache = new Map<string, Cached>();
  private readonly lastTouch = new Map<number, number>();
  readonly legacyEnabled: boolean;
  private readonly legacyToken: string;
  private legacyRefusalLogged = false;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    config: ConfigService,
  ) {
    this.legacyEnabled = (config.get<string>('WORKER_TOKEN_LEGACY', '') ?? '').trim().toLowerCase() === 'true';
    this.legacyToken = (config.get<string>('WORKER_TOKEN', '') ?? '').trim();
    if (this.legacyEnabled && !this.legacyToken) {
      this.logger.warn('WORKER_TOKEN_LEGACY=true but WORKER_TOKEN is empty: the legacy worker token stays closed.');
    }
    this.logger.log(
      this.legacyEnabled
        ? 'Legacy shared worker token ACCEPTED on /api/worker-api (WORKER_TOKEN_LEGACY=true); scoped service tokens are the normal path.'
        : 'Legacy shared worker token refused (WORKER_TOKEN_LEGACY is not true); only scoped service tokens open /api/worker-api.',
    );
  }

  /** The service client a presented X-Service-Token belongs to, or null (unknown, revoked, expired, malformed). */
  async authenticate(presented: unknown, now = Date.now()): Promise<ServiceClientInfo | null> {
    if (typeof presented !== 'string' || presented.length === 0 || presented.length > MAX_PRESENTED_LENGTH) return null;
    const digest = sha256Hex(presented);
    const hit = this.cache.get(digest);
    if (hit && now - hit.at < CACHE_MS) return hit.client;

    const rows: Array<{
      id: string | number;
      name: string;
      token_sha256: string;
      scopes: string[] | null;
      capabilities: string[] | null;
      queues: string[] | null;
    }> = await this.db.query(
      `SELECT id, name, token_sha256, scopes, capabilities, queues
         FROM ops.service_client
        WHERE token_sha256 = $1 AND is_active AND (expires_at IS NULL OR expires_at > now())`,
      [digest],
    );
    let client: ServiceClientInfo | null = null;
    const row = rows[0];
    if (row && /^[0-9a-f]{64}$/.test(row.token_sha256)) {
      const same = timingSafeEqual(Buffer.from(row.token_sha256, 'hex'), Buffer.from(digest, 'hex'));
      if (same) {
        client = {
          id: Number(row.id),
          name: row.name,
          scopes: row.scopes ?? [],
          capabilities: row.capabilities ?? [],
          queues: row.queues ?? [],
          legacy: false,
        };
      }
    }
    if (this.cache.size > 1000) this.sweep(now);
    this.cache.set(digest, { at: now, client });
    if (client) this.touch(client.id, now);
    return client;
  }

  /** The legacy client when `supplied` is the old shared token AND the flag is on; null otherwise. */
  legacyClient(supplied: unknown): ServiceClientInfo | null {
    if (!this.legacyEnabled) {
      if (!this.legacyRefusalLogged && typeof supplied === 'string' && supplied.length > 0) {
        this.legacyRefusalLogged = true;
        this.logger.warn('A request presented the legacy X-Worker-Token but WORKER_TOKEN_LEGACY is not true: refused. Move that worker to a scoped X-Service-Token.');
      }
      return null;
    }
    return workerTokenMatches(this.legacyToken, supplied) ? LEGACY_CLIENT : null;
  }

  private touch(id: number, now: number): void {
    if (now - (this.lastTouch.get(id) ?? 0) < TOUCH_EVERY_MS) return;
    this.lastTouch.set(id, now);
    this.db
      .query('UPDATE ops.service_client SET last_used_at = now() WHERE id = $1', [id])
      .catch((e: Error) => this.logger.warn(`could not record last_used_at for service client ${id}: ${e.message}`));
  }

  private sweep(now: number): void {
    for (const [k, c] of this.cache) if (now - c.at >= CACHE_MS) this.cache.delete(k);
    if (this.cache.size > 1000) this.cache.clear();
  }
}

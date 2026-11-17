import { randomBytes } from 'crypto';
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { DataSource } from 'typeorm';

/**
 * Server-side sign-out (review "Sign-out and password changes do not revoke sessions").
 *
 * Every token carries a random `jti`. POST /api/auth/logout lists it in ops.session_revocation (migration ops/0101) and the strategy refuses a
 * listed token from then on: on this replica at once (the in-memory set), on another replica within CACHE_MS (the per-token lookup cache).
 * Only the one session is ended, so people who share a demo login do not sign each other out; a password change ends every session of the
 * account through the password fingerprint (pv) instead.
 *
 * Fails safe for availability: when the table is missing (migration not applied yet) or the database errors, a lookup answers "not revoked"
 * and logs once; the sign-out still clears the cookie. The table is created by DB_MIGRATE=true on one instance.
 */
export const REVOCATION_CACHE_MS = 5_000;
const JTI_RE = /^[0-9a-f]{32}$/;

export function newJti(): string {
  return randomBytes(16).toString('hex');
}

@Injectable()
export class SessionRevocationService implements OnModuleDestroy {
  private readonly logger = new Logger('SessionRevocation');
  /** Revoked here: refused at once whatever the cache says. jti -> expiry (ms). */
  private readonly local = new Map<string, number>();
  /** Lookups: jti -> { at, revoked }. */
  private readonly cache = new Map<string, { at: number; revoked: boolean }>();
  private warned = false;
  private readonly timer: NodeJS.Timeout;

  constructor(private readonly db: DataSource) {
    this.timer = setInterval(() => void this.sweep(), 10 * 60_000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /** Lists one session as signed out. `expSeconds` is the token's own exp claim (the row is useless after it). */
  async revoke(jti: string, userId: number, expSeconds: number | undefined, reason: 'logout' | 'admin' = 'logout'): Promise<boolean> {
    if (!JTI_RE.test(jti)) return false;
    const expMs = typeof expSeconds === 'number' && expSeconds > 0 ? expSeconds * 1000 : Date.now() + 24 * 3600_000;
    this.local.set(jti, expMs);
    this.cache.set(jti, { at: Date.now(), revoked: true });
    try {
      await this.db.query(
        `INSERT INTO ops.session_revocation (jti, user_id, reason, expires_at) VALUES ($1, $2, $3, to_timestamp($4 / 1000.0))
         ON CONFLICT (jti) DO NOTHING`,
        [jti, userId, reason, expMs],
      );
      return true;
    } catch (e) {
      this.warnOnce(e);
      return false;
    }
  }

  /** True when the session id is listed as signed out. */
  async isRevoked(jti: string | undefined): Promise<boolean> {
    if (!jti) return false;
    const now = Date.now();
    const exp = this.local.get(jti);
    if (exp !== undefined) {
      if (exp > now) return true;
      this.local.delete(jti);
    }
    const hit = this.cache.get(jti);
    if (hit && now - hit.at < REVOCATION_CACHE_MS) return hit.revoked;
    let revoked = false;
    try {
      const rows: unknown[] = await this.db.query('SELECT 1 FROM ops.session_revocation WHERE jti = $1 AND expires_at > now()', [jti]);
      revoked = rows.length > 0;
    } catch (e) {
      this.warnOnce(e);
    }
    if (this.cache.size > 20_000) this.cache.clear();
    this.cache.set(jti, { at: now, revoked });
    return revoked;
  }

  private warnOnce(e: unknown): void {
    if (this.warned) return;
    this.warned = true;
    this.logger.warn(`ops.session_revocation is not usable (${(e as Error)?.message ?? e}); sign-out clears the cookie only until migration ops/0101 is applied.`);
  }

  private async sweep(): Promise<void> {
    const now = Date.now();
    for (const [k, exp] of this.local) if (exp <= now) this.local.delete(k);
    for (const [k, v] of this.cache) if (now - v.at >= REVOCATION_CACHE_MS) this.cache.delete(k);
    try {
      await this.db.query("DELETE FROM ops.session_revocation WHERE expires_at < now() - interval '1 hour'");
    } catch {
      /* the table may not exist yet */
    }
  }
}

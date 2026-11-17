import { createHash } from 'crypto';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuthUser } from './decorators';
import { Role, User } from '../entities/user.entity';
import { apiError } from '../common/api-error';
import { extractSessionJwt, readSessionConfig } from './session';
import { SessionRevocationService } from './session-revocation.service';

export interface JwtPayload {
  sub: number;
  email: string;
  role: Role;
  name: string | null;
  /** Password fingerprint: a token issued before a password change names the OLD password and is refused. Absent on tokens of older builds. */
  pv?: string;
  /** The environment that issued it (JWT_ISSUER). Checked by the strategy when JWT_ISSUER is set. */
  iss?: string;
  /** Random session id: POST /api/auth/logout lists it in ops.session_revocation and the token is refused from then on. */
  jti?: string;
  /** Standard claims added by the signer. */
  iat?: number;
  exp?: number;
}

/**
 * The environment a token belongs to. When JWT_ISSUER is set, tokens carry it as `iss` and tokens without it, or with another one, are refused, so a token minted
 * by one environment (stage, a replica set with another secret copied by mistake, a test) is no session on another even if both share a signing secret.
 * Unset = no claim and no check (the previous behaviour), which is the live demo's setting.
 */
export function jwtIssuer(config: Pick<ConfigService, 'get'>): string | undefined {
  let v = (config.get<string>('JWT_ISSUER') ?? '').trim();
  // Security leftover 'JWT environment claim not checked across stage/demo/live': an instance that says what it is (VIN_DEMO=1,
  // VIN_STAGE=1) names itself even when JWT_ISSUER was left out, so its sessions are never sessions on another environment.
  if (!v && String(config.get<string>('VIN_DEMO') ?? '').trim() === '1') v = 'vin-central-demo';
  if (!v && String(config.get<string>('VIN_STAGE') ?? '').trim() === '1') v = 'vin-central-stage';
  if (!v) return undefined;
  if (!/^[A-Za-z0-9._:-]{1,64}$/.test(v)) throw new Error('JWT_ISSUER may hold letters, digits and . _ : - only (at most 64 characters).');
  return v;
}

/** A short, one-way fingerprint of the stored password hash. Changing the password changes it; it reveals nothing usable about the hash. */
export function passwordFingerprint(hash: string | null | undefined): string {
  return createHash('sha256').update(`pv1:${hash ?? ''}`).digest('hex').slice(0, 16);
}

/**
 * The secret this code used to fall back to when JWT_SECRET was not set. It is
 * in the repository, so anyone who has read the source can mint a valid
 * superadmin token for a service that booted with it.
 */
const OLD_DEFAULT_JWT_SECRET = 'dev-only-change-me';

/**
 * The one place JWT_SECRET is read and checked. Both the signer
 * (auth.module.ts) and the verifier (JwtStrategy, below) call it, so they can
 * never disagree about what an acceptable secret is.
 *
 * It fails fast, because a service that signs tokens with a published or empty
 * secret is worse than a service that is down: it looks healthy while anybody
 * can log in as anybody. The thrown message names the key and the rule, never a
 * value.
 */
export function requireJwtSecret(config: ConfigService): string {
  const raw = config.get<string>('JWT_SECRET');
  const secret = typeof raw === 'string' ? raw.trim() : '';
  if (!secret) {
    throw new Error(
      'JWT_SECRET is missing or empty. Refusing to start: set a random secret ' +
        '(for example the output of `openssl rand -hex 48`) in the service environment.',
    );
  }
  if (secret === OLD_DEFAULT_JWT_SECRET) {
    throw new Error(
      'JWT_SECRET equals the old default that is published in the repository. ' +
        'Refusing to start: set a random secret (for example `openssl rand -hex 48`).',
    );
  }
  if (secret.length < 32) {
    // Not fatal: a running deployment may hold a shorter secret, and refusing it would
    // take the service down. It is flagged so the next rotation replaces it.
    Logger.warn(
      `JWT_SECRET is only ${secret.length} characters. Use at least 32 random characters at the next rotation.`,
      'JwtSecret',
    );
  }
  return secret;
}

/**
 * How long a database read of a user is reused before it is fetched again.
 *
 * The token is checked against the users table on every request so that
 * disabling an account or changing a role takes effect immediately. Several
 * panels poll every 2.5 seconds, so without a short cache that is a steady
 * stream of identical primary-key lookups. The contract promises that a disabled
 * account or a changed role applies within 10 seconds on every replica
 * (docs/contracts/identity-assertion.md); a 5 second reuse keeps that promise
 * with a margin for the request that arrives right at the edge (a measured
 * 10 s cache came out at 10.1 s), and still costs one query per user per 5 s
 * rather than hundreds. On the replica that makes the change it is immediate
 * (UsersService calls invalidate()).
 */
export const SESSION_CACHE_MS = 5_000;
const CACHE_MS = SESSION_CACHE_MS;

const INACTIVE = () => apiError(401, 'account_disabled', 'This account is no longer active.');

interface Cached {
  at: number;
  user: AuthUser | null;
  /** passwordFingerprint of the stored hash at the time of the read. */
  pv: string;
}

const SUPERSEDED = () => apiError(401, 'session_expired', 'Your session has ended. Sign in again.');

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  private readonly cache = new Map<number, Cached>();

  constructor(
    config: ConfigService,
    @InjectRepository(User) private readonly users: Repository<User>,
    // Optional so a test module that wires the strategy by hand (no database) still boots; AuthModule always provides it.
    @Optional() private readonly revocations?: SessionRevocationService,
  ) {
    super({
      // Bearer first, then the session cookie of this environment (COOKIE_NAME).
      jwtFromRequest: extractSessionJwt(readSessionConfig(config).cookieName),
      ignoreExpiration: false,
      secretOrKey: requireJwtSecret(config),
      // One algorithm, named: a token that claims another one (or "none") is refused before any key is tried.
      algorithms: ['HS256'],
      // This environment's name (JWT_ISSUER), when it has one: a token without it or with another is refused.
      ...(jwtIssuer(config) ? { issuer: jwtIssuer(config) } : {}),
    });
    this.ownIssuer = jwtIssuer(config);
  }

  private readonly ownIssuer: string | undefined;

  /**
   * Identity comes from the database, not from the token.
   *
   * This used to return the JWT payload verbatim, which meant the token *was*
   * the authorization: disabling an account left its session working for the
   * full JWT lifetime (12 hours by default), and a role change — in either
   * direction — did not apply until the user happened to log in again. The
   * "Disable" button in Admin promised something it could not deliver.
   *
   * The token is still what proves who is asking; the users table is what says
   * what they may do.
   */
  async validate(payload: JwtPayload): Promise<AuthUser> {
    // An instance without an issuer of its own (live, a test) refuses a token that names one: that token was minted by stage or
    // the demo, whose users table is another one (the same id is another person there).
    if (!this.ownIssuer && typeof payload.iss === 'string' && payload.iss) throw SUPERSEDED();
    // A signed-out session (its jti listed by POST /api/auth/logout) ends here, before anything else is looked up.
    if (this.revocations && (await this.revocations.isRevoked(payload.jti))) throw SUPERSEDED();
    const hit = this.cache.get(payload.sub);
    if (hit && Date.now() - hit.at < CACHE_MS) {
      if (!hit.user) throw INACTIVE();
      if (payload.pv !== undefined && payload.pv !== hit.pv) throw SUPERSEDED();
      return hit.user;
    }

    // The password hash is selected only to be fingerprinted: it never leaves this function.
    const row = await this.users.findOne({
      where: { id: payload.sub },
      select: { id: true, email: true, name: true, role: true, isActive: true, passwordHash: true },
    });
    const user: AuthUser | null =
      row && row.isActive
        ? { id: row.id, email: row.email, role: row.role, name: row.name ?? null }
        : null;
    const pv = passwordFingerprint(row?.passwordHash);
    this.cache.set(payload.sub, { at: Date.now(), user, pv });
    this.sweep();

    if (!user) throw INACTIVE();
    // A token issued before the last password change names the old password: the session ends (a reset by an admin is how a stolen session is cut off).
    if (payload.pv !== undefined && payload.pv !== pv) throw SUPERSEDED();
    return user;
  }

  /** The cache is one entry per user id; a sweep keeps a long-lived process from holding every id that ever called. */
  private sweep(): void {
    if (this.cache.size < 1000) return;
    const now = Date.now();
    for (const [id, c] of this.cache) if (now - c.at >= CACHE_MS) this.cache.delete(id);
  }

  /** Drop a user's cached row so a change applies on their very next request. */
  invalidate(userId: number): void {
    this.cache.delete(userId);
  }
}

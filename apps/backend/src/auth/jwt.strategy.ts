import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuthUser } from './decorators';
import { Role, User } from '../entities/user.entity';

export interface JwtPayload {
  sub: number;
  email: string;
  role: Role;
  name: string | null;
}

/**
 * How long a database read of a user is reused before it is fetched again.
 *
 * The token is checked against the users table on every request so that
 * disabling an account or changing a role takes effect immediately. Several
 * panels poll every 2.5 seconds, so without a short cache that is a steady
 * stream of identical primary-key lookups. Ten seconds is small enough that a
 * revoked account cannot do anything meaningful in the window, and large enough
 * that polling costs one query per user rather than hundreds.
 */
const CACHE_MS = 10_000;

interface Cached {
  at: number;
  user: AuthUser | null;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  private readonly cache = new Map<number, Cached>();

  constructor(
    config: ConfigService,
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.get<string>('JWT_SECRET', 'dev-only-change-me'),
    });
  }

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
    const hit = this.cache.get(payload.sub);
    if (hit && Date.now() - hit.at < CACHE_MS) {
      if (!hit.user) throw new UnauthorizedException('This account is no longer active.');
      return hit.user;
    }

    const row = await this.users.findOne({ where: { id: payload.sub } });
    const user: AuthUser | null =
      row && row.isActive
        ? { id: row.id, email: row.email, role: row.role, name: row.name ?? null }
        : null;
    this.cache.set(payload.sub, { at: Date.now(), user });

    if (!user) throw new UnauthorizedException('This account is no longer active.');
    return user;
  }

  /** Drop a user's cached row so a change applies on their very next request. */
  invalidate(userId: number): void {
    this.cache.delete(userId);
  }
}

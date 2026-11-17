import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { UsersService } from './users.service';
import { ConfigService } from '@nestjs/config';
import { JwtPayload, jwtIssuer, passwordFingerprint } from './jwt.strategy';
import { LoginThrottleService } from './login-throttle.service';
import { apiError } from '../common/api-error';
import { newJti } from './session-revocation.service';

/**
 * Compared against when the email is unknown, so an unknown email costs one
 * bcrypt just like a known one and the response time does not say which
 * emails exist.
 */
const ABSENT_USER_HASH = bcrypt.hashSync('no-such-user-password', 10);

@Injectable()
export class AuthService {
  private readonly issuer: string | undefined;

  constructor(
    private readonly users: UsersService,
    private readonly jwt: JwtService,
    private readonly throttle: LoginThrottleService,
    config: ConfigService,
  ) {
    this.issuer = jwtIssuer(config);
  }

  /**
   * `ip` is the client address as Express resolved it (TRUST_PROXY decides
   * whether that is the socket or X-Forwarded-For). A locked counter answers
   * 429 before the password is looked at; every failure is counted.
   */
  async login(email: string, password: string, ip = 'unknown', info?: { knownAccount?: boolean }) {
    const mail = (email ?? '').trim();
    // Looked up first so that the audit row of a throttled attempt can also tell a real account (stored as its address) from anything else (stored as a hash,
    // audit-entries.ts). The answer to the caller does not change: an unknown e-mail and a wrong password stay the same 401, a lock the same 429.
    const user = await this.users.findByEmailWithHash(mail);
    if (info) info.knownAccount = !!user;
    // the account's own slow-down (failures from many addresses): waits, never locks (see LoginThrottleService)
    const delay = this.throttle.assertAllowed(ip, mail);
    if (delay > 0) await new Promise((r) => setTimeout(r, delay));
    // The same answer for an unknown email and a wrong password: do not reveal which emails exist.
    const invalid = () => apiError(401, 'invalid_credentials', 'Invalid email or password.');
    const ok = await bcrypt.compare(password ?? '', user?.passwordHash || ABSENT_USER_HASH);
    if (!user || !user.passwordHash || !ok) {
      this.throttle.recordFailure(ip, mail);
      throw invalid();
    }
    // Only someone who proved the password is told the account is disabled (it used to be said before the password was checked).
    if (!user.isActive) {
      this.throttle.recordFailure(ip, mail);
      throw apiError(401, 'account_disabled', 'This account is disabled.');
    }

    this.throttle.recordSuccess(ip, mail);
    await this.users.touchLogin(user.id);
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      role: user.role,
      name: user.name,
      pv: passwordFingerprint(user.passwordHash),
      // the session's own id: signing out lists it server-side (ops.session_revocation), so a copied cookie or token stops working at sign-out
      jti: newJti(),
    };
    return {
      accessToken: await this.jwt.signAsync(payload, { algorithm: 'HS256', ...(this.issuer ? { issuer: this.issuer } : {}) }),
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
    };
  }
}

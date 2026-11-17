import { Body, Controller, Get, HttpCode, Optional, Post, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { JwtPayload, jwtIssuer } from './jwt.strategy';
import { SessionRevocationService } from './session-revocation.service';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { AuthUser, CurrentUser, NoCsrf, Public } from './decorators';
import { clearSessionCookie, extractSessionJwt, readSessionConfig, SessionConfig, setSessionCookie } from './session';

class LoginDto {
  @IsEmail({}, { message: 'A valid email is required.' })
  @MaxLength(254)
  email!: string;

  @IsString()
  @MinLength(1, { message: 'Password is required.' })
  @MaxLength(512)
  password!: string;
}

@Controller('auth')
export class AuthController {
  private readonly session: SessionConfig;

  private readonly issuer: string | undefined;

  constructor(
    private readonly auth: AuthService,
    config: ConfigService,
    // Optional so hand-wired test modules still boot; AuthModule provides both.
    @Optional() private readonly jwt?: JwtService,
    @Optional() private readonly revocations?: SessionRevocationService,
  ) {
    this.session = readSessionConfig(config);
    this.issuer = jwtIssuer(config);
  }

  /**
   * POST /api/auth/login — public. Returns {accessToken, user} exactly as
   * before (Bearer clients, scripts and the old web app keep working) and now
   * ALSO sets the HttpOnly session cookie the new web app uses. No CSRF header
   * is needed here: login is authenticated by the credentials in the body, and
   * a stale cookie in the jar must not make signing in impossible.
   */
  @Public()
  @NoCsrf()
  @HttpCode(200)
  @Post('login')
  async login(
    @Body() body: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const info: { knownAccount?: boolean } = {};
    try {
      return await this.signIn(body, req, res, info);
    } finally {
      (req as Request & { loginKnownAccount?: boolean }).loginKnownAccount = info.knownAccount === true;
    }
  }

  private async signIn(body: LoginDto, req: Request, res: Response, info: { knownAccount?: boolean }) {
    const result = await this.auth.login(body.email, body.password, req.ip || req.socket?.remoteAddress || 'unknown', info);
    setSessionCookie(res, result.accessToken, this.session);
    return result;
  }

  /**
   * POST /api/auth/logout — clears the session cookie and revokes the token's
   * jti server-side (ops.session_revocation), whether it came as the cookie or
   * as a Bearer. Public so that a session that has already expired can still be
   * cleared, but the CSRF guard still applies when a session cookie is present.
   */
  @Public()
  @HttpCode(200)
  @Post('logout')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    // The session ends on the SERVER too. The token of this request (Bearer, else the cookie) is verified and its jti listed in
    // ops.session_revocation, so a copy of the cookie or token is refused from now on. An invalid or expired token has nothing to revoke.
    const token = extractSessionJwt(this.session.cookieName)(req);
    let revoked = false;
    if (token && this.jwt && this.revocations) {
      try {
        const p = await this.jwt.verifyAsync<JwtPayload>(token, { algorithms: ['HS256'], ...(this.issuer ? { issuer: this.issuer } : {}) });
        if (p.jti && typeof p.sub === 'number') revoked = await this.revocations.revoke(p.jti, p.sub, p.exp, 'logout');
      } catch {
        /* not a valid session token: nothing to revoke */
      }
    }
    clearSessionCookie(res, this.session);
    return { ok: true, revoked };
  }

  /** GET /api/auth/me — who am I (from the token or the cookie). */
  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return user;
  }
}

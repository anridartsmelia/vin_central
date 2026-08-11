import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { UsersService } from './users.service';
import { JwtPayload } from './jwt.strategy';

@Injectable()
export class AuthService {
  constructor(
    private readonly users: UsersService,
    private readonly jwt: JwtService,
  ) {}

  async login(email: string, password: string) {
    const user = await this.users.findByEmailWithHash((email ?? '').trim());
    // Same message either way — don't reveal whether the email exists.
    const invalid = new UnauthorizedException('Invalid email or password.');
    if (!user || !user.passwordHash) throw invalid;
    if (!user.isActive) throw new UnauthorizedException('This account is disabled.');
    if (!(await bcrypt.compare(password ?? '', user.passwordHash))) throw invalid;

    await this.users.touchLogin(user.id);
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      role: user.role,
      name: user.name,
    };
    return {
      accessToken: await this.jwt.signAsync(payload),
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
    };
  }
}

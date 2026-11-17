import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JwtModule, type JwtModuleOptions, type JwtSignOptions } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { User } from '../entities/user.entity';
import { UsersService } from './users.service';
import { UsersController } from './users.controller';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { JwtStrategy, requireJwtSecret } from './jwt.strategy';
import { LoginThrottleService } from './login-throttle.service';
import { SessionRevocationService } from './session-revocation.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([User]),
    PassportModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService): JwtModuleOptions => ({
        secret: requireJwtSecret(config),
        signOptions: {
          algorithm: 'HS256',
          // jsonwebtoken types want a StringValue ("12h"), not plain string
          expiresIn: config.get<string>('JWT_EXPIRES_IN', '12h') as JwtSignOptions['expiresIn'],
        },
      }),
    }),
  ],
  providers: [UsersService, AuthService, JwtStrategy, LoginThrottleService, SessionRevocationService],
  controllers: [AuthController, UsersController],
  exports: [UsersService],
})
export class AuthModule {}

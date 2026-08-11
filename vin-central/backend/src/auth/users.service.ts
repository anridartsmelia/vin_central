import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcryptjs';
import { ROLES, Role, User } from '../entities/user.entity';

@Injectable()
export class UsersService implements OnModuleInit {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    @InjectRepository(User) private users: Repository<User>,
    private readonly config: ConfigService,
  ) {}

  /** Seed the first superadmin from env when the table is empty. */
  async onModuleInit() {
    const count = await this.users.count();
    if (count > 0) return;
    const email = this.config.get<string>('SUPERADMIN_EMAIL', '');
    const password = this.config.get<string>('SUPERADMIN_PASSWORD', '');
    if (!email || !password) {
      this.logger.warn(
        'No users yet and SUPERADMIN_EMAIL/SUPERADMIN_PASSWORD are not set — nobody can log in.',
      );
      return;
    }
    await this.create({ email, password, name: 'Super Admin', role: 'superadmin' });
    this.logger.log(`Seeded initial superadmin: ${email}`);
  }

  /** Strip the password hash before anything leaves the API. */
  private safe(u: User) {
    const { passwordHash, ...rest } = u as User & { passwordHash?: string };
    void passwordHash;
    return rest;
  }

  findByEmailWithHash(email: string) {
    return this.users
      .createQueryBuilder('u')
      .addSelect('u.passwordHash')
      .where('LOWER(u.email) = LOWER(:email)', { email })
      .getOne();
  }

  list() {
    return this.users.find({ order: { createdAt: 'ASC' } });
  }

  async create(input: { email: string; password: string; name?: string; role?: Role }) {
    const email = input.email.trim().toLowerCase();
    if (!email.includes('@')) throw new BadRequestException('A valid email is required.');
    if (!input.password || input.password.length < 8) {
      throw new BadRequestException('Password must be at least 8 characters.');
    }
    const role = (input.role ?? 'expert') as Role;
    if (!ROLES.includes(role)) throw new BadRequestException(`Unknown role '${role}'.`);
    if (await this.users.findOne({ where: { email } })) {
      throw new ConflictException('A user with that email already exists.');
    }
    const user = this.users.create({
      email,
      name: input.name?.trim() || null,
      role,
      passwordHash: await bcrypt.hash(input.password, 10),
    });
    return this.safe(await this.users.save(user));
  }

  async update(
    id: number,
    input: { name?: string; role?: Role; isActive?: boolean; password?: string },
  ) {
    const user = await this.users.findOne({ where: { id } });
    if (!user) throw new NotFoundException('User not found.');
    if (input.name !== undefined) user.name = input.name?.trim() || null;
    if (input.role !== undefined) {
      if (!ROLES.includes(input.role)) throw new BadRequestException('Unknown role.');
      user.role = input.role;
    }
    if (input.isActive !== undefined) user.isActive = input.isActive;
    if (input.password) {
      if (input.password.length < 8) {
        throw new BadRequestException('Password must be at least 8 characters.');
      }
      user.passwordHash = await bcrypt.hash(input.password, 10);
    }
    return this.safe(await this.users.save(user));
  }

  async remove(id: number, actingUserId: number) {
    const user = await this.users.findOne({ where: { id } });
    if (!user) throw new NotFoundException('User not found.');
    if (user.id === actingUserId) {
      throw new BadRequestException('You cannot delete your own account.');
    }
    const superadmins = await this.users.count({ where: { role: 'superadmin' } });
    if (user.role === 'superadmin' && superadmins <= 1) {
      throw new BadRequestException('Cannot delete the last superadmin.');
    }
    await this.users.remove(user);
    return { deleted: true, id };
  }

  touchLogin(id: number) {
    return this.users.update(id, { lastLoginAt: new Date() });
  }
}

import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';
import { UsersService } from './users.service';
import { AuthUser, CurrentUser, Roles } from './decorators';
import { ROLES, Role } from '../entities/user.entity';

class CreateUserDto {
  @IsEmail() email!: string;
  @IsString() @MinLength(8, { message: 'Password must be at least 8 characters.' })
  password!: string;
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsIn(ROLES) role?: Role;
}

class UpdateUserDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsIn(ROLES) role?: Role;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsString() @MinLength(8) password?: string;
}

/**
 * User management.
 *  - list/create/update: superadmin + admin
 *  - delete: superadmin only (also enforced globally by RolesGuard for DELETE)
 */
@Controller('users')
@Roles('superadmin', 'admin')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  list() {
    return this.users.list();
  }

  @Post()
  create(@Body() body: CreateUserDto, @CurrentUser() me: AuthUser) {
    return this.users.create(body, me.role);
  }

  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdateUserDto,
    @CurrentUser() me: AuthUser,
  ) {
    return this.users.update(id, body, me.id, me.role);
  }

  @Delete(':id')
  @Roles('superadmin')
  remove(@Param('id', ParseIntPipe) id: number, @CurrentUser() me: AuthUser) {
    return this.users.remove(id, me.id);
  }
}

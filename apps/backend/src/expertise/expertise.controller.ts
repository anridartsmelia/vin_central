import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { AuthUser, CurrentUser } from '../auth/decorators';
import { ExpertiseService } from './expertise.service';

class StartDto {
  @IsString()
  @Length(6, 17)
  @Matches(/^[A-Za-z0-9]+$/, { message: 'vin must be letters and digits' })
  vin!: string;
}

class WrongDto {
  /** guarantee | kukla | recommendation | finding:<i> | restoration:<i> */
  @IsString()
  @Matches(/^(guarantee|kukla|recommendation|finding:\d{1,3}|restoration:\d{1,3})$/, { message: 'unknown item key' })
  key!: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  comment?: string;
}

class FeedbackDto {
  /** Only the items the user marked wrong. An empty list means everything is correct. */
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => WrongDto)
  wrong!: WrongDto[];
}

/**
 * The expertise app (apps/expertise-web): one search page, its history, and the feedback on an answer. Every signed-in
 * role may use it; the spend caps of the platform apply to what a search buys.
 */
@Controller('expertise')
export class ExpertiseController {
  constructor(private readonly svc: ExpertiseService) {}

  /** GET /api/expertise/status: is the AI configured (or the fake engine on). */
  @Get('status')
  status() {
    return this.svc.status();
  }

  /** POST /api/expertise/checks { vin }: start the VIN's check, or open the one it already has. Returns at once; poll the id. */
  @HttpCode(200)
  @Post('checks')
  start(@Body() body: StartDto, @CurrentUser() user: AuthUser) {
    return this.svc.start(body.vin, user);
  }

  /** GET /api/expertise/checks?q=&limit=&offset=: my searches, newest first (offset: the next page). */
  @Get('checks')
  history(
    @CurrentUser() user: AuthUser,
    @Query('q') q?: string,
    @Query('limit') limit = '100',
    @Query('offset') offset = '0',
  ) {
    return this.svc.history(user, Number(limit) || 100, typeof q === 'string' ? q.slice(0, 64) : undefined, Number(offset) || 0);
  }

  /** GET /api/expertise/checks/:id: the check as the app shows it (polled while it runs). */
  @Get('checks/:id')
  one(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthUser) {
    return this.svc.view(id, user);
  }

  /**
   * POST /api/expertise/checks/:id/recheck: check the VIN again (a new, paid check; held sources are reused). Opens the
   * running check of that VIN instead when there is one.
   */
  @HttpCode(200)
  @Post('checks/:id/recheck')
  recheck(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthUser) {
    return this.svc.recheck(id, user);
  }

  /** POST /api/expertise/checks/:id/feedback { wrong: [{ key, comment? }] }: my answer, replaced when sent again. */
  @HttpCode(200)
  @Post('checks/:id/feedback')
  feedback(@Param('id', ParseIntPipe) id: number, @Body() body: FeedbackDto, @CurrentUser() user: AuthUser) {
    return this.svc.saveFeedback(id, body.wrong, user);
  }
}

import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { IsString, Length, Matches } from 'class-validator';
import { CollectionService } from './collection.service';
import { AuthUser, CurrentUser } from '../auth/decorators';
import { collectStatus } from '../common/demo-paid-off';

class CollectVinDto {
  @IsString()
  @Length(6, 17)
  @Matches(/^[A-Za-z0-9]+$/, { message: 'vin must be alphanumeric' })
  vin!: string;
}

@Controller('collect')
export class CollectionController {
  constructor(private readonly collection: CollectionService) {}

  /**
   * GET /api/collect/status - which collection sources this instance can run (any signed-in role), so the web app can
   * disable paid and scrape buttons before anyone clicks. Only whether a key is set, never its value.
   */
  @Get('status')
  status() {
    return collectStatus();
  }

  /**
   * POST /api/collect/vin?force=true
   * Body: { "vin": "..." }
   * Dedup: skips API Auctions if a record already exists (unless force=true).
   */
  /** POST /api/collect/submit — queue gathering, return immediately. */
  @HttpCode(202)
  @Post('submit')
  submit(
    @Body() body: CollectVinDto,
    @CurrentUser() user: AuthUser,
    @Query('force') force?: string,
  ) {
    return this.collection.submitVin(body.vin, force === 'true', user?.id, user?.email);
  }

  /** POST /api/collect/vin — synchronous collect (waits for every source). */
  @Post('vin')
  collectVin(
    @Body() body: CollectVinDto,
    @CurrentUser() user: AuthUser,
    @Query('force') force?: string,
  ) {
    return this.collection.collectVin(body.vin, force === 'true', user?.id, user?.email);
  }
}

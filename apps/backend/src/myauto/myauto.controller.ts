import { Body, Controller, Get, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';
import { MyautoService } from './myauto.service';
import { AuthUser, CurrentUser, Roles } from '../auth/decorators';

class SyncDto {
  @IsOptional() @IsInt() @Min(1) @Max(4000) maxPages?: number;
  @IsOptional() @IsBoolean() incremental?: boolean;
}

@Controller('myauto')
export class MyautoController {
  constructor(private readonly myauto: MyautoService) {}

  /** GET /api/myauto/stats — how much we have vs. what's on the site. */
  @Get('stats')
  stats() {
    return this.myauto.stats();
  }

  /** GET /api/myauto/listings?search=&page= */
  @Get('listings')
  list(
    @Query('search') search?: string,
    @Query('page') page = '1',
    @Query('pageSize') pageSize = '25',
  ) {
    return this.myauto.list(search, Number(page) || 1, Number(pageSize) || 25);
  }

  /**
   * POST /api/myauto/sync — pull listings from the myauto.ge public API.
   * Body: { maxPages?, incremental? }. Admin/superadmin only (it's a bulk job).
   */
  @Post('sync')
  @Roles('superadmin', 'admin')
  sync(@Body() body: SyncDto) {
    return this.myauto.sync({ maxPages: body.maxPages, incremental: body.incremental });
  }

  /**
   * POST /api/myauto/ingest — load the newest scraper output into the DB.
   * Use this after running apps/scrapers/myauto_scraper.py (the direct API is
   * Cloudflare-challenged from the server).
   */
  @Post('ingest')
  @Roles('superadmin', 'admin')
  ingest() {
    return this.myauto.ingestLatest();
  }

  /** POST /api/myauto/collect — enqueue a worker job for listings we don't have yet. */
  @Post('collect')
  @Roles('superadmin', 'admin')
  collect(@Body() body: { maxPages?: number }, @CurrentUser() user: AuthUser) {
    return this.myauto.collectNew(Math.min(Number(body?.maxPages) || 40, 4000), user?.email);
  }

  /** GET /api/myauto/listings/:carId — one listing with ALL fields + photos. */
  @Get('listings/:carId')
  async one(@Param('carId') carId: string) {
    const row = await this.myauto.getOne(carId);
    if (!row) throw new NotFoundException(`No myauto listing ${carId}`);
    return row;
  }

  /** GET /api/myauto/analytics — aggregates for the dashboard charts. */
  @Get('analytics')
  analytics() {
    return this.myauto.analytics();
  }
}

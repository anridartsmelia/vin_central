import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { DiscoveryService } from './discovery.service';
import { Roles } from '../auth/decorators';

/** Admin and above for every route (docs/contracts/access-matrix.md discovery.*). */
@Controller('discovery')
@Roles('superadmin', 'admin')
export class DiscoveryController {
  constructor(private readonly discovery: DiscoveryService) {}

  /** GET /api/discovery/candidates?status=new */
  @Get('candidates')
  list(@Query('status') status = '', @Query('limit') limit = '100') {
    return this.discovery.list(status, Math.min(Number(limit) || 100, 500));
  }

  @Get('stats')
  stats() {
    return this.discovery.stats();
  }

  /** POST /api/discovery/scan — run the match now (also runs hourly). */
  @Post('scan')
  @Roles('superadmin', 'admin')
  scan() {
    return this.discovery.scan();
  }

  @Patch('candidates/:id')
  setStatus(@Param('id', ParseIntPipe) id: number, @Body() body: { status: string }) {
    return this.discovery.setStatus(id, body.status);
  }
}

import { Controller, Get, Query } from '@nestjs/common';
import { AdminService } from './admin.service';
import { Roles } from '../auth/decorators';

/** Admin dashboard. Visible to admin + superadmin; deletions stay superadmin-only
 * (enforced globally by RolesGuard on any DELETE). */
@Controller('admin')
@Roles('superadmin', 'admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  /** GET /api/admin/overview — usage, coverage, source health and cost. */
  @Get('overview')
  overview() {
    return this.admin.overview();
  }

  /** GET /api/admin/lookups — every user's VIN search history. */
  @Get('lookups')
  lookups(@Query('search') search = '', @Query('limit') limit = '100') {
    return this.admin.allLookups(search, Math.min(Number(limit) || 100, 500));
  }
}

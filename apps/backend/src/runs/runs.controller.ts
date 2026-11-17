import { Controller, Get, Query } from '@nestjs/common';
import { RunsService } from './runs.service';
import { Roles } from '../auth/decorators';

/** Admin and above (docs/contracts/access-matrix.md runs.list): the run history names VINs and operators. */
@Controller('runs')
@Roles('superadmin', 'admin')
export class RunsController {
  constructor(private readonly runs: RunsService) {}

  @Get()
  list(@Query('limit') limit = '50', @Query('vin') vin?: string) {
    return this.runs.list(Number(limit) || 50, vin);
  }
}

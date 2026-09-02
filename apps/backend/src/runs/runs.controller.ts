import { Controller, Get, Query } from '@nestjs/common';
import { RunsService } from './runs.service';

@Controller('runs')
export class RunsController {
  constructor(private readonly runs: RunsService) {}

  @Get()
  list(@Query('limit') limit = '50', @Query('vin') vin?: string) {
    return this.runs.list(Number(limit) || 50, vin);
  }
}

import { Controller, Get, NotFoundException, Param, Query } from '@nestjs/common';
import { VehiclesService } from './vehicles.service';

@Controller('vehicles')
export class VehiclesController {
  constructor(private readonly vehicles: VehiclesService) {}

  @Get()
  list(
    @Query('search') search?: string,
    @Query('page') page = '1',
    @Query('pageSize') pageSize = '25',
    @Query('source') source?: string,
  ) {
    return this.vehicles.list(search, Number(page) || 1, Number(pageSize) || 25, source);
  }

  @Get(':vin')
  async getByVin(@Param('vin') vin: string) {
    const record = await this.vehicles.getByVin(vin);
    if (!record) throw new NotFoundException(`No vehicle for VIN ${vin}`);
    return record;
  }
}

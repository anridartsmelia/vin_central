import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
} from '@nestjs/common';
import { VehiclesService } from './vehicles.service';

/** Reject nonsense before it reaches a query, and before it is echoed back. */
const VIN_PARAM = /^[A-Za-z0-9]{6,17}$/;
function assertVin(vin: string): string {
  const v = (vin ?? '').trim();
  if (!VIN_PARAM.test(v)) {
    throw new BadRequestException('vin must be 6-17 alphanumeric characters.');
  }
  return v.toUpperCase();
}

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
  async getByVin(@Param('vin') vinRaw: string) {
    const vin = assertVin(vinRaw);
    const record = await this.vehicles.getByVin(vin);
    if (!record) throw new NotFoundException(`No vehicle for VIN ${vin}`);
    return record;
  }
}

import { Controller, Get, Query } from '@nestjs/common';
import { ApiAuctionsService } from './apiauctions.service';
import { GetCarByVinDto } from './dto/get-car-by-vin.dto';

@Controller('integrations/apiauctions')
export class ApiAuctionsController {
  constructor(private readonly apiAuctions: ApiAuctionsService) {}

  /**
   * GET /api/integrations/apiauctions/car-vin?vin=1HGCM82633A123456&only_with_color=0
   * Returns the vehicle + trading history for a VIN from API Auctions.
   */
  @Get('car-vin')
  getCarByVin(@Query() query: GetCarByVinDto): Promise<unknown> {
    return this.apiAuctions.getCarByVin(query);
  }
}

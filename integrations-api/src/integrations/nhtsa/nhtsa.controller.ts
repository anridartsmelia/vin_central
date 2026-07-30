import { Controller, Get, Query } from '@nestjs/common';
import { NhtsaService } from './nhtsa.service';
import { DecodeVinDto } from './dto/decode-vin.dto';

@Controller('integrations/nhtsa')
export class NhtsaController {
  constructor(private readonly nhtsa: NhtsaService) {}

  /**
   * GET /api/integrations/nhtsa/decode-vin?vin=1N4AL3AP8EN388880&modelyear=2014
   * Decodes a VIN using NHTSA's free vPIC service.
   */
  @Get('decode-vin')
  decodeVin(@Query() query: DecodeVinDto) {
    return this.nhtsa.decodeVin(query);
  }
}

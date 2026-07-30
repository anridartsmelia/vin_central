import { BadRequestException, Body, Controller, Param, Post } from '@nestjs/common';
import { ScrapersService } from './scrapers.service';

@Controller('scrape')
export class ScrapersController {
  constructor(private readonly scrapers: ScrapersService) {}

  /**
   * POST /api/scrape/copart | /api/scrape/iaai | /api/scrape/autoastat
   * Body (autoastat only): { "vin": "..." }
   */
  @Post(':source')
  async trigger(@Param('source') source: string, @Body() body: { vin?: string }) {
    try {
      return await this.scrapers.trigger(source, body?.vin);
    } catch (err: any) {
      throw new BadRequestException(err?.message ?? String(err));
    }
  }
}

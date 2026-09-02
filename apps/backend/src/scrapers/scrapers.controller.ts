import { BadRequestException, Body, Controller, Param, Post } from '@nestjs/common';
import { ScrapersService } from './scrapers.service';
import { AuthUser, CurrentUser } from '../auth/decorators';

@Controller('scrape')
export class ScrapersController {
  constructor(private readonly scrapers: ScrapersService) {}

  /**
   * POST /api/scrape/copart | /api/scrape/iaai — enqueued on the worker queue.
   * POST /api/scrape/autoastat — legacy local spawn. Body: { "vin": "..." }
   */
  @Post(':source')
  async trigger(
    @Param('source') source: string,
    @Body() body: { vin?: string },
    @CurrentUser() user?: AuthUser,
  ) {
    try {
      return await this.scrapers.trigger(source, body?.vin, user?.email);
    } catch (err: any) {
      throw new BadRequestException(err?.message ?? String(err));
    }
  }
}

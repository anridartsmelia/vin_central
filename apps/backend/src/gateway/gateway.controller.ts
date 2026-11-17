import { All, Controller, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { GatewayService } from './gateway.service';

/**
 * GET/POST /api/m/** : the whole gateway is one catch-all route. Authentication (cookie or Bearer), the CSRF header, the role guard and
 * the 120 per minute per user limiter are the GLOBAL guards of AppModule and have already run when this is reached; what is left here
 * (the route policy, the upstream, the answer) is GatewayService. The handler writes the response itself (@Res), so the answer
 * streams.
 *
 * Not @Public(): a request with no session never gets here (401 auth_required). The single `*` does not match /api/m itself nor
 * /api/models, /api/mine (the segment must be exactly "m").
 */
@Controller('m')
export class GatewayController {
  constructor(private readonly gateway: GatewayService) {}

  @All('*')
  async proxy(@Req() req: Request, @Res() res: Response): Promise<void> {
    await this.gateway.handle(req, res);
  }
}

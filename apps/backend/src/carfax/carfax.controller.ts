import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { Response } from 'express';
import { IsString, Length, Matches } from 'class-validator';
import { CarfaxService } from './carfax.service';
import { AuthUser, CurrentUser } from '../auth/decorators';

class CollectCarfaxDto {
  @IsString()
  @Length(6, 17)
  @Matches(/^[A-Za-z0-9]+$/, { message: 'vin must be alphanumeric' })
  vin!: string;
}

@Controller('carfax')
export class CarfaxController {
  constructor(private readonly carfax: CarfaxService) {}

  /** POST /api/carfax/collect?force=  body { vin } */
  @Post('collect')
  collect(
    @Body() body: CollectCarfaxDto,
    @Query('force') force?: string,
    @CurrentUser() user?: AuthUser,
  ) {
    return this.carfax.collect(body.vin, force === 'true', user?.email);
  }

  /** GET /api/carfax/:vin/pdf → streams the stored PDF (inline for preview). */
  @Get(':vin/pdf')
  @Header('Content-Type', 'application/pdf')
  async pdf(
    @Param('vin') vin: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    // Streamed through the backend rather than linked directly: Drive has no
    // presigned-URL equivalent, and reports stay private either way.
    const stream = await this.carfax.pdfStream(vin);
    res.setHeader('Content-Disposition', `inline; filename="CarFax_${vin}.pdf"`);
    return new StreamableFile(stream);
  }
}

import { Body, Controller, Post, Query } from '@nestjs/common';
import { IsString, Length, Matches } from 'class-validator';
import { CollectionService } from './collection.service';

class CollectVinDto {
  @IsString()
  @Length(6, 17)
  @Matches(/^[A-Za-z0-9]+$/, { message: 'vin must be alphanumeric' })
  vin!: string;
}

@Controller('collect')
export class CollectionController {
  constructor(private readonly collection: CollectionService) {}

  /**
   * POST /api/collect/vin?force=true
   * Body: { "vin": "..." }
   * Dedup: skips API Auctions if a record already exists (unless force=true).
   */
  @Post('vin')
  collectVin(
    @Body() body: CollectVinDto,
    @Query('force') force?: string,
  ) {
    return this.collection.collectVin(body.vin, force === 'true');
  }
}

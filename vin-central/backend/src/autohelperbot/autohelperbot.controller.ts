import { Body, Controller, Post, Query } from '@nestjs/common';
import { IsString, Length, Matches } from 'class-validator';
import { AutohelperbotService } from './autohelperbot.service';

class CollectDto {
  @IsString()
  @Length(6, 17)
  @Matches(/^[A-Za-z0-9]+$/, { message: 'vin must be alphanumeric' })
  vin!: string;
}

@Controller('autohelperbot')
export class AutohelperbotController {
  constructor(private readonly svc: AutohelperbotService) {}

  /** POST /api/autohelperbot/collect?force=  body { vin } */
  @Post('collect')
  collect(@Body() body: CollectDto, @Query('force') force?: string) {
    return this.svc.collect(body.vin, force === 'true');
  }
}

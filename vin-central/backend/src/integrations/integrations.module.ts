import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { ApiAuctionsService } from './apiauctions.service';
import { NhtsaService } from './nhtsa.service';

@Module({
  imports: [HttpModule.register({ timeout: 20000, maxRedirects: 5 })],
  providers: [ApiAuctionsService, NhtsaService],
  exports: [ApiAuctionsService, NhtsaService],
})
export class IntegrationsModule {}

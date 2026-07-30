import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { ApiAuctionsService } from './apiauctions.service';
import { ApiAuctionsController } from './apiauctions.controller';

@Module({
  imports: [
    HttpModule.register({
      timeout: 15000,
      maxRedirects: 5,
    }),
  ],
  controllers: [ApiAuctionsController],
  providers: [ApiAuctionsService],
  exports: [ApiAuctionsService],
})
export class ApiAuctionsModule {}

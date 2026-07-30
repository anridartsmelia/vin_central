import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ApiAuctionsModule } from './integrations/apiauctions/apiauctions.module';
import { NhtsaModule } from './integrations/nhtsa/nhtsa.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ApiAuctionsModule,
    NhtsaModule,
  ],
})
export class AppModule {}

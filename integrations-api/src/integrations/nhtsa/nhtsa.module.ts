import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { NhtsaService } from './nhtsa.service';
import { NhtsaController } from './nhtsa.controller';

@Module({
  imports: [
    HttpModule.register({
      timeout: 15000,
      maxRedirects: 5,
    }),
  ],
  controllers: [NhtsaController],
  providers: [NhtsaService],
  exports: [NhtsaService],
})
export class NhtsaModule {}

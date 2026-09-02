import { forwardRef, Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MyautoListing } from '../entities/myauto-listing.entity';
import { RunsModule } from '../runs/runs.module';
import { WorkersModule } from '../workers/workers.module';
import { MyautoService } from './myauto.service';
import { MyautoController } from './myauto.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([MyautoListing]),
    HttpModule.register({ timeout: 20000, maxRedirects: 5 }),
    RunsModule,
    // Circular by design: workers ingest myauto payloads, and myauto's
    // "collect new" enqueues onto the worker queue.
    forwardRef(() => WorkersModule),
  ],
  providers: [MyautoService],
  controllers: [MyautoController],
  exports: [MyautoService],
})
export class MyautoModule {}

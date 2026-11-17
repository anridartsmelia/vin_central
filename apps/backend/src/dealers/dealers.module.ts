import { Module } from '@nestjs/common';
import { DealersController } from './dealers.controller';
import { DealersService } from './dealers.service';

/**
 * Dealer intelligence read API. No TypeORM entities on purpose: the tables are
 * owned by the Python pipeline and must never be touched by synchronize.
 * The DataSource comes from the root TypeOrmModule.
 */
@Module({
  providers: [DealersService],
  controllers: [DealersController],
})
export class DealersModule {}

import { Global, Module } from '@nestjs/common';
import { LeaderService } from './leader.service';

/** Cross-cutting helpers available everywhere without re-importing. */
@Global()
@Module({
  providers: [LeaderService],
  exports: [LeaderService],
})
export class CommonModule {}

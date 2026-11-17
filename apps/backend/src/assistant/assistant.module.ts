import { Module } from '@nestjs/common';
import { AssistantController } from './assistant.controller';
import { ASSISTANT_STORE, AssistantService } from './assistant.service';
import { AssistantStore } from './assistant.store';

/**
 * The chat assistant: README.md in this folder. Self-registering: ONE import in app.module.ts and AssistantModule in
 * `imports`. Needs TypeOrmModule.forRoot (DataSource), ConfigModule and the global guards, all already in AppModule.
 * Tables: platform-db/sql/ops/0300_assistant.sql. Knowledge packs: knowledge/*.md (copied to dist by nest-cli.json).
 */
@Module({
  controllers: [AssistantController],
  providers: [AssistantStore, { provide: ASSISTANT_STORE, useExisting: AssistantStore }, AssistantService],
  exports: [AssistantService],
})
export class AssistantModule {}

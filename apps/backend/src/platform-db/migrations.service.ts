import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as path from 'path';
import { ApplyReport, applyMigrations, SqlClient } from './migrator';

/**
 * The Nest face of the platform migration runner (migrator.ts has the logic and is shared with the CLI).
 *
 * It is created by an ASYNC provider factory (platform-db.module.ts), so every provider that injects it, or the token
 * PLATFORM_DB_READY, is instantiated only after the migrations finished. On the instance with DB_MIGRATE=true it applies the
 * pending SQL files under the advisory lock; on every other replica it does nothing here (ContractService then checks that the
 * database is at the contract version the code needs). A failed migration throws, so the process does not boot.
 *
 * Settings (names only):
 *   DB_MIGRATE                    true on the ONE instance that migrates (same switch as the legacy TypeORM migrations)
 *   MIGRATE_DATABASE_URL          optional separate DSN for the runner (role vin_core); default: DATABASE_URL
 *   MIGRATE_LOCK_TIMEOUT_MS       how long to wait for the advisory lock (default 120000)
 * ALLOW_DESTRUCTIVE_MIGRATIONS true only: skips the additive lint
 */
export class MigrationsService {
  private readonly logger = new Logger('PlatformDb');
  report: ApplyReport | null = null;

  constructor(private readonly config: ConfigService) {}

  get enabled(): boolean {
    return this.config.get<string>('DB_MIGRATE', 'false') === 'true';
  }

  async init(): Promise<void> {
    if (!this.enabled) {
      this.logger.log('SQL migrations not run in this instance (DB_MIGRATE is not true)');
      return;
    }
    const url = this.config.get<string>('MIGRATE_DATABASE_URL') || this.config.get<string>('DATABASE_URL');
    if (!url) throw new Error('DB_MIGRATE=true but neither MIGRATE_DATABASE_URL nor DATABASE_URL is set');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { Client } = require('pg');
    const client = new Client({ connectionString: url, application_name: 'platform-db-migrations' });
    await client.connect();
    try {
      this.report = await applyMigrations(client as SqlClient, {
        dir: path.join(__dirname, 'sql'),
        log: (m) => this.logger.log(m),
        lockTimeoutMs: Number(this.config.get<string>('MIGRATE_LOCK_TIMEOUT_MS', '120000')),
        allowDestructive: this.config.get<string>('ALLOW_DESTRUCTIVE_MIGRATIONS', 'false') === 'true',
      });
    } finally {
      await client.end();
    }
  }
}

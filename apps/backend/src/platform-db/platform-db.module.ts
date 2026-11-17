import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { ContractService } from './contract.service';
import { MigrationsService } from './migrations.service';

/** Inject this token to wait for the database migrations of this instance (resolved when they finished). */
export const PLATFORM_DB_READY = 'PLATFORM_DB_READY';

/**
 * Self-registering module. The integrator of the shared files (app.module.ts) adds ONE import:
 *
 *     import { PlatformDbModule } from './platform-db/platform-db.module';   // ... and PlatformDbModule in imports: [ ... ]
 *
 * It needs TypeOrmModule.forRoot... (the DataSource) and ConfigModule, both already present. No dependency is added: it uses the
 * 'pg' package the backend already has.
 *
 * Order at boot: the DataSource is injected into the factory on purpose, so the legacy TypeORM migrations (migrationsRun, when
 * DB_MIGRATE=true) have finished before the platform runner looks for public.migrations; then the platform migrations run; only
 * then are the providers that inject MigrationsService or PLATFORM_DB_READY created, and ContractService checks the contract.
 */
@Global()
@Module({
  providers: [
    {
      provide: MigrationsService,
      inject: [ConfigService, DataSource],
      useFactory: async (config: ConfigService, _dataSource: DataSource): Promise<MigrationsService> => {
        void _dataSource;
        const svc = new MigrationsService(config);
        await svc.init(); // throws on a failed migration: the process does not boot
        return svc;
      },
    },
    { provide: PLATFORM_DB_READY, inject: [MigrationsService], useFactory: (): boolean => true },
    ContractService,
  ],
  exports: [MigrationsService, ContractService, PLATFORM_DB_READY],
})
export class PlatformDbModule {}

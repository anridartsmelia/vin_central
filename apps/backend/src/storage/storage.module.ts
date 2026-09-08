import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { S3StorageDriver } from './s3.driver';
import { LocalStorageDriver } from './local.driver';
import { StorageService } from './storage.service';
import { STORAGE_DRIVER } from './storage.types';

/**
 * Blob storage for generated artifacts (currently CarFax PDFs).
 * Pick the backend with STORAGE_DRIVER=local|s3 — see .env.example.
 *
 * `local` writes to the pod filesystem, which needs a ReadWriteMany PVC in
 * Kubernetes: without one the files vanish on restart, and losing a CarFax PDF
 * means paying to fetch it again.
 */
@Global()
@Module({
  providers: [
    LocalStorageDriver,
    {
      provide: STORAGE_DRIVER,
      inject: [ConfigService, LocalStorageDriver],
      useFactory: (config: ConfigService, local: LocalStorageDriver) => {
        const driver = config.get<string>('STORAGE_DRIVER', 'local').trim().toLowerCase();
        if (driver === 's3') return new S3StorageDriver(config);
        if (driver !== 'local') {
          Logger.warn(
            `Unknown STORAGE_DRIVER='${driver}' — falling back to local disk.`,
            'StorageModule',
          );
        }
        return local;
      },
    },
    StorageService,
  ],
  exports: [StorageService],
})
export class StorageModule {}

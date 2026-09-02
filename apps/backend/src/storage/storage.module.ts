import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleDriveStorageDriver } from './gdrive.driver';
import { LocalStorageDriver } from './local.driver';
import { StorageService } from './storage.service';
import { STORAGE_DRIVER } from './storage.types';

/**
 * Blob storage for generated artifacts (currently CarFax PDFs).
 * Pick the backend with STORAGE_DRIVER=local|gdrive — see .env.example.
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
        if (driver === 'gdrive') return new GoogleDriveStorageDriver(config);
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

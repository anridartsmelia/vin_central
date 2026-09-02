import { Inject, Injectable, Logger } from '@nestjs/common';
import { Readable } from 'stream';
import { LocalStorageDriver } from './local.driver';
import { parseRef, StorageDriver, STORAGE_DRIVER } from './storage.types';

/**
 * Facade over the configured storage driver.
 *
 * Writes always go to the active driver. Reads dispatch on the ref's own
 * prefix, so files written before a driver switch keep resolving — a
 * `local:` ref is served from disk even when STORAGE_DRIVER=gdrive.
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);

  constructor(
    @Inject(STORAGE_DRIVER) private readonly active: StorageDriver,
    private readonly local: LocalStorageDriver,
  ) {
    this.logger.log(`Storage driver: ${this.active.name}`);
  }

  put(name: string, data: Buffer, contentType = 'application/octet-stream'): Promise<string> {
    return this.active.put(name, data, contentType);
  }

  getStream(ref: string): Promise<Readable> {
    return this.driverFor(ref).getStream(ref);
  }

  exists(ref: string): Promise<boolean> {
    return this.driverFor(ref).exists(ref);
  }

  /** Legacy rows hold bare paths; anything not from the active driver is local. */
  private driverFor(ref: string): StorageDriver {
    const { driver } = parseRef(ref);
    return driver === this.active.name ? this.active : this.local;
  }
}

import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createReadStream } from 'fs';
import * as fs from 'fs/promises';
import * as path from 'path';
import { Readable } from 'stream';
import { parseRef, StorageDriver } from './storage.types';

/**
 * Local-filesystem storage. Fine for single-node/dev; in Kubernetes it needs a
 * ReadWriteMany PVC, otherwise files written by one replica are invisible to
 * the others and vanish on restart — see STORAGE_DRIVER=gdrive.
 */
@Injectable()
export class LocalStorageDriver implements StorageDriver {
  readonly name = 'local';
  private readonly logger = new Logger(LocalStorageDriver.name);
  private readonly dir: string;

  constructor(config: ConfigService) {
    this.dir = config.get<string>(
      'CARFAX_STORAGE_DIR',
      path.join(process.cwd(), 'storage', 'carfax'),
    );
  }

  async put(name: string, data: Buffer): Promise<string> {
    await fs.mkdir(this.dir, { recursive: true });
    const filePath = path.join(this.dir, name);
    await fs.writeFile(filePath, data);
    this.logger.log(`Stored ${name} (${data.length} bytes) at ${filePath}`);
    return `local:${filePath}`;
  }

  async getStream(ref: string): Promise<Readable> {
    const { id } = parseRef(ref);
    if (!(await this.pathExists(id))) {
      throw new NotFoundException('The stored file is no longer on disk.');
    }
    return createReadStream(id);
  }

  async exists(ref: string): Promise<boolean> {
    return this.pathExists(parseRef(ref).id);
  }

  private async pathExists(p: string): Promise<boolean> {
    try {
      await fs.access(p);
      return true;
    } catch {
      return false;
    }
  }
}

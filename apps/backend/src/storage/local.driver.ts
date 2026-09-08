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
    const resolved = await this.resolve(parseRef(ref).id);
    if (!resolved) {
      throw new NotFoundException('The stored file is no longer on disk.');
    }
    return createReadStream(resolved);
  }

  async exists(ref: string): Promise<boolean> {
    return (await this.resolve(parseRef(ref).id)) !== null;
  }

  /**
   * Refs hold the absolute path they were written with, which stops being true
   * the moment the repository moves or the code runs in a container. The file
   * name is the durable part, so fall back to it inside the configured
   * directory rather than reporting a file we are still holding as lost.
   */
  private async resolve(id: string): Promise<string | null> {
    if (await this.pathExists(id)) return id;
    const byName = path.join(this.dir, path.basename(id));
    if (byName !== id && (await this.pathExists(byName))) {
      this.logger.warn(`Stale ref resolved by filename: ${id} -> ${byName}`);
      return byName;
    }
    return null;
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

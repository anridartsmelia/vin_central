import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Readable } from 'stream';
import { parseRef, StorageDriver } from './storage.types';

/**
 * S3-compatible object storage. Written for the MinIO instance in the cluster,
 * but the same driver works against AWS S3 unchanged.
 *
 * Refs are `s3:<bucket>/<key>` rather than `s3:<key>`: the bucket travels with
 * the row, so renaming S3_BUCKET later does not orphan everything written
 * before the change.
 */
@Injectable()
export class S3StorageDriver implements StorageDriver {
  readonly name = 's3';
  private readonly logger = new Logger(S3StorageDriver.name);
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly prefix: string;

  constructor(config: ConfigService) {
    const endpoint = config.get<string>('S3_ENDPOINT', '').trim();
    this.bucket = config.get<string>('S3_BUCKET', '').trim();
    const accessKeyId = config.get<string>('S3_ACCESS_KEY_ID', '').trim();
    const secretAccessKey = config.get<string>('S3_SECRET_ACCESS_KEY', '').trim();

    if (!endpoint || !this.bucket || !accessKeyId || !secretAccessKey) {
      throw new Error(
        'STORAGE_DRIVER=s3 requires S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID ' +
          'and S3_SECRET_ACCESS_KEY.',
      );
    }

    // Leading slashes would produce keys like "//carfax/x.pdf", which S3 treats
    // as a distinct (and confusing) key rather than an error.
    this.prefix = config.get<string>('S3_PREFIX', '').trim().replace(/^\/+/, '');

    this.client = new S3Client({
      endpoint,
      region: config.get<string>('S3_REGION', 'us-east-1'),
      credentials: { accessKeyId, secretAccessKey },
      // MinIO serves buckets as a path segment, not a DNS subdomain. Virtual
      // host style would resolve <bucket>.minio... and fail.
      forcePathStyle: config.get<string>('S3_FORCE_PATH_STYLE', 'true') !== 'false',
    });
    this.logger.log(`S3 storage ready (${endpoint}, bucket ${this.bucket})`);
  }

  private key(name: string): string {
    return `${this.prefix}${name}`.replace(/^\/+/, '');
  }

  /** Split "<bucket>/<key>" back apart; the bucket is part of the ref. */
  private locate(ref: string): { Bucket: string; Key: string } {
    const { id } = parseRef(ref);
    const slash = id.indexOf('/');
    // Every ref this driver writes is bucket-qualified. A slashless one can
    // only be hand-written or truncated; fall back to the configured bucket
    // rather than sending an empty Bucket to the API.
    return slash === -1
      ? { Bucket: this.bucket, Key: id }
      : { Bucket: id.slice(0, slash), Key: id.slice(slash + 1) };
  }

  async put(name: string, data: Buffer, contentType: string): Promise<string> {
    const Key = this.key(name);
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key,
          Body: data,
          ContentType: contentType,
          ContentLength: data.length,
        }),
      );
    } catch (e) {
      throw new ServiceUnavailableException(
        `S3 upload failed: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    this.logger.log(`Uploaded ${Key} (${data.length} bytes) to ${this.bucket}`);
    return `s3:${this.bucket}/${Key}`;
  }

  async getStream(ref: string): Promise<Readable> {
    const at = this.locate(ref);
    let res;
    try {
      res = await this.client.send(new GetObjectCommand(at));
    } catch (e) {
      if (isMissing(e)) {
        throw new NotFoundException('The stored file no longer exists in object storage.');
      }
      throw new ServiceUnavailableException(
        `S3 download failed: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    if (!res.Body) {
      throw new ServiceUnavailableException('S3 returned an empty body.');
    }
    // In the Node runtime the SDK's Body is already a Readable.
    return res.Body as Readable;
  }

  async exists(ref: string): Promise<boolean> {
    try {
      await this.client.send(new HeadObjectCommand(this.locate(ref)));
      return true;
    } catch {
      // Deliberately broad: a cache check must answer false, never throw. A
      // transient error costs one re-fetch; an exception would break collect().
      return false;
    }
  }
}

/** S3 signals a missing object as NoSuchKey/NotFound, or a bare 404. */
function isMissing(e: unknown): boolean {
  const err = e as { name?: string; $metadata?: { httpStatusCode?: number } };
  return (
    err?.name === 'NoSuchKey' ||
    err?.name === 'NotFound' ||
    err?.$metadata?.httpStatusCode === 404
  );
}

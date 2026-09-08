import { Readable } from 'stream';

/**
 * A stored object is addressed by a *ref* — an opaque string persisted in the
 * DB (e.g. carfax_reports.file_path). Refs are driver-prefixed:
 *
 *   s3:<bucket>/<key>       an object in S3-compatible storage (MinIO)
 *   local:/app/storage/…    an absolute path on the local filesystem
 *   /app/storage/…          legacy: bare path, read as local
 *
 * Prefixing means a deployment can switch drivers without breaking rows that
 * were written by the previous one — each ref still resolves to its own store.
 */
export interface StorageDriver {
  readonly name: string;
  /** Store bytes under a logical name; returns the ref to persist. */
  put(name: string, data: Buffer, contentType: string): Promise<string>;
  /** Open a stored object for reading. */
  getStream(ref: string): Promise<Readable>;
  /** Whether the object still exists (used for cache checks). */
  exists(ref: string): Promise<boolean>;
}

export const STORAGE_DRIVER = Symbol('STORAGE_DRIVER');

/** Driver prefixes recognised in a ref. Anything else is a bare local path. */
export const KNOWN_DRIVERS = ['local', 's3'] as const;

/**
 * Split "driver:rest" into its parts. Only KNOWN_DRIVERS count as a prefix, so
 * a bare filesystem path is never mistaken for one (e.g. "C:\tmp\a.pdf" is a
 * path, not the "c" driver).
 */
export function parseRef(ref: string): { driver: string; id: string } {
  // [a-z][a-z0-9]* , not [a-z]+ : a driver name may contain a digit ("s3"),
  // and excluding them silently routed every s3: ref to the local driver.
  const m = /^([a-z][a-z0-9]*):(.+)$/i.exec(ref);
  if (!m) return { driver: 'local', id: ref };
  const driver = m[1].toLowerCase();
  return (KNOWN_DRIVERS as readonly string[]).includes(driver)
    ? { driver, id: m[2] }
    : { driver: 'local', id: ref };
}

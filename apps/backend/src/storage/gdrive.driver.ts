import { Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JWT } from 'google-auth-library';
import { Readable } from 'stream';
import { parseRef, StorageDriver } from './storage.types';

const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const DRIVE_FILES = 'https://www.googleapis.com/drive/v3/files';
// Least privilege: drive.file grants access only to files this app creates.
const SCOPES = ['https://www.googleapis.com/auth/drive.file'];

/**
 * Google Drive storage via a service account.
 *
 * Setup notes that matter:
 *  - The target folder must live in a **Shared Drive** with the service
 *    account added as a member. A service account's own "My Drive" has no
 *    usable quota, and files it owns there get orphaned.
 *  - Drive has no presigned-URL equivalent, so downloads are streamed back
 *    through the backend (GET /api/carfax/:vin/pdf) rather than linked
 *    directly. Files stay private — no link sharing required.
 */
@Injectable()
export class GoogleDriveStorageDriver implements StorageDriver {
  readonly name = 'gdrive';
  private readonly logger = new Logger(GoogleDriveStorageDriver.name);
  private readonly folderId: string;
  private readonly jwt: JWT;

  constructor(config: ConfigService) {
    this.folderId = config.get<string>('GDRIVE_FOLDER_ID', '').trim();
    const clientEmail = config.get<string>('GDRIVE_CLIENT_EMAIL', '').trim();
    // Keys pasted into .env keep literal "\n" — restore real newlines.
    const privateKey = config
      .get<string>('GDRIVE_PRIVATE_KEY', '')
      .replace(/\\n/g, '\n')
      .trim();

    if (!clientEmail || !privateKey || !this.folderId) {
      throw new Error(
        'STORAGE_DRIVER=gdrive requires GDRIVE_CLIENT_EMAIL, GDRIVE_PRIVATE_KEY and GDRIVE_FOLDER_ID.',
      );
    }
    this.jwt = new JWT({ email: clientEmail, key: privateKey, scopes: SCOPES });
    this.logger.log(`Google Drive storage ready (folder ${this.folderId})`);
  }

  private async authHeader(): Promise<string> {
    try {
      const { token } = await this.jwt.getAccessToken();
      if (!token) throw new Error('no access token returned');
      return `Bearer ${token}`;
    } catch (e: any) {
      throw new ServiceUnavailableException(
        `Google Drive authentication failed: ${e?.message ?? e}`,
      );
    }
  }

  /** Multipart upload: JSON metadata part + raw bytes part. */
  async put(name: string, data: Buffer, contentType: string): Promise<string> {
    const auth = await this.authHeader();
    const boundary = `vinc${Date.now().toString(36)}`;
    const metadata = JSON.stringify({ name, parents: [this.folderId] });

    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
          `--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`,
      ),
      data,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);

    const res = await fetch(
      `${DRIVE_UPLOAD}?uploadType=multipart&supportsAllDrives=true&fields=id`,
      {
        method: 'POST',
        headers: {
          Authorization: auth,
          'Content-Type': `multipart/related; boundary=${boundary}`,
          'Content-Length': String(body.length),
        },
        body,
      },
    );
    if (!res.ok) {
      throw new ServiceUnavailableException(
        `Google Drive upload failed (${res.status}): ${(await res.text()).slice(0, 300)}`,
      );
    }
    const { id } = (await res.json()) as { id: string };
    this.logger.log(`Uploaded ${name} (${data.length} bytes) to Drive as ${id}`);
    return `gdrive:${id}`;
  }

  async getStream(ref: string): Promise<Readable> {
    const { id } = parseRef(ref);
    const res = await fetch(
      `${DRIVE_FILES}/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`,
      { headers: { Authorization: await this.authHeader() } },
    );
    if (res.status === 404) {
      throw new NotFoundException('The stored file no longer exists in Google Drive.');
    }
    if (!res.ok || !res.body) {
      throw new ServiceUnavailableException(`Google Drive download failed (${res.status}).`);
    }
    return Readable.fromWeb(res.body as any);
  }

  async exists(ref: string): Promise<boolean> {
    const { id } = parseRef(ref);
    try {
      const res = await fetch(
        `${DRIVE_FILES}/${encodeURIComponent(id)}?fields=id,trashed&supportsAllDrives=true`,
        { headers: { Authorization: await this.authHeader() } },
      );
      if (!res.ok) return false;
      const { trashed } = (await res.json()) as { trashed?: boolean };
      return !trashed;
    } catch {
      return false;
    }
  }
}

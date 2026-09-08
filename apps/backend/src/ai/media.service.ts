import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Anthropic from '@anthropic-ai/sdk';

export interface FetchedPhotos {
  blocks: Anthropic.ImageBlockParam[];
  used: string[];
  notes: string[];
}

const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

/**
 * Photo fetching for the vision call.
 *
 * Images are passed to the API as base64 rather than by URL so a slow or
 * unreachable CDN fails here — visibly, as a data-coverage note — rather than
 * inside the model call where it would look like a model failure.
 */
@Injectable()
export class AiMediaService {
  private readonly logger = new Logger(AiMediaService.name);
  private readonly maxImages: number;
  private readonly maxBytes: number;

  constructor(config: ConfigService) {
    this.maxImages = Number(config.get('AI_MAX_IMAGES', 8));
    // Guard the request-size limit; auction photos are rarely above this.
    this.maxBytes = Number(config.get('AI_MAX_IMAGE_BYTES', 4_500_000));
  }

  async fetchPhotos(urls: string[], limit?: number): Promise<FetchedPhotos> {
    const cap = limit ?? this.maxImages;
    const blocks: Anthropic.ImageBlockParam[] = [];
    const used: string[] = [];
    const notes: string[] = [];
    if (!urls.length) return { blocks, used, notes: ['no photos available'] };

    for (const url of urls) {
      if (blocks.length >= cap) break;
      try {
        const ctl = AbortSignal.timeout(20_000);
        const res = await fetch(url, { signal: ctl });
        if (!res.ok) {
          notes.push(`${short(url)}: HTTP ${res.status}`);
          continue;
        }
        const mediaType = (res.headers.get('content-type') ?? '')
          .split(';')[0]
          .trim()
          .toLowerCase();
        if (!ALLOWED.has(mediaType)) {
          notes.push(`${short(url)}: unsupported type ${mediaType || 'unknown'}`);
          continue;
        }
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.byteLength > this.maxBytes) {
          notes.push(`${short(url)}: ${Math.round(buf.byteLength / 1024)}KB — too large`);
          continue;
        }
        blocks.push({
          type: 'image',
          source: {
            type: 'base64',
            media_type: mediaType as 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif',
            data: buf.toString('base64'),
          },
        });
        used.push(url);
      } catch (e) {
        notes.push(`${short(url)}: ${e instanceof Error ? e.name : 'fetch failed'}`);
      }
    }

    if (urls.length > blocks.length) {
      notes.push(`used ${blocks.length} of ${urls.length} available photos`);
    }
    return { blocks, used, notes };
  }
}

const short = (u: string) => u.split('/').pop()?.slice(0, 40) ?? u;

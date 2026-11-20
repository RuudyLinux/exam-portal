import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { mkdir, writeFile, access } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { ERROR_CODES } from '@exam/shared';

import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { AppException } from '../../common/errors/app-exception';

/** Stored names are content hashes, so a name can never carry a path or an extension trick. */
export const IMAGE_NAME = /^[a-f0-9]{32}\.webp$/;

const MAX_EDGE_PX = 1600;
const MAX_INPUT_PIXELS = 40_000_000;
const ACCEPTED_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif']);

export interface ProcessedImage {
  /** Content-hash file name, the only thing stored in `image_path`. */
  name: string;
  data: Buffer;
}

/**
 * Every uploaded image is decoded and re-encoded rather than stored as sent.
 *
 * Re-encoding is the security control: whatever the upload claimed to be, what
 * lands on disk is a freshly produced WebP with no EXIF, no embedded scripts
 * and no polyglot payload. The declared MIME type and file extension are never
 * trusted, only what the decoder actually finds.
 */
@Injectable()
export class ImageService {
  constructor(@Inject(ENV) private readonly env: Env) {}

  private get dir(): string {
    return resolve(this.env.UPLOAD_DIR, 'questions');
  }

  /** Decodes and normalizes an image without writing it. Used by dry-run imports. */
  async process(input: Buffer): Promise<ProcessedImage> {
    try {
      const probe = sharp(input, { limitInputPixels: MAX_INPUT_PIXELS });
      const meta = await probe.metadata();
      if (!meta.format || !ACCEPTED_FORMATS.has(meta.format)) {
        throw new Error(`unsupported format ${meta.format ?? 'unknown'}`);
      }

      const data = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS })
        .rotate() // honour EXIF orientation once, then drop the metadata
        .resize({
          width: MAX_EDGE_PX,
          height: MAX_EDGE_PX,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({ quality: 82 })
        .toBuffer();

      const name = `${createHash('sha256').update(data).digest('hex').slice(0, 32)}.webp`;
      return { name, data };
    } catch {
      throw new AppException(
        ERROR_CODES.VALIDATION_FAILED,
        'That file is not a valid image. Use a JPEG, PNG, WebP or GIF under 40 megapixels.',
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  /** Writes a processed image. Identical content maps to the same file, so this is idempotent. */
  async store(image: ProcessedImage): Promise<string> {
    await mkdir(this.dir, { recursive: true });
    const target = join(this.dir, image.name);
    try {
      await access(target);
    } catch {
      await writeFile(target, image.data);
    }
    return image.name;
  }

  async processAndStore(input: Buffer): Promise<string> {
    return this.store(await this.process(input));
  }

  /** Absolute path for a stored image, or null if the name is not one we could have produced. */
  pathFor(name: string): string | null {
    return IMAGE_NAME.test(name) ? join(this.dir, name) : null;
  }
}

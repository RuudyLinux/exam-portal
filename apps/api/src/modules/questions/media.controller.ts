import { Controller, Get, Header, Param, StreamableFile } from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { access } from 'node:fs/promises';

import { AppException } from '../../common/errors/app-exception';
import { ImageService } from './image.service';

/**
 * Serves question images to any signed-in user, students included: an exam is
 * unreadable without its diagrams. Authentication comes from the global
 * SessionGuard. The name is validated against the content-hash pattern, so
 * there is no way to express a path here.
 */
@Controller('media')
export class MediaController {
  constructor(private readonly images: ImageService) {}

  @Get('questions/:name')
  @Header('Content-Type', 'image/webp')
  @Header('X-Content-Type-Options', 'nosniff')
  // The name is a content hash, so the bytes behind it can never change.
  @Header('Cache-Control', 'private, max-age=31536000, immutable')
  async question(@Param('name') name: string): Promise<StreamableFile> {
    const path = this.images.pathFor(name);
    if (!path) throw AppException.notFound('Image not found.');
    try {
      await access(path);
    } catch {
      throw AppException.notFound('Image not found.');
    }
    return new StreamableFile(createReadStream(path));
  }
}

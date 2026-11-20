import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  StreamableFile,
} from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { z } from 'zod';
import type { AuthenticatedUser } from '@exam/shared';

import { Audit, CurrentUser, RequirePermission, Roles } from '../../common/decorators';
import { AppException } from '../../common/errors/app-exception';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { BackupService } from './backup.service';
import { SystemService } from './system.service';

const restoreSchema = z.object({ confirm: z.string() });

function parseId(raw: string): bigint {
  if (!/^\d{1,18}$/.test(raw)) throw AppException.notFound('Backup not found.');
  return BigInt(raw);
}

@Controller('system')
export class SystemController {
  constructor(
    private readonly system: SystemService,
    private readonly backups: BackupService,
  ) {}

  /** View-only for staff, as the permission matrix says. */
  @Get('health')
  @RequirePermission('system.health')
  health() {
    return this.system.health();
  }

  @Get('network')
  @Roles('ADMIN')
  @RequirePermission('system.network')
  network() {
    return this.system.network();
  }

  @Get('backups')
  @Roles('ADMIN')
  @RequirePermission('system.backup')
  list() {
    return this.backups.list();
  }

  @Post('backups')
  @Roles('ADMIN')
  @RequirePermission('system.backup')
  @Audit('backup.create', 'backup')
  create(@CurrentUser() user: AuthenticatedUser) {
    return this.backups.create('MANUAL', { userId: BigInt(user.id) });
  }

  @Get('backups/:id/download')
  @Roles('ADMIN')
  @RequirePermission('system.backup')
  @Audit('backup.download', 'backup')
  @Header('Content-Type', 'application/octet-stream')
  @Header('Cache-Control', 'no-store')
  async download(@Param('id') id: string): Promise<StreamableFile> {
    const { row, path } = await this.backups.locate(parseId(id));
    return new StreamableFile(createReadStream(path), {
      type: 'application/octet-stream',
      disposition: `attachment; filename="${row.fileName}"`,
    });
  }

  @Post('backups/:id/restore')
  @Roles('ADMIN')
  @RequirePermission('system.backup')
  @Audit('backup.restore', 'backup')
  @HttpCode(HttpStatus.OK)
  restore(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(restoreSchema)) body: z.infer<typeof restoreSchema>,
  ) {
    return this.backups.restore(user, parseId(id), body.confirm);
  }
}

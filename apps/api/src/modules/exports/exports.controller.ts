import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  StreamableFile,
} from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { createExportSchema, type AuthenticatedUser, type CreateExportInput } from '@exam/shared';

import { Audit, CurrentUser, RequirePermission } from '../../common/decorators';
import { AppException } from '../../common/errors/app-exception';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { ExportsService, MIME } from './exports.service';

function parseId(raw: string): bigint {
  if (!/^\d{1,18}$/.test(raw)) throw AppException.notFound('Export not found.');
  return BigInt(raw);
}

/** Background report exports. Creating one needs both export and view rights. */
@Controller('exports')
@RequirePermission('report.export', 'result.view')
export class ExportsController {
  constructor(private readonly exports: ExportsService) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  @Audit('export.create', 'export')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(createExportSchema)) body: CreateExportInput,
  ) {
    return this.exports.create(user, body);
  }

  @Get()
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.exports.list(user);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.exports.get(user, parseId(id));
  }

  @Get(':id/download')
  @Audit('export.download', 'export')
  async download(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<StreamableFile> {
    const { row, path, format } = await this.exports.locate(user, parseId(id));
    return new StreamableFile(createReadStream(path), {
      type: MIME[format],
      disposition: `attachment; filename="${row.fileName}"`,
    });
  }
}

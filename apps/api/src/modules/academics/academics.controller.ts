import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  createBatchSchema,
  createClassSchema,
  updateBatchSchema,
  updateClassSchema,
  type CreateBatchInput,
  type CreateClassInput,
  type UpdateBatchInput,
  type UpdateClassInput,
} from '@exam/shared';

import { Audit, RequirePermission, Roles } from '../../common/decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AcademicsService } from './academics.service';

/**
 * Classes and batches are institution-wide structure, so they are Admin-only
 * (`classes.manage` is not grantable to staff — docs/03 §1). Staff and students
 * read them through the curriculum endpoints and their own profiles.
 */
@Controller()
export class AcademicsController {
  constructor(private readonly academics: AcademicsService) {}

  // ── Classes ───────────────────────────────────────────────────────────────

  @Get('classes')
  @RequirePermission('academics.view')
  listClasses() {
    return this.academics.listClasses();
  }

  @Post('classes')
  @Roles('ADMIN')
  @RequirePermission('classes.manage')
  @Audit('class.create', 'class')
  createClass(@Body(new ZodValidationPipe(createClassSchema)) body: CreateClassInput) {
    return this.academics.createClass(body);
  }

  @Patch('classes/:id')
  @Roles('ADMIN')
  @RequirePermission('classes.manage')
  @Audit('class.update', 'class')
  updateClass(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateClassSchema)) body: UpdateClassInput,
  ) {
    return this.academics.updateClass(Number(id), body);
  }

  @Delete('classes/:id')
  @Roles('ADMIN')
  @RequirePermission('classes.manage')
  @Audit('class.delete', 'class')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteClass(@Param('id') id: string) {
    return this.academics.deleteClass(Number(id));
  }

  // ── Batches ───────────────────────────────────────────────────────────────

  @Get('batches')
  @RequirePermission('academics.view')
  listBatches(@Query('classId') classId?: string) {
    return this.academics.listBatches(classId ? Number(classId) : undefined);
  }

  @Post('batches')
  @Roles('ADMIN')
  @RequirePermission('classes.manage')
  @Audit('batch.create', 'batch')
  createBatch(@Body(new ZodValidationPipe(createBatchSchema)) body: CreateBatchInput) {
    return this.academics.createBatch(body);
  }

  @Patch('batches/:id')
  @Roles('ADMIN')
  @RequirePermission('classes.manage')
  @Audit('batch.update', 'batch')
  updateBatch(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateBatchSchema)) body: UpdateBatchInput,
  ) {
    return this.academics.updateBatch(Number(id), body);
  }

  @Delete('batches/:id')
  @Roles('ADMIN')
  @RequirePermission('classes.manage')
  @Audit('batch.delete', 'batch')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteBatch(@Param('id') id: string) {
    return this.academics.deleteBatch(Number(id));
  }
}

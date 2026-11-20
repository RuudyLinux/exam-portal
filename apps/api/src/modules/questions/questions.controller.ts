import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ERROR_CODES,
  type ImportPreview,
  createQuestionSchema,
  listQuestionsSchema,
  updateQuestionSchema,
  type AuthenticatedUser,
  type CreateQuestionInput,
  type ListQuestionsInput,
  type UpdateQuestionInput,
} from '@exam/shared';

import { Audit, CurrentUser, RequirePermission, Scope } from '../../common/decorators';
import { AppException } from '../../common/errors/app-exception';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { QuestionsService } from './questions.service';
import { QuestionImportService } from './question-import.service';
import { ImageService } from './image.service';

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_ZIP_BYTES = 100 * 1024 * 1024;

/** Ids are BIGINT; a malformed one is a 404, not a server error. */
function parseId(raw: string): bigint {
  if (!/^\d{1,18}$/.test(raw)) throw AppException.notFound('Question not found.');
  return BigInt(raw);
}

/**
 * Question bank. Every route is permission-gated, and staff are additionally
 * scoped to their assigned subjects: lists filter inside the service, routes
 * with an id are covered by ScopeGuard, and create/update check the body's
 * subject themselves.
 */
@Controller('questions')
export class QuestionsController {
  constructor(
    private readonly questions: QuestionsService,
    private readonly imports: QuestionImportService,
    private readonly images: ImageService,
  ) {}

  @Get()
  @RequirePermission('question.view')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(listQuestionsSchema)) query: ListQuestionsInput,
  ) {
    return this.questions.list(user, query);
  }

  // Declared before ':id' so "stats" is not parsed as an id.
  @Get('stats')
  @RequirePermission('question.view')
  stats(@CurrentUser() user: AuthenticatedUser) {
    return this.questions.stats(user);
  }

  @Get('import/template')
  @RequirePermission('question.import')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="questions.csv"')
  importTemplate(): string {
    return QuestionImportService.template();
  }

  /** Dry run by default; ?commit=true writes, and only when the dry run is clean. */
  @Post('import')
  @RequirePermission('question.import')
  @Audit('question.import', 'import_job')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_ZIP_BYTES } }))
  importZip(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Query('commit') commit?: string,
  ): Promise<ImportPreview> {
    if (!file) {
      throw AppException.badRequest(ERROR_CODES.VALIDATION_FAILED, 'No file was uploaded.');
    }
    return this.imports.process(file.buffer, file.originalname, user, commit === 'true');
  }

  /** Re-encodes the upload and returns the stored name to put in `imagePath`. */
  @Post('images')
  @RequirePermission('question.create')
  @Audit('question.image_upload', 'question_image')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMAGE_BYTES } }))
  async uploadImage(
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<{ path: string }> {
    if (!file) {
      throw AppException.badRequest(ERROR_CODES.VALIDATION_FAILED, 'No file was uploaded.');
    }
    return { path: await this.images.processAndStore(file.buffer) };
  }

  @Get(':id')
  @RequirePermission('question.view')
  @Scope('question')
  findOne(@Param('id') id: string) {
    return this.questions.findOne(parseId(id));
  }

  @Post()
  @RequirePermission('question.create')
  @Audit('question.create', 'question')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(createQuestionSchema)) body: CreateQuestionInput,
  ) {
    return this.questions.create(user, body);
  }

  @Put(':id')
  @RequirePermission('question.edit')
  @Scope('question')
  @Audit('question.update', 'question')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateQuestionSchema)) body: UpdateQuestionInput,
  ) {
    return this.questions.update(user, parseId(id), body);
  }

  @Delete(':id')
  @RequirePermission('question.delete')
  @Scope('question')
  @Audit('question.delete', 'question')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id') id: string) {
    return this.questions.remove(parseId(id));
  }

  @Post(':id/duplicate')
  @RequirePermission('question.create')
  @Scope('question')
  @Audit('question.duplicate', 'question')
  duplicate(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.questions.duplicate(user, parseId(id));
  }

  @Post(':id/approve')
  @RequirePermission('question.approve')
  @Scope('question')
  @Audit('question.approve', 'question')
  @HttpCode(HttpStatus.OK)
  approve(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.questions.approve(user, parseId(id));
  }

  @Post(':id/retire')
  @RequirePermission('question.approve')
  @Scope('question')
  @Audit('question.retire', 'question')
  @HttpCode(HttpStatus.OK)
  retire(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.questions.retire(user, parseId(id));
  }
}

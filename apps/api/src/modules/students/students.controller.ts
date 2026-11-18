import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  createStudentSchema,
  listStudentsSchema,
  updateStudentSchema,
  ERROR_CODES,
  type AuthenticatedUser,
  type CreateStudentInput,
  type ImportPreview,
  type ListStudentsInput,
  type UpdateStudentInput,
} from '@exam/shared';

import { Audit, CurrentUser, RequirePermission, Scope } from '../../common/decorators';
import { AppException } from '../../common/errors/app-exception';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { StudentsService } from './students.service';
import { StudentImportService } from './student-import.service';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

@Controller('students')
export class StudentsController {
  constructor(
    private readonly students: StudentsService,
    private readonly imports: StudentImportService,
  ) {}

  @Get()
  @RequirePermission('student.view')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(listStudentsSchema)) query: ListStudentsInput,
  ) {
    // Scoping happens inside the service: ScopeGuard only covers routes with an
    // id parameter, so a list query must filter by assignment itself.
    return this.students.list(user, query);
  }

  @Get('import/template')
  @RequirePermission('student.import')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="student-import-template.csv"')
  template(): string {
    return StudentImportService.template();
  }

  @Get(':id')
  @RequirePermission('student.view')
  @Scope('student')
  findOne(@Param('id') id: string) {
    return this.students.findOne(BigInt(id));
  }

  @Post()
  @RequirePermission('student.manage')
  @Audit('student.create', 'student')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(createStudentSchema)) body: CreateStudentInput,
  ) {
    return this.students.create(body, BigInt(user.id));
  }

  @Patch(':id')
  @RequirePermission('student.manage')
  @Scope('student')
  @Audit('student.update', 'student')
  update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateStudentSchema)) body: UpdateStudentInput,
  ) {
    return this.students.update(BigInt(id), body);
  }

  @Delete(':id')
  @RequirePermission('student.manage')
  @Scope('student')
  @Audit('student.deactivate', 'student')
  @HttpCode(HttpStatus.NO_CONTENT)
  deactivate(@Param('id') id: string) {
    return this.students.deactivate(BigInt(id));
  }

  @Post(':id/reset-password')
  @RequirePermission('student.reset_password')
  @Scope('student')
  @Audit('student.reset_password', 'student')
  resetPassword(@Param('id') id: string) {
    return this.students.resetPassword(BigInt(id));
  }

  /**
   * Dry run by default. `?commit=true` writes, and only if the dry run found
   * no problems at all.
   */
  @Post('import')
  @RequirePermission('student.import')
  @Audit('student.import', 'import_job')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES } }))
  importCsv(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Query('commit') commit?: string,
  ): Promise<ImportPreview> {
    if (!file) {
      throw AppException.badRequest(ERROR_CODES.VALIDATION_FAILED, 'No file was uploaded.');
    }
    return this.imports.process(file.buffer, file.originalname, BigInt(user.id), commit === 'true');
  }
}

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
} from '@nestjs/common';
import {
  adjustScoreSchema,
  keyOverrideSchema,
  listResultsSchema,
  reevaluateSchema,
  type AdjustScoreInput,
  type AuthenticatedUser,
  type KeyOverrideInput,
  type ListResultsInput,
  type ReevaluateInput,
} from '@exam/shared';

import { Audit, CurrentUser, RequirePermission, Roles, Scope } from '../../common/decorators';
import { AppException } from '../../common/errors/app-exception';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { ResultsAdminService } from './results-admin.service';
import { ResultsService } from './results.service';

function parseId(raw: string, what: string): bigint {
  if (!/^\d{1,18}$/.test(raw)) throw AppException.notFound(`${what} not found.`);
  return BigInt(raw);
}

/** Results for staff and admin. Staff see only their own students (see ResultsService). */
@Controller('results')
export class ResultsController {
  constructor(
    private readonly results: ResultsService,
    private readonly admin: ResultsAdminService,
  ) {}

  @Get('exams/:id')
  @RequirePermission('result.view')
  @Scope('exam')
  forExam(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(listResultsSchema)) query: ListResultsInput,
  ) {
    return this.results.listForExam(user, parseId(id, 'Exam'), query);
  }

  @Get('exams/:id/export')
  @RequirePermission('report.export')
  @Scope('exam')
  @Audit('results.export', 'exam')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="results.csv"')
  export(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.results.exportCsv(user, parseId(id, 'Exam'));
  }

  @Get('sessions/:id')
  @RequirePermission('result.view')
  @Scope('session')
  async session(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    const sessionId = parseId(id, 'Session');
    await this.results.assertSessionVisible(user, sessionId);
    return this.results.detail(sessionId);
  }

  @Get('sessions/:id/review')
  @RequirePermission('result.view')
  @Scope('session')
  async review(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    const sessionId = parseId(id, 'Session');
    await this.results.assertSessionVisible(user, sessionId);
    return this.results.fullReview(sessionId);
  }

  @Post('sessions/:id/adjust')
  @Roles('ADMIN')
  @RequirePermission('result.adjust')
  @Audit('result.adjust', 'exam_result')
  @HttpCode(HttpStatus.OK)
  adjust(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(adjustScoreSchema)) body: AdjustScoreInput,
  ) {
    return this.admin.adjust(user, parseId(id, 'Session'), body);
  }
}

/** Release, re-evaluation and answer-key corrections, addressed through the exam. */
@Controller('exams')
export class ExamResultsController {
  constructor(private readonly admin: ResultsAdminService) {}

  @Post(':id/results/release')
  @RequirePermission('result.release')
  @Scope('exam')
  @Audit('results.release', 'exam')
  @HttpCode(HttpStatus.OK)
  release(@Param('id') id: string) {
    return this.admin.release(parseId(id, 'Exam'));
  }

  @Post(':id/results/unrelease')
  @RequirePermission('result.release')
  @Scope('exam')
  @Audit('results.unrelease', 'exam')
  @HttpCode(HttpStatus.OK)
  unrelease(@Param('id') id: string) {
    return this.admin.unrelease(parseId(id, 'Exam'));
  }

  @Post(':id/results/reevaluate')
  @Roles('ADMIN')
  @RequirePermission('result.reevaluate')
  @Audit('results.reevaluate', 'exam')
  @HttpCode(HttpStatus.OK)
  reevaluate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reevaluateSchema)) body: ReevaluateInput,
  ) {
    return this.admin.reevaluate(user, parseId(id, 'Exam'), body);
  }

  @Get(':id/key-overrides')
  @RequirePermission('result.view')
  @Scope('exam')
  keyOverrides(@Param('id') id: string) {
    return this.admin.listKeyOverrides(parseId(id, 'Exam'));
  }

  @Put(':id/key-overrides')
  @Roles('ADMIN')
  @RequirePermission('result.reevaluate')
  @Audit('exam.key_override', 'exam')
  setKeyOverride(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(keyOverrideSchema)) body: KeyOverrideInput,
  ) {
    return this.admin.setKeyOverride(user, parseId(id, 'Exam'), body);
  }

  @Delete(':id/key-overrides/:questionId')
  @Roles('ADMIN')
  @RequirePermission('result.reevaluate')
  @Audit('exam.key_override_remove', 'exam')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeKeyOverride(@Param('id') id: string, @Param('questionId') questionId: string) {
    return this.admin.removeKeyOverride(parseId(id, 'Exam'), parseId(questionId, 'Question'));
  }
}

/** A student's own released results. Nothing unreleased is listed or readable. */
@Controller('student/results')
@Roles('STUDENT')
export class StudentResultsController {
  constructor(private readonly results: ResultsService) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.results.studentList(user);
  }

  @Get(':id')
  @Scope('session')
  detail(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.results.studentDetail(user, parseId(id, 'Session'));
  }

  @Get(':id/review')
  @Scope('session')
  review(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.results.studentReview(user, parseId(id, 'Session'));
  }
}

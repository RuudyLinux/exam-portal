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
  Put,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import {
  assignmentsSchema,
  blueprintSchema,
  cancelExamSchema,
  createExamSchema,
  listExamsSchema,
  updateExamSchema,
  type AssignmentsInput,
  type AuthenticatedUser,
  type BlueprintInput,
  type CancelExamInput,
  type CreateExamInput,
  type ListExamsInput,
  type UpdateExamInput,
} from '@exam/shared';

import { Audit, CurrentUser, RequirePermission, Roles, Scope } from '../../common/decorators';
import { AppException } from '../../common/errors/app-exception';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { ExamsService } from './exams.service';

/** Ids are BIGINT; a malformed one is a 404, not a server error. */
function parseId(raw: string): bigint {
  if (!/^\d{1,18}$/.test(raw)) throw AppException.notFound('Exam not found.');
  return BigInt(raw);
}

const checkSchema = blueprintSchema.extend({
  defaultMarks: z.coerce.number().positive().default(4),
});
const eligibleQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/**
 * Examinations. Staff are scoped to exams they created or that target a batch
 * they supervise; lists filter in the service, id routes go through ScopeGuard.
 */
@Controller('exams')
export class ExamsController {
  constructor(private readonly exams: ExamsService) {}

  @Get()
  @RequirePermission('exam.view')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(listExamsSchema)) query: ListExamsInput,
  ) {
    return this.exams.list(user, query);
  }

  @Post()
  @RequirePermission('exam.create')
  @Audit('exam.create', 'exam')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(createExamSchema)) body: CreateExamInput,
  ) {
    return this.exams.create(user, body);
  }

  // Declared before ':id' so "blueprint" is not read as an id. Stateless: the
  // builder calls it on every edit to show live feasibility.
  @Post('blueprint/check')
  @RequirePermission('exam.create')
  @HttpCode(HttpStatus.OK)
  check(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(checkSchema)) body: z.infer<typeof checkSchema>,
  ) {
    return this.exams.checkRules(user, body.rules, body.defaultMarks);
  }

  @Get(':id')
  @RequirePermission('exam.view')
  @Scope('exam')
  findOne(@Param('id') id: string) {
    return this.exams.findOne(parseId(id));
  }

  @Patch(':id')
  @RequirePermission('exam.edit')
  @Scope('exam')
  @Audit('exam.update', 'exam')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateExamSchema)) body: UpdateExamInput,
  ) {
    return this.exams.update(user, parseId(id), body);
  }

  @Delete(':id')
  @Roles('ADMIN')
  @RequirePermission('exam.cancel')
  @Audit('exam.delete', 'exam')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id') id: string) {
    return this.exams.remove(parseId(id));
  }

  @Put(':id/blueprint')
  @RequirePermission('exam.create')
  @Scope('exam')
  @Audit('exam.blueprint', 'exam')
  replaceBlueprint(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(blueprintSchema)) body: BlueprintInput,
  ) {
    return this.exams.replaceBlueprint(user, parseId(id), body.rules);
  }

  @Post(':id/blueprint/validate')
  @RequirePermission('exam.view')
  @Scope('exam')
  @HttpCode(HttpStatus.OK)
  validate(@Param('id') id: string) {
    return this.exams.validateStored(parseId(id));
  }

  @Put(':id/assignments')
  @RequirePermission('exam.assign')
  @Scope('exam')
  @Audit('exam.assign', 'exam')
  assign(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(assignmentsSchema)) body: AssignmentsInput,
  ) {
    return this.exams.replaceAssignments(user, parseId(id), body);
  }

  @Get(':id/eligible-students')
  @RequirePermission('exam.view')
  @Scope('exam')
  eligible(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(eligibleQuery)) query: z.infer<typeof eligibleQuery>,
  ) {
    return this.exams.eligibleStudents(user, parseId(id), query.page, query.limit);
  }

  @Post(':id/preview')
  @RequirePermission('exam.view')
  @Scope('exam')
  @HttpCode(HttpStatus.OK)
  preview(@Param('id') id: string) {
    return this.exams.preview(parseId(id));
  }

  @Post(':id/publish')
  @RequirePermission('exam.publish')
  @Scope('exam')
  @Audit('exam.publish', 'exam')
  @HttpCode(HttpStatus.OK)
  publish(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.exams.publish(user, parseId(id));
  }

  @Post(':id/cancel')
  @Roles('ADMIN')
  @RequirePermission('exam.cancel')
  @Audit('exam.cancel', 'exam')
  @HttpCode(HttpStatus.OK)
  cancel(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(cancelExamSchema)) body: CancelExamInput,
  ) {
    return this.exams.cancel(parseId(id), body);
  }
}

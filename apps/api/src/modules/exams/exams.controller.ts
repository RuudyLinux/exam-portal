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
  rejectExamSchema,
  returnExamSchema,
  updateExamSchema,
  type AssignmentsInput,
  type AuthenticatedUser,
  type BlueprintInput,
  type CancelExamInput,
  type CreateExamInput,
  type ListExamsInput,
  type RejectExamInput,
  type ReturnExamInput,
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

  /** Staff (or Admin) hand a scheduled draft to Admin for publication. */
  @Post(':id/submit')
  @RequirePermission('exam.edit')
  @Scope('exam')
  @Audit('exam.submit', 'exam')
  @HttpCode(HttpStatus.OK)
  submit(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.exams.submit(user, parseId(id));
  }

  @Get(':id/submissions')
  @RequirePermission('exam.view')
  @Scope('exam')
  submissions(@Param('id') id: string) {
    return this.exams.submissions(parseId(id));
  }

  // Publication authority is the Admin's alone: role check as well as the
  // (now admin-only) permission, the same pair `cancel` uses.
  @Post(':id/publish')
  @Roles('ADMIN')
  @RequirePermission('exam.publish')
  @Scope('exam')
  @Audit('exam.publish', 'exam')
  @HttpCode(HttpStatus.OK)
  publish(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.exams.publish(user, parseId(id));
  }

  @Post(':id/return')
  @Roles('ADMIN')
  @RequirePermission('exam.publish')
  @Audit('exam.return', 'exam')
  @HttpCode(HttpStatus.OK)
  returnForChanges(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(returnExamSchema)) body: ReturnExamInput,
  ) {
    return this.exams.returnForChanges(user, parseId(id), body);
  }

  @Post(':id/reject')
  @Roles('ADMIN')
  @RequirePermission('exam.publish')
  @Audit('exam.reject', 'exam')
  @HttpCode(HttpStatus.OK)
  reject(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(rejectExamSchema)) body: RejectExamInput,
  ) {
    return this.exams.reject(user, parseId(id), body);
  }

  @Post(':id/cancel')
  @Roles('ADMIN')
  @RequirePermission('exam.cancel')
  @Audit('exam.cancel', 'exam')
  @HttpCode(HttpStatus.OK)
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(cancelExamSchema)) body: CancelExamInput,
  ) {
    return this.exams.cancel(user, parseId(id), body);
  }
}

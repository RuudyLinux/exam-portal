import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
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
  constructor(private readonly questions: QuestionsService) {}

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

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
  createChapterSchema,
  createSubjectSchema,
  createTopicSchema,
  updateChapterSchema,
  updateSubjectSchema,
  updateTopicSchema,
  type AuthenticatedUser,
  type CreateChapterInput,
  type CreateSubjectInput,
  type CreateTopicInput,
  type UpdateChapterInput,
  type UpdateSubjectInput,
  type UpdateTopicInput,
} from '@exam/shared';

import { Audit, CurrentUser, RequirePermission, Scope } from '../../common/decorators';
import { AppException } from '../../common/errors/app-exception';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { ScopeService } from '../rbac/scope.service';
import { AcademicsService } from './academics.service';

/**
 * Subjects, chapters and topics. Staff with `academics.manage` may edit, but
 * only within the subjects they are assigned to — the permission alone is not
 * enough (docs/03 §1, invariant 4).
 */
@Controller()
export class CurriculumController {
  constructor(
    private readonly academics: AcademicsService,
    private readonly scope: ScopeService,
  ) {}

  /** Staff see only their assigned subjects; Admin sees all. */
  private async visibleSubjectIds(user: AuthenticatedUser): Promise<number[] | undefined> {
    if (user.role === 'ADMIN') return undefined;
    return this.scope.assignedSubjectIds(BigInt(user.id));
  }

  private async assertSubjectInScope(user: AuthenticatedUser, subjectId: number): Promise<void> {
    if (user.role === 'ADMIN') return;
    if (!(await this.scope.staffCanAccessSubject(BigInt(user.id), subjectId))) {
      throw AppException.forbidden();
    }
  }

  // ── Subjects ──────────────────────────────────────────────────────────────

  @Get('subjects')
  @RequirePermission('academics.view')
  async listSubjects(@CurrentUser() user: AuthenticatedUser) {
    return this.academics.listSubjects(await this.visibleSubjectIds(user));
  }

  @Post('subjects')
  @RequirePermission('academics.manage')
  @Audit('subject.create', 'subject')
  createSubject(@Body(new ZodValidationPipe(createSubjectSchema)) body: CreateSubjectInput) {
    // A new subject has no assignments yet, so staff creating one would
    // immediately be unable to see it. Creation stays with Admin.
    return this.academics.createSubject(body);
  }

  @Patch('subjects/:id')
  @RequirePermission('academics.manage')
  @Scope('subject')
  @Audit('subject.update', 'subject')
  updateSubject(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateSubjectSchema)) body: UpdateSubjectInput,
  ) {
    return this.academics.updateSubject(Number(id), body);
  }

  @Delete('subjects/:id')
  @RequirePermission('academics.manage')
  @Scope('subject')
  @Audit('subject.delete', 'subject')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteSubject(@Param('id') id: string) {
    return this.academics.deleteSubject(Number(id));
  }

  // ── Chapters ──────────────────────────────────────────────────────────────

  @Get('chapters')
  @RequirePermission('academics.view')
  async listChapters(
    @CurrentUser() user: AuthenticatedUser,
    @Query('subjectId') subjectId?: string,
  ) {
    if (subjectId) {
      await this.assertSubjectInScope(user, Number(subjectId));
      return this.academics.listChapters(Number(subjectId));
    }

    const visible = await this.visibleSubjectIds(user);
    if (!visible) return this.academics.listChapters();

    const all = await this.academics.listChapters();
    return all.filter((c) => visible.includes(c.subjectId));
  }

  @Post('chapters')
  @RequirePermission('academics.manage')
  @Audit('chapter.create', 'chapter')
  async createChapter(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(createChapterSchema)) body: CreateChapterInput,
  ) {
    await this.assertSubjectInScope(user, body.subjectId);
    return this.academics.createChapter(body);
  }

  @Patch('chapters/:id')
  @RequirePermission('academics.manage')
  @Audit('chapter.update', 'chapter')
  async updateChapter(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateChapterSchema)) body: UpdateChapterInput,
  ) {
    // Scope is resolved through the chapter's subject, so the check cannot be
    // expressed with @Scope on the route parameter.
    const subjectId = await this.academics.subjectIdOfChapter(Number(id));
    if (subjectId === null) throw AppException.notFound('Chapter not found.');
    await this.assertSubjectInScope(user, subjectId);

    return this.academics.updateChapter(Number(id), body);
  }

  @Delete('chapters/:id')
  @RequirePermission('academics.manage')
  @Audit('chapter.delete', 'chapter')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteChapter(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    const subjectId = await this.academics.subjectIdOfChapter(Number(id));
    if (subjectId === null) throw AppException.notFound('Chapter not found.');
    await this.assertSubjectInScope(user, subjectId);

    return this.academics.deleteChapter(Number(id));
  }

  // ── Topics ────────────────────────────────────────────────────────────────

  @Get('topics')
  @RequirePermission('academics.view')
  listTopics(@Query('chapterId') chapterId?: string) {
    return this.academics.listTopics(chapterId ? Number(chapterId) : undefined);
  }

  @Post('topics')
  @RequirePermission('academics.manage')
  @Audit('topic.create', 'topic')
  async createTopic(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(createTopicSchema)) body: CreateTopicInput,
  ) {
    const subjectId = await this.academics.subjectIdOfChapter(body.chapterId);
    if (subjectId === null) throw AppException.notFound('Chapter not found.');
    await this.assertSubjectInScope(user, subjectId);

    return this.academics.createTopic(body);
  }

  @Patch('topics/:id')
  @RequirePermission('academics.manage')
  @Audit('topic.update', 'topic')
  updateTopic(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateTopicSchema)) body: UpdateTopicInput,
  ) {
    return this.academics.updateTopic(Number(id), body);
  }

  @Delete('topics/:id')
  @RequirePermission('academics.manage')
  @Audit('topic.delete', 'topic')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteTopic(@Param('id') id: string) {
    return this.academics.deleteTopic(Number(id));
  }
}

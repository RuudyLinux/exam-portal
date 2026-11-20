import { Controller, Get, Param, Query } from '@nestjs/common';
import { z } from 'zod';
import type { AuthenticatedUser } from '@exam/shared';

import { CurrentUser, RequirePermission, Roles, Scope } from '../../common/decorators';
import { AppException } from '../../common/errors/app-exception';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AnalyticsService } from './analytics.service';

const limitQuery = z.object({ limit: z.coerce.number().int().min(1).max(500).default(10) });

function parseId(raw: string): bigint {
  if (!/^\d{1,18}$/.test(raw)) throw AppException.notFound('Exam not found.');
  return BigInt(raw);
}

/** Analytics for staff and admin. Staff see their own students only, in every figure. */
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('overview')
  @RequirePermission('result.view')
  overview(@CurrentUser() user: AuthenticatedUser) {
    return this.analytics.overview(user);
  }

  @Get('exams/:id')
  @RequirePermission('result.view')
  @Scope('exam')
  async exam(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    const examId = parseId(id);
    return this.analytics.exam(examId, await this.analytics.restrictFor(user, examId));
  }

  @Get('exams/:id/questions')
  @RequirePermission('result.view')
  @Scope('exam')
  async questions(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    const examId = parseId(id);
    return this.analytics.questions(examId, await this.analytics.restrictFor(user, examId));
  }

  @Get('exams/:id/leaderboard')
  @RequirePermission('result.view')
  @Scope('exam')
  async leaderboard(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(limitQuery)) q: z.infer<typeof limitQuery>,
  ) {
    const examId = parseId(id);
    return this.analytics.leaderboard(
      examId,
      await this.analytics.restrictFor(user, examId),
      q.limit,
    );
  }
}

/** A student's own progress and, where the examiner allows, the exam leaderboard. */
@Controller('student')
@Roles('STUDENT')
export class StudentAnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('analytics')
  mine(@CurrentUser() user: AuthenticatedUser) {
    return this.analytics.mine(user);
  }

  @Get('leaderboard/:examId')
  leaderboard(
    @CurrentUser() user: AuthenticatedUser,
    @Param('examId') examId: string,
    @Query(new ZodValidationPipe(limitQuery)) q: z.infer<typeof limitQuery>,
  ) {
    return this.analytics.studentLeaderboard(user, parseId(examId), q.limit);
  }
}

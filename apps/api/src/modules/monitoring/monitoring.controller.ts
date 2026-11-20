import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import {
  broadcastSchema,
  extraTimeSchema,
  forceSubmitSchema,
  listEventsSchema,
  reviewEventSchema,
  rosterQuerySchema,
  terminateSchema,
  type AuthenticatedUser,
  type BroadcastInput,
  type ExtraTimeInput,
  type InvigilatorAction,
  type ListEventsInput,
  type ReviewEventInput,
  type RosterQuery,
} from '@exam/shared';

import { Audit, CurrentUser, RequirePermission, Scope } from '../../common/decorators';
import { AppException } from '../../common/errors/app-exception';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { MonitoringService } from './monitoring.service';
import { SecurityReviewService } from './security-review.service';

function parseId(raw: string, what: string): bigint {
  if (!/^\d{1,18}$/.test(raw)) throw AppException.notFound(`${what} not found.`);
  return BigInt(raw);
}

@Controller('monitoring')
export class MonitoringController {
  constructor(private readonly monitoring: MonitoringService) {}

  @Get('live')
  @RequirePermission('exam.monitor')
  live(@CurrentUser() user: AuthenticatedUser) {
    return this.monitoring.liveExams(user);
  }

  @Get('exams/:id/sessions')
  @RequirePermission('exam.monitor')
  @Scope('exam')
  roster(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(rosterQuerySchema)) query: RosterQuery,
  ) {
    return this.monitoring.rosterFor(user, parseId(id, 'Exam'), query);
  }

  @Get('sessions/:id')
  @RequirePermission('exam.monitor')
  @Scope('session')
  detail(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.monitoring.detail(user, parseId(id, 'Session'));
  }

  @Post('sessions/:id/force-submit')
  @RequirePermission('exam.force_submit')
  @Scope('session')
  @Audit('session.force_submit', 'exam_session')
  @HttpCode(HttpStatus.OK)
  forceSubmit(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(forceSubmitSchema)) body: InvigilatorAction,
  ) {
    return this.monitoring.forceSubmit(user, parseId(id, 'Session'), body);
  }

  @Post('sessions/:id/terminate')
  @RequirePermission('exam.terminate')
  @Scope('session')
  @Audit('session.terminate', 'exam_session')
  @HttpCode(HttpStatus.OK)
  terminate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(terminateSchema)) body: InvigilatorAction,
  ) {
    return this.monitoring.terminate(user, parseId(id, 'Session'), body);
  }

  @Post('sessions/:id/extra-time')
  @RequirePermission('exam.extra_time')
  @Scope('session')
  @Audit('session.extra_time', 'exam_session')
  @HttpCode(HttpStatus.OK)
  extraTime(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(extraTimeSchema)) body: ExtraTimeInput,
  ) {
    return this.monitoring.extraTime(user, parseId(id, 'Session'), body);
  }

  @Post('exams/:id/message')
  @RequirePermission('exam.monitor')
  @Scope('exam')
  @Audit('exam.broadcast', 'exam')
  @HttpCode(HttpStatus.OK)
  message(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(broadcastSchema)) body: BroadcastInput,
  ) {
    return this.monitoring.broadcast(user, parseId(id, 'Exam'), body.text);
  }
}

@Controller('security-events')
export class SecurityEventsController {
  constructor(private readonly review: SecurityReviewService) {}

  @Get()
  @RequirePermission('security.view')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(listEventsSchema)) query: ListEventsInput,
  ) {
    return this.review.list(user, query);
  }

  @Post(':id/review')
  @RequirePermission('security.review')
  @Audit('security_event.review', 'security_event')
  @HttpCode(HttpStatus.OK)
  record(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reviewEventSchema)) body: ReviewEventInput,
  ) {
    return this.review.review(user, parseId(id, 'Event'), body);
  }
}

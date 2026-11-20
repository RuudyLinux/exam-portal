import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Req } from '@nestjs/common';
import {
  bulkResponseSchema,
  clientSecurityEventSchema,
  heartbeatSchema,
  saveResponseSchema,
  startExamSchema,
  submitExamSchema,
  type BulkResponseInput,
  type AuthenticatedUser,
  type ClientSecurityEventInput,
  type HeartbeatInput,
  type SaveResponseInput,
  type StartExamInput,
} from '@exam/shared';

import { Audit, CurrentUser, NoAudit, RequireSeb, Roles, Scope } from '../../common/decorators';
import { AppException } from '../../common/errors/app-exception';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../../common/types/request';
import { ExamSessionService } from './exam-session.service';
import { StudentExamsService } from './student-exams.service';

function parseId(raw: string, what: string): bigint {
  if (!/^\d{1,18}$/.test(raw)) throw AppException.notFound(`${what} not found.`);
  return BigInt(raw);
}

@Controller('student/exams')
@Roles('STUDENT')
export class StudentExamsController {
  constructor(private readonly exams: StudentExamsService) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.exams.list(user);
  }

  @Get(':id/instructions')
  instructions(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.exams.instructions(user, parseId(id, 'Exam'));
  }
}

/**
 * The hot path. Students only, and every route with a session id is scoped to the
 * student's own sessions by ScopeGuard (docs/03 invariant 2). The service
 * re-checks status and the clock on every write.
 */
@Controller('exam-session')
@Roles('STUDENT')
@RequireSeb()
export class ExamSessionController {
  constructor(private readonly sessions: ExamSessionService) {}

  @Post('start')
  @Audit('exam_session.start', 'exam_session')
  @HttpCode(HttpStatus.OK)
  start(
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(startExamSchema)) body: StartExamInput,
  ) {
    return this.sessions.start(user, BigInt(body.examId), {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Get(':id')
  @Scope('session')
  view(@Param('id') id: string) {
    return this.sessions.view(parseId(id, 'Session'));
  }

  @Get(':id/clock')
  @Scope('session')
  clock(@Param('id') id: string) {
    return this.sessions.clockFor(parseId(id, 'Session'));
  }

  @Post(':id/response')
  @Scope('session')
  @NoAudit('every save is recorded in the append-only response_events table')
  @HttpCode(HttpStatus.OK)
  async save(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(saveResponseSchema)) body: SaveResponseInput,
  ) {
    const [result] = await this.sessions.saveResponses(parseId(id, 'Session'), [body]);
    return result;
  }

  @Post(':id/response/bulk')
  @Scope('session')
  @NoAudit('every save is recorded in the append-only response_events table')
  @HttpCode(HttpStatus.OK)
  async bulk(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(bulkResponseSchema)) body: BulkResponseInput,
  ) {
    return { results: await this.sessions.saveResponses(parseId(id, 'Session'), body.responses) };
  }

  @Post(':id/heartbeat')
  @Scope('session')
  @NoAudit('fires every 10 seconds per student; liveness is stored on the session itself')
  @HttpCode(HttpStatus.OK)
  heartbeat(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(heartbeatSchema)) _body: HeartbeatInput,
  ) {
    return this.sessions.heartbeat(parseId(id, 'Session'));
  }

  @Post(':id/security-event')
  @Scope('session')
  @NoAudit('recorded in security_events, which is the dedicated append-only evidence table')
  @HttpCode(HttpStatus.NO_CONTENT)
  async securityEvent(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(clientSecurityEventSchema)) body: ClientSecurityEventInput,
  ): Promise<void> {
    await this.sessions.recordEvent(parseId(id, 'Session'), body);
  }

  @Post(':id/submit')
  @Scope('session')
  @Audit('exam_session.submit', 'exam_session')
  @HttpCode(HttpStatus.OK)
  submit(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(submitExamSchema)) _body: { confirm: true },
  ) {
    return this.sessions.submit(parseId(id, 'Session'));
  }

  @Get(':id/summary')
  @Scope('session')
  summary(@Param('id') id: string) {
    return this.sessions.summary(parseId(id, 'Session'));
  }
}

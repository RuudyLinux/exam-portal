import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ERROR_CODES,
  eventSource,
  type AuthenticatedUser,
  type ExtraTimeInput,
  type InvigilatorAction,
  type RosterQuery,
} from '@exam/shared';

import { AppException } from '../../common/errors/app-exception';
import { PrismaService } from '../../database/prisma.service';
import { ExamSessionService } from '../exam-session/exam-session.service';
import { RankingService } from '../exam-session/ranking.service';
import { ScopeService } from '../rbac/scope.service';
import { RosterService } from './roster.service';
import { StudentPushService } from './student-push.service';

const PUSH_ENDED = 'Your exam was ended by an invigilator.';

@Injectable()
export class MonitoringService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly rosters: RosterService,
    private readonly sessions: ExamSessionService,
    private readonly ranking: RankingService,
    private readonly push: StudentPushService,
  ) {}

  /**
   * Which batches a user may watch within an exam: all for an Admin or the exam's
   * creator, otherwise only the batches they supervise. A permission to monitor
   * never widens what a staff member may see (docs/03 invariant 4).
   */
  async restrictFor(user: AuthenticatedUser, examId: bigint): Promise<number[] | null> {
    if (user.role === 'ADMIN') return null;
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      select: { createdById: true },
    });
    if (!exam) throw AppException.notFound('Exam not found.');
    if (exam.createdById === BigInt(user.id)) return null;
    return this.scope.assignedBatchIds(BigInt(user.id));
  }

  // ── reading ──────────────────────────────────────────────────────────────

  /** Exams that are open or running now, with how many students are sitting. */
  async liveExams(user: AuthenticatedUser) {
    const now = new Date();
    const visibility: Prisma.ExamWhereInput =
      user.role === 'ADMIN'
        ? {}
        : {
            OR: [
              { createdById: BigInt(user.id) },
              {
                eligibleStudents: {
                  some: {
                    student: {
                      batchId: { in: await this.scope.assignedBatchIds(BigInt(user.id)) },
                    },
                  },
                },
              },
            ],
          };

    const exams = await this.prisma.exam.findMany({
      where: {
        AND: [
          visibility,
          { status: { in: ['LIVE', 'PUBLISHED'] }, windowEnd: { gt: now } },
          // Published but not yet open is of no interest until the window nears.
          { windowStart: { lte: new Date(now.getTime() + 3_600_000) } },
        ],
      },
      orderBy: { windowStart: 'asc' },
      select: {
        id: true,
        name: true,
        status: true,
        windowStart: true,
        windowEnd: true,
        durationMinutes: true,
        _count: { select: { eligibleStudents: true } },
      },
    });

    return Promise.all(
      exams.map(async (e) => {
        const restrict = await this.restrictFor(user, e.id);
        const { summary } = await this.rosters.roster(e.id, { restrictBatchIds: restrict });
        return {
          id: e.id.toString(),
          name: e.name,
          status: e.status,
          windowStart: e.windowStart,
          windowEnd: e.windowEnd,
          durationMinutes: e.durationMinutes,
          ...summary,
        };
      }),
    );
  }

  async rosterFor(user: AuthenticatedUser, examId: bigint, query: RosterQuery) {
    const restrict = await this.restrictFor(user, examId);
    return this.rosters.roster(examId, { restrictBatchIds: restrict, query });
  }

  /** Staff reach a session through its exam; this narrows it to their own students. */
  async assertSessionVisible(user: AuthenticatedUser, sessionId: bigint) {
    const session = await this.prisma.examSession.findUnique({
      where: { id: sessionId },
      include: {
        student: { select: { batchId: true } },
        exam: { select: { createdById: true } },
      },
    });
    if (!session) throw AppException.notFound('Session not found.');
    if (user.role !== 'ADMIN' && session.exam.createdById !== BigInt(user.id)) {
      const mine = await this.scope.assignedBatchIds(BigInt(user.id));
      if (!session.student.batchId || !mine.includes(session.student.batchId)) {
        throw AppException.forbidden();
      }
    }
    return session;
  }

  /** One student's session: progress by question state (never the answers), connection, evidence. */
  async detail(user: AuthenticatedUser, sessionId: bigint) {
    const base = await this.assertSessionVisible(user, sessionId);

    const [session, paperQs, responses, events] = await Promise.all([
      this.prisma.examSession.findUniqueOrThrow({
        where: { id: sessionId },
        include: {
          exam: { select: { id: true, name: true } },
          student: {
            select: {
              studentCode: true,
              batch: { select: { name: true } },
              user: { select: { fullName: true } },
            },
          },
        },
      }),
      this.prisma.examPaperQuestion.findMany({
        where: { paperId: base.paperId },
        orderBy: { position: 'asc' },
        select: { id: true, position: true, snapshot: true },
      }),
      this.prisma.studentResponse.findMany({ where: { sessionId } }),
      this.prisma.securityEvent.findMany({
        where: { sessionId },
        orderBy: { id: 'desc' },
        take: 100,
      }),
    ]);

    const byPq = new Map(responses.map((r) => [r.paperQuestionId, r]));
    const now = Date.now();

    return {
      id: session.id.toString(),
      exam: { id: session.exam.id.toString(), name: session.exam.name },
      student: {
        code: session.student.studentCode,
        name: session.student.user.fullName,
        batch: session.student.batch?.name ?? null,
      },
      status: session.status,
      connection:
        session.status === 'IN_PROGRESS'
          ? this.rosters.connection(session, now)
          : (session.status as string),
      attemptNo: session.attemptNo,
      startedAt: session.startedAt,
      endsAt: new Date(session.endsAt.getTime() + session.extraTimeMinutes * 60_000),
      extraTimeMinutes: session.extraTimeMinutes,
      submittedAt: session.submittedAt,
      lastHeartbeatAt: session.lastHeartbeatAt,
      machine: {
        ip: session.ipAddress,
        userAgent: session.userAgent,
        sebVerified: session.sebVerified,
      },
      progress: paperQs.map((pq) => {
        const r = byPq.get(pq.id);
        const snap = pq.snapshot as { subject?: { code?: string } };
        return {
          position: pq.position,
          subject: snap.subject?.code ?? '',
          state: r?.state ?? 'NOT_VISITED',
          timeSpentMs: r?.timeSpentMs ?? 0,
        };
      }),
      events: events.map((e) => ({
        id: e.id.toString(),
        type: e.type,
        severity: e.severity,
        source: eventSource(e.type),
        clientTs: e.clientTs,
        serverTs: e.serverTs,
        reviewOutcome: e.reviewOutcome,
      })),
    };
  }

  // ── acting on a session ──────────────────────────────────────────────────

  private async recordAction(
    tx: Prisma.TransactionClient,
    sessionId: bigint,
    action: string,
    payload: Record<string, unknown>,
  ) {
    // The append-only trail for this one session, beside the audit log's own row.
    await tx.responseEvent.create({
      data: { sessionId, action, payload: payload as Prisma.InputJsonValue },
    });
  }

  private async close(
    user: AuthenticatedUser,
    sessionId: bigint,
    status: 'SUBMITTED' | 'TERMINATED',
    input: InvigilatorAction,
    action: string,
  ) {
    const session = await this.assertSessionVisible(user, sessionId);

    const closed = await this.prisma.$transaction(
      async (tx) => {
        const did = await this.sessions.finalizeInTx(tx, sessionId, status, BigInt(user.id));
        if (did)
          await this.recordAction(tx, sessionId, action, { reason: input.reason, by: user.id });
        return did;
      },
      { timeout: 30_000 },
    );

    if (!closed) {
      throw new AppException(
        ERROR_CODES.CONFLICT,
        'That session has already ended.',
        HttpStatus.CONFLICT,
      );
    }

    // The paper is already locked. This only makes the student's screen notice now.
    this.push.toSession(
      sessionId,
      status === 'TERMINATED' ? 'exam:terminated' : 'exam:force_submit',
      {
        message: PUSH_ENDED,
      },
    );
    // Standings changed.
    await this.ranking.recompute(session.examId).catch(() => undefined);

    return { sessionId: sessionId.toString(), status };
  }

  forceSubmit(user: AuthenticatedUser, sessionId: bigint, input: InvigilatorAction) {
    return this.close(user, sessionId, 'SUBMITTED', input, 'FORCE_SUBMIT');
  }

  terminate(user: AuthenticatedUser, sessionId: bigint, input: InvigilatorAction) {
    return this.close(user, sessionId, 'TERMINATED', input, 'TERMINATE');
  }

  /**
   * Adds minutes to a running session. Applied under the session lock, so it
   * cannot interleave with a submit or the sweep. It works up to the moment the
   * session is actually closed, including in the few seconds after the deadline
   * and before the sweep notices, which is exactly when it is asked for.
   */
  async extraTime(user: AuthenticatedUser, sessionId: bigint, input: ExtraTimeInput) {
    await this.assertSessionVisible(user, sessionId);

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM exam_sessions WHERE id = ${sessionId} FOR UPDATE`;
      const s = await tx.examSession.findUniqueOrThrow({ where: { id: sessionId } });
      if (s.status !== 'IN_PROGRESS') return null;
      const next = await tx.examSession.update({
        where: { id: sessionId },
        data: { extraTimeMinutes: { increment: input.minutes } },
      });
      await this.recordAction(tx, sessionId, 'EXTRA_TIME', {
        minutes: input.minutes,
        reason: input.reason,
        by: user.id,
      });
      return next;
    });

    if (!updated) {
      throw new AppException(
        ERROR_CODES.CONFLICT,
        'That session is no longer running, so time cannot be added.',
        HttpStatus.CONFLICT,
      );
    }

    const clock = await this.sessions.clockFor(sessionId);
    this.push.toSession(sessionId, 'clock:sync', clock);
    return {
      sessionId: sessionId.toString(),
      extraTimeMinutes: updated.extraTimeMinutes,
      ...clock,
    };
  }

  /** A message to every student sitting an exam, shown on their screen. */
  async broadcast(user: AuthenticatedUser, examId: bigint, text: string) {
    // A message reaches every student in the exam, so it is for an Admin or the
    // exam's creator, not for a supervisor who sees only some of its batches.
    if ((await this.restrictFor(user, examId)) !== null) throw AppException.forbidden();
    this.push.toExam(examId, 'admin:message', { text, at: new Date().toISOString() });
    return { sent: true };
  }
}

import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma, type ExamSession } from '@prisma/client';
import {
  ERROR_CODES,
  deriveResponseState,
  isMarked,
  type AuthenticatedUser,
  type ClientSecurityEventInput,
  type EventSeverity,
  type SaveResponseInput,
  type SessionClock,
  type SessionStatusValue,
  type SessionSummary,
  type SessionView,
  type StudentResponseState,
} from '@exam/shared';

import { PrismaService } from '../../database/prisma.service';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { AppException } from '../../common/errors/app-exception';
import { PapersService, type QuestionSnapshot } from '../exams/papers.service';
import { EvaluationService } from './evaluation.service';
import { RankingService } from './ranking.service';
import { BackupService } from '../system/backup.service';
import { serializePaperForStudent } from './paper.serializer';

const MAX_EVENTS_PER_SESSION = 500;
const MAX_EVENT_DETAILS_BYTES = 2048;

/** Severity is decided here, never by the client. */
const EVENT_SEVERITY: Partial<Record<string, EventSeverity>> = {
  FULLSCREEN_EXIT: 'WARNING',
  DEVTOOLS: 'WARNING',
  MULTI_MONITOR: 'WARNING',
};

export type SaveStatus = 'applied' | 'duplicate' | 'stale' | 'invalid';
export interface SaveResult {
  paperQuestionId: string;
  status: SaveStatus;
  /** The server's current copy, returned whenever the write was not applied. */
  current?: StudentResponseState;
  message?: string;
}

const toState = (r: {
  paperQuestionId: bigint;
  selectedOptionIds: bigint[];
  state: StudentResponseState['state'];
  revision: number;
  timeSpentMs: number;
}): StudentResponseState => ({
  paperQuestionId: r.paperQuestionId.toString(),
  selectedOptionIds: r.selectedOptionIds.map((x) => x.toString()),
  state: r.state,
  revision: r.revision,
  timeSpentMs: r.timeSpentMs,
});

@Injectable()
export class ExamSessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly papers: PapersService,
    private readonly evaluation: EvaluationService,
    private readonly ranking: RankingService,
    private readonly backups: BackupService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private readonly logger = new Logger(ExamSessionService.name);

  /**
   * A backup of the moment before an exam goes live, so a bad exam day can be
   * rolled back to it. Never allowed to block or fail an exam: if it cannot be
   * taken the problem is logged loudly and the exam carries on. Not taken under
   * test, where every exam would otherwise trigger a database dump.
   */
  private async preExamBackup(examId: bigint): Promise<void> {
    if (this.env.NODE_ENV === 'test') return;
    try {
      await this.backups.createPreExam(examId);
    } catch (err) {
      this.logger.error(`Pre-exam backup for exam ${examId} failed`, err as Error);
    }
  }

  // ── identity and time ─────────────────────────────────────────────────────

  async studentIdFor(user: AuthenticatedUser): Promise<bigint> {
    const student = await this.prisma.student.findUnique({
      where: { userId: BigInt(user.id) },
      select: { id: true },
    });
    if (!student) throw AppException.forbidden();
    return student.id;
  }

  /** `ends_at` plus any extra time an admin granted. The only clock authority. */
  static effectiveEnd(s: Pick<ExamSession, 'endsAt' | 'extraTimeMinutes'>): Date {
    return new Date(s.endsAt.getTime() + s.extraTimeMinutes * 60_000);
  }

  clock(s: Pick<ExamSession, 'endsAt' | 'extraTimeMinutes'>, now = new Date()): SessionClock {
    const end = ExamSessionService.effectiveEnd(s);
    return {
      serverNow: now.toISOString(),
      endsAt: end.toISOString(),
      remainingSec: Math.max(0, Math.ceil((end.getTime() - now.getTime()) / 1000)),
    };
  }

  // ── start / resume ────────────────────────────────────────────────────────

  /**
   * Creates the session and paper, or returns the one already running.
   *
   * Idempotent by construction. The student row is locked for the duration, so a
   * double-click or two tabs serialize: the second request waits, finds the
   * session the first created, and returns it. The partial unique index
   * `uq_one_active_session` is the backstop if this lock were ever bypassed.
   * Returning the existing session happens before any generation code runs, so
   * a refresh can never produce a second paper.
   */
  async start(
    user: AuthenticatedUser,
    examId: bigint,
    meta: { ip?: string; userAgent?: string },
  ): Promise<{ sessionId: string; resumed: boolean }> {
    const studentId = await this.studentIdFor(user);

    // A session that ran out while the student was away is closed in its own,
    // committed transaction first. Doing it inside the transaction below would
    // be undone whenever that transaction then refuses the start (for example
    // with ATTEMPTS_EXHAUSTED), leaving a dead session marked in progress.
    const stale = await this.prisma.examSession.findFirst({
      where: { examId, studentId, status: 'IN_PROGRESS' },
      select: { id: true, status: true, endsAt: true, extraTimeMinutes: true },
    });
    if (stale) await this.settleIfExpired(stale);

    let wentLive = false;
    const started = await this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM students WHERE id = ${studentId} FOR UPDATE`;

        const running = await tx.examSession.findFirst({
          where: { examId, studentId, status: 'IN_PROGRESS' },
          select: { id: true, endsAt: true, extraTimeMinutes: true },
        });
        if (running) {
          if (ExamSessionService.effectiveEnd(running).getTime() > Date.now()) {
            return { sessionId: running.id.toString(), resumed: true };
          }
          // Expired while the student was away: close it out, then fall through
          // to the normal checks, which will most likely refuse a new attempt.
          await this.finalizeInTx(tx, running.id, 'AUTO_SUBMITTED');
        }

        const exam = await tx.exam.findUnique({
          where: { id: examId },
          include: { blueprintRules: { orderBy: { sortOrder: 'asc' } } },
        });
        if (!exam) throw AppException.notFound('Exam not found.');

        const eligible = await tx.examEligibleStudent.findUnique({
          where: { examId_studentId: { examId, studentId } },
        });
        if (!eligible) {
          throw new AppException(
            ERROR_CODES.NOT_ELIGIBLE,
            'You are not eligible for this exam.',
            HttpStatus.FORBIDDEN,
          );
        }

        const now = new Date();
        if (exam.status !== 'PUBLISHED' && exam.status !== 'LIVE') {
          throw new AppException(
            ERROR_CODES.EXAM_WINDOW_CLOSED,
            exam.status === 'CANCELLED' ? 'This exam was cancelled.' : 'This exam is not open.',
            HttpStatus.CONFLICT,
          );
        }
        if (now < exam.windowStart) {
          throw new AppException(
            ERROR_CODES.EXAM_NOT_STARTED,
            'This exam has not started yet.',
            HttpStatus.CONFLICT,
            { opensAt: exam.windowStart.toISOString() },
          );
        }
        if (now >= exam.windowEnd) {
          throw new AppException(
            ERROR_CODES.EXAM_WINDOW_CLOSED,
            'The window for this exam has closed.',
            HttpStatus.CONFLICT,
          );
        }

        const used = await tx.examSession.count({ where: { examId, studentId } });
        if (used >= exam.maxAttempts) {
          throw new AppException(
            ERROR_CODES.ATTEMPTS_EXHAUSTED,
            'You have used all your attempts for this exam.',
            HttpStatus.CONFLICT,
          );
        }

        const attemptNo = used + 1;
        const { paperId, questionCount } = await this.papers.materialize(
          tx,
          exam,
          studentId,
          attemptNo,
        );
        if (questionCount === 0) throw new Error('Generated an empty paper');

        const endsAt = new Date(
          Math.min(now.getTime() + exam.durationMinutes * 60_000, exam.windowEnd.getTime()),
        );
        const session = await tx.examSession.create({
          data: {
            examId,
            studentId,
            paperId,
            attemptNo,
            status: 'IN_PROGRESS',
            startedAt: now,
            endsAt,
            ipAddress: meta.ip?.slice(0, 45),
            userAgent: meta.userAgent?.slice(0, 512),
          },
        });

        const paperQuestions = await tx.examPaperQuestion.findMany({
          where: { paperId },
          select: { id: true },
        });
        await tx.studentResponse.createMany({
          data: paperQuestions.map((pq) => ({
            sessionId: session.id,
            paperQuestionId: pq.id,
            state: 'NOT_VISITED' as const,
          })),
        });

        if (exam.status === 'PUBLISHED') {
          await tx.exam.update({ where: { id: examId }, data: { status: 'LIVE' } });
          wentLive = true;
        }

        return { sessionId: session.id.toString(), resumed: false };
      },
      { timeout: 30_000, maxWait: 15_000 },
    );

    // The first student in has already been started; the backup runs beside them.
    if (wentLive) void this.preExamBackup(examId);
    return started;
  }

  // ── reading a session ─────────────────────────────────────────────────────

  private async load(sessionId: bigint) {
    const session = await this.prisma.examSession.findUnique({
      where: { id: sessionId },
      include: { exam: { select: { name: true, totalMarks: true, allowBackNavigation: true } } },
    });
    if (!session) throw AppException.notFound('Session not found.');
    return session;
  }

  /**
   * Lazily closes a session whose time is up, so correctness never depends on
   * the sweeper's schedule: the first request after expiry finishes it.
   */
  private async settleIfExpired<
    T extends Pick<ExamSession, 'id' | 'status' | 'endsAt' | 'extraTimeMinutes'>,
  >(session: T): Promise<boolean> {
    if (session.status !== 'IN_PROGRESS') return false;
    if (ExamSessionService.effectiveEnd(session).getTime() > Date.now()) return false;
    await this.prisma.$transaction((tx) => this.finalizeInTx(tx, session.id, 'AUTO_SUBMITTED'));
    return true;
  }

  async view(sessionId: bigint): Promise<SessionView> {
    let session = await this.load(sessionId);
    if (await this.settleIfExpired(session)) session = await this.load(sessionId);

    const base = {
      id: session.id.toString(),
      examId: session.examId.toString(),
      examName: session.exam.name,
      status: session.status as SessionStatusValue,
      startedAt: session.startedAt.toISOString(),
      attemptNo: session.attemptNo,
      durationMinutes: Math.round(
        (session.endsAt.getTime() - session.startedAt.getTime()) / 60_000,
      ),
      totalMarks: Number(session.exam.totalMarks),
      allowBackNavigation: session.exam.allowBackNavigation,
      ...this.clock(session),
    };

    // Once the session has ended the paper is no longer served; review is a
    // separate, release-gated endpoint.
    if (session.status !== 'IN_PROGRESS') return { session: base, questions: [], responses: [] };

    const [rows, responses] = await Promise.all([
      this.prisma.examPaperQuestion.findMany({ where: { paperId: session.paperId } }),
      this.prisma.studentResponse.findMany({ where: { sessionId } }),
    ]);

    return {
      session: base,
      questions: serializePaperForStudent(rows),
      responses: responses.map(toState),
    };
  }

  async clockFor(sessionId: bigint): Promise<SessionClock & { status: SessionStatusValue }> {
    let session = await this.load(sessionId);
    if (await this.settleIfExpired(session)) session = await this.load(sessionId);
    return { ...this.clock(session), status: session.status as SessionStatusValue };
  }

  // ── writing answers ───────────────────────────────────────────────────────

  private async assertWritable(tx: Prisma.TransactionClient, sessionId: bigint) {
    // Serializes this student's writes against submit and auto-submit: whichever
    // gets the lock first wins, and a write that loses sees the closed session.
    await tx.$queryRaw`SELECT id FROM exam_sessions WHERE id = ${sessionId} FOR UPDATE`;
    const session = await tx.examSession.findUniqueOrThrow({ where: { id: sessionId } });

    if (session.status === 'IN_PROGRESS') {
      if (ExamSessionService.effectiveEnd(session).getTime() > Date.now()) return session;
      throw new AppException(
        ERROR_CODES.SESSION_EXPIRED,
        'Time is up. Your answers have been submitted.',
        HttpStatus.CONFLICT,
      );
    }
    throw new AppException(
      session.status === 'TERMINATED'
        ? ERROR_CODES.SESSION_TERMINATED
        : ERROR_CODES.SESSION_ALREADY_SUBMITTED,
      session.status === 'TERMINATED'
        ? 'This session was ended by an invigilator.'
        : 'This exam has already been submitted.',
      HttpStatus.CONFLICT,
    );
  }

  private async saveOne(
    tx: Prisma.TransactionClient,
    session: ExamSession,
    input: SaveResponseInput,
    pq: { id: bigint; optionOrder: bigint[]; snapshot: unknown } | undefined,
  ): Promise<SaveResult> {
    const paperQuestionId = input.paperQuestionId;
    const invalid = (message: string): SaveResult => ({
      paperQuestionId,
      status: 'invalid',
      message,
    });

    if (!pq) return invalid('That question is not part of your paper.');

    const snap = pq.snapshot as QuestionSnapshot;
    const valid = new Set(pq.optionOrder.map((o) => o.toString()));
    const selected = [...new Set(input.selectedOptionIds)];
    if (selected.some((id) => !valid.has(id)))
      return invalid('An option does not belong to this question.');
    if (snap.type === 'SINGLE_CORRECT' && selected.length > 1) {
      return invalid('Only one option can be selected for this question.');
    }

    const current = await tx.studentResponse.findUnique({
      where: { sessionId_paperQuestionId: { sessionId: session.id, paperQuestionId: pq.id } },
    });
    if (!current) return invalid('No response row exists for that question.');

    const state = deriveResponseState(selected.length, input.marked);
    const selectedIds = selected.map((s) => BigInt(s));
    const sameAsCurrent = (c: typeof current) =>
      c.state === state &&
      c.selectedOptionIds.length === selectedIds.length &&
      selectedIds.every((s) => c.selectedOptionIds.includes(s));

    // The revision makes this a compare-and-set. A retry, a replay after a
    // reconnect, or a duplicate from a second tab carries a revision the server
    // has already seen, and is answered without changing anything.
    if (input.revision <= current.revision) {
      const same = input.revision === current.revision && sameAsCurrent(current);
      return { paperQuestionId, status: same ? 'duplicate' : 'stale', current: toState(current) };
    }

    const updated = await tx.studentResponse.updateMany({
      where: { id: current.id, revision: { lt: input.revision } },
      data: {
        selectedOptionIds: selectedIds,
        state,
        revision: input.revision,
        // Time only ever accumulates: a late, smaller value cannot erase time already counted.
        timeSpentMs: Math.max(current.timeSpentMs, input.timeSpentMs),
        firstViewedAt: current.firstViewedAt ?? new Date(),
      },
    });
    if (updated.count === 0) {
      const latest = await tx.studentResponse.findUniqueOrThrow({ where: { id: current.id } });
      return { paperQuestionId, status: 'stale', current: toState(latest) };
    }

    await tx.responseEvent.create({
      data: {
        sessionId: session.id,
        paperQuestionId: pq.id,
        action: 'SAVE',
        payload: { selected, marked: isMarked(state), revision: input.revision },
      },
    });

    return { paperQuestionId, status: 'applied' };
  }

  async saveResponses(sessionId: bigint, inputs: SaveResponseInput[]): Promise<SaveResult[]> {
    return this.prisma.$transaction(
      async (tx) => {
        const session = await this.assertWritable(tx, sessionId);
        const ids = [...new Set(inputs.map((i) => BigInt(i.paperQuestionId)))];
        const rows = await tx.examPaperQuestion.findMany({
          where: { id: { in: ids }, paperId: session.paperId },
          select: { id: true, optionOrder: true, snapshot: true },
        });
        const byId = new Map(rows.map((r) => [r.id.toString(), r]));

        const out: SaveResult[] = [];
        // In order: the client queues writes per question with rising revisions.
        for (const input of inputs) {
          out.push(await this.saveOne(tx, session, input, byId.get(input.paperQuestionId)));
        }
        return out;
      },
      { timeout: 30_000 },
    );
  }

  // ── heartbeat and security events ─────────────────────────────────────────

  async heartbeat(sessionId: bigint) {
    const session = await this.load(sessionId);
    const clock = async () => ({
      ...(await this.clockFor(sessionId)),
      securityEventCount: session.securityEventCount,
    });
    if (session.status === 'IN_PROGRESS') {
      await this.prisma.examSession.update({
        where: { id: sessionId },
        data: { lastHeartbeatAt: new Date() },
      });
    }
    return clock();
  }

  /**
   * Evidence for a human, never a verdict. Nothing here ends or penalizes a
   * session. The volume is capped so a hostile or buggy client cannot flood the
   * table, and severity is assigned by the server.
   */
  async recordEvent(sessionId: bigint, input: ClientSecurityEventInput): Promise<void> {
    const session = await this.load(sessionId);
    if (session.status !== 'IN_PROGRESS') return;
    if (session.securityEventCount >= MAX_EVENTS_PER_SESSION) return;

    let details: Prisma.InputJsonValue = {};
    if (input.details && JSON.stringify(input.details).length <= MAX_EVENT_DETAILS_BYTES) {
      details = input.details as Prisma.InputJsonValue;
    }

    await this.prisma.$transaction([
      this.prisma.securityEvent.create({
        data: {
          sessionId,
          studentId: session.studentId,
          examId: session.examId,
          type: input.type,
          // A docked-window size check is a guess with many innocent causes (zoom,
          // toolbars), so it never raises more than an informational note. A
          // keyboard shortcut for the developer tools is a deliberate act.
          severity:
            input.type === 'DEVTOOLS' && input.details?.heuristic === true
              ? 'INFO'
              : (EVENT_SEVERITY[input.type] ?? 'INFO'),
          details,
          clientTs: input.clientTs ?? null,
        },
      }),
      this.prisma.examSession.update({
        where: { id: sessionId },
        data: { securityEventCount: { increment: 1 } },
      }),
    ]);
  }

  // ── submit, summary, finalize ─────────────────────────────────────────────

  /**
   * Closes a session and scores it in one transaction. Returns false if it was
   * already closed, so submit and auto-submit can race harmlessly.
   */
  async finalizeInTx(
    tx: Prisma.TransactionClient,
    sessionId: bigint,
    status: 'SUBMITTED' | 'AUTO_SUBMITTED' | 'TERMINATED',
    /** The invigilator, when someone other than the student closed it. */
    by?: bigint,
  ): Promise<boolean> {
    await tx.$queryRaw`SELECT id FROM exam_sessions WHERE id = ${sessionId} FOR UPDATE`;
    const session = await tx.examSession.findUniqueOrThrow({ where: { id: sessionId } });
    if (session.status !== 'IN_PROGRESS') return false;

    const end = ExamSessionService.effectiveEnd(session);
    const now = new Date();
    await tx.examSession.update({
      where: { id: sessionId },
      data: {
        status,
        // Time ran out: the submission is stamped at the deadline, not at whenever
        // the sweeper noticed, so time-taken is honest.
        submittedAt: status === 'AUTO_SUBMITTED' ? end : now,
        ...(by === undefined ? {} : { submittedById: by }),
      },
    });
    await this.evaluation.evaluate(tx, sessionId);
    return true;
  }

  async submit(sessionId: bigint): Promise<SessionSummary> {
    await this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM exam_sessions WHERE id = ${sessionId} FOR UPDATE`;
        const session = await tx.examSession.findUniqueOrThrow({ where: { id: sessionId } });
        if (session.status !== 'IN_PROGRESS') return; // idempotent: a second call changes nothing
        const expired = ExamSessionService.effectiveEnd(session).getTime() <= Date.now();
        await this.finalizeInTx(tx, sessionId, expired ? 'AUTO_SUBMITTED' : 'SUBMITTED');
      },
      { timeout: 30_000 },
    );
    return this.summary(sessionId);
  }

  async summary(sessionId: bigint): Promise<SessionSummary> {
    let session = await this.prisma.examSession.findUniqueOrThrow({
      where: { id: sessionId },
      include: { exam: true, result: true },
    });
    if (await this.settleIfExpired(session)) {
      session = await this.prisma.examSession.findUniqueOrThrow({
        where: { id: sessionId },
        include: { exam: true, result: true },
      });
    }

    const responses = await this.prisma.studentResponse.groupBy({
      by: ['state'],
      where: { sessionId },
      _count: { _all: true },
    });
    const n = (...states: string[]) =>
      responses.filter((r) => states.includes(r.state)).reduce((a, r) => a + r._count._all, 0);

    const summary: SessionSummary = {
      status: session.status as SessionStatusValue,
      submittedAt: session.submittedAt?.toISOString() ?? null,
      total: responses.reduce((a, r) => a + r._count._all, 0),
      answered: n('ANSWERED', 'ANSWERED_MARKED'),
      notAnswered: n('NOT_ANSWERED', 'MARKED'),
      marked: n('MARKED', 'ANSWERED_MARKED'),
      notVisited: n('NOT_VISITED'),
    };

    // The score is withheld until the exam's release rule says it is the student's.
    if (
      session.result &&
      session.status !== 'TERMINATED' &&
      ExamSessionService.resultsReleased(session.exam)
    ) {
      summary.result = {
        marksObtained: Number(session.result.marksObtained),
        maxMarks: Number(session.result.maxMarks),
        percentage: Number(session.result.percentage),
        passed: session.result.passed,
        ...(session.exam.status === 'CLOSED'
          ? {
              rank: session.result.rank,
              percentile:
                session.result.percentile === null ? null : Number(session.result.percentile),
            }
          : {}),
      };
    }
    return summary;
  }

  static resultsReleased(
    exam: { resultVisibility: string; resultsPublishedAt: Date | null; windowEnd: Date },
    now = new Date(),
  ): boolean {
    switch (exam.resultVisibility) {
      case 'IMMEDIATE':
        return true;
      case 'AFTER_WINDOW':
        return now >= exam.windowEnd;
      case 'MANUAL':
        return exam.resultsPublishedAt !== null;
      default:
        return false;
    }
  }

  // ── sweep ─────────────────────────────────────────────────────────────────

  /** Closes every session whose time is up. Safe to run on any schedule and concurrently. */
  async autoSubmitExpired(): Promise<number> {
    const candidates = await this.prisma.examSession.findMany({
      where: { status: 'IN_PROGRESS', endsAt: { lte: new Date() } },
      select: { id: true, endsAt: true, extraTimeMinutes: true },
    });

    let closed = 0;
    for (const c of candidates) {
      if (ExamSessionService.effectiveEnd(c).getTime() > Date.now()) continue;
      try {
        const did = await this.prisma.$transaction(
          (tx) => this.finalizeInTx(tx, c.id, 'AUTO_SUBMITTED'),
          { timeout: 30_000 },
        );
        if (did) closed++;
      } catch {
        // One bad session must not stop the rest; it will be retried next sweep.
      }
    }
    return closed;
  }

  /** PUBLISHED to LIVE when the window opens, LIVE to CLOSED once it has ended and nobody is still sitting. */
  async advanceExamLifecycle(): Promise<void> {
    const now = new Date();
    const opening = await this.prisma.exam.findMany({
      where: { status: 'PUBLISHED', windowStart: { lte: now } },
      select: { id: true },
    });
    for (const e of opening) {
      // Backup first, then open: this is the clean point to roll back to.
      await this.preExamBackup(e.id);
      await this.prisma.exam.updateMany({
        where: { id: e.id, status: 'PUBLISHED' },
        data: { status: 'LIVE' },
      });
    }
    const ended = await this.prisma.exam.findMany({
      where: { status: 'LIVE', windowEnd: { lte: now } },
      select: { id: true },
    });
    for (const e of ended) {
      const sitting = await this.prisma.examSession.count({
        where: { examId: e.id, status: 'IN_PROGRESS' },
      });
      if (sitting === 0) {
        const closed = await this.prisma.exam.updateMany({
          where: { id: e.id, status: 'LIVE' },
          data: { status: 'CLOSED' },
        });
        // Standings are final once everyone has finished.
        if (closed.count > 0) await this.ranking.recompute(e.id);
      }
    }
  }
}

import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ERROR_CODES, type AuthenticatedUser, type ListResultsInput } from '@exam/shared';

import { PrismaService } from '../../database/prisma.service';
import { AppException } from '../../common/errors/app-exception';
import { paginate, skipTake } from '../../common/pagination';
import { EvaluationService } from '../exam-session/evaluation.service';
import { ExamSessionService } from '../exam-session/exam-session.service';
import { ScopeService } from '../rbac/scope.service';

const round2 = (n: number): number => Math.round(n * 100) / 100;

const ROW_SELECT = {
  id: true,
  sessionId: true,
  correctCount: true,
  incorrectCount: true,
  unansweredCount: true,
  marksObtained: true,
  maxMarks: true,
  percentage: true,
  passed: true,
  rank: true,
  percentile: true,
  timeTakenSec: true,
  evaluatorVersion: true,
  adjustmentMarks: true,
  revision: true,
  student: {
    select: {
      id: true,
      studentCode: true,
      rollNo: true,
      batch: { select: { id: true, name: true } },
      user: { select: { fullName: true } },
    },
  },
  session: { select: { attemptNo: true, status: true, submittedAt: true } },
} satisfies Prisma.ExamResultSelect;

@Injectable()
export class ResultsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly evaluation: EvaluationService,
  ) {}

  // ── staff and admin ──────────────────────────────────────────────────────

  /**
   * Staff see an exam's results if they created it; otherwise only the students
   * in batches they supervise (docs/03 invariant 4). Admin sees everything.
   */
  private async visibleStudents(
    user: AuthenticatedUser,
    examId: bigint,
  ): Promise<Prisma.ExamResultWhereInput> {
    if (user.role === 'ADMIN') return {};
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      select: { createdById: true },
    });
    if (exam?.createdById === BigInt(user.id)) return {};
    const batchIds = await this.scope.assignedBatchIds(BigInt(user.id));
    return { student: { batchId: { in: batchIds } } };
  }

  /**
   * ScopeGuard confirms a staff member can reach the exam; this narrows it to the
   * student, because an exam can span batches and a supervisor only answers for
   * their own (invariant 4). Admin and the exam's creator see every session.
   */
  async assertSessionVisible(user: AuthenticatedUser, sessionId: bigint): Promise<void> {
    if (user.role === 'ADMIN') return;
    const session = await this.prisma.examSession.findUnique({
      where: { id: sessionId },
      select: { exam: { select: { createdById: true } }, student: { select: { batchId: true } } },
    });
    if (!session) throw AppException.notFound('Session not found.');
    if (session.exam.createdById === BigInt(user.id)) return;
    const mine = await this.scope.assignedBatchIds(BigInt(user.id));
    if (!session.student.batchId || !mine.includes(session.student.batchId)) {
      throw AppException.forbidden();
    }
  }

  async listForExam(user: AuthenticatedUser, examId: bigint, query: ListResultsInput) {
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      select: {
        id: true,
        name: true,
        status: true,
        resultVisibility: true,
        resultsPublishedAt: true,
        windowEnd: true,
        totalMarks: true,
        passMarks: true,
      },
    });
    if (!exam) throw AppException.notFound('Exam not found.');

    const where: Prisma.ExamResultWhereInput = {
      AND: [
        { examId },
        await this.visibleStudents(user, examId),
        query.batchId ? { student: { batchId: query.batchId } } : {},
        query.q
          ? {
              OR: [
                { student: { studentCode: { contains: query.q, mode: 'insensitive' } } },
                { student: { user: { fullName: { contains: query.q, mode: 'insensitive' } } } },
              ],
            }
          : {},
      ],
    };

    const orderBy: Prisma.ExamResultOrderByWithRelationInput[] =
      query.sort === 'name'
        ? [{ student: { user: { fullName: 'asc' } } }]
        : query.sort === 'marks'
          ? [{ marksObtained: 'desc' }]
          : [{ rank: { sort: 'asc', nulls: 'last' } }, { marksObtained: 'desc' }];

    const [rows, total, stats] = await Promise.all([
      this.prisma.examResult.findMany({ where, select: ROW_SELECT, orderBy, ...skipTake(query) }),
      this.prisma.examResult.count({ where }),
      this.statistics(where),
    ]);

    return {
      exam: {
        ...exam,
        released: ExamSessionService.resultsReleased(exam),
        totalMarks: Number(exam.totalMarks),
        passMarks: Number(exam.passMarks),
      },
      stats,
      ...paginate(
        rows.map((r) => ({
          ...r,
          marksObtained: Number(r.marksObtained),
          maxMarks: Number(r.maxMarks),
          percentage: Number(r.percentage),
          percentile: r.percentile === null ? null : Number(r.percentile),
          adjustmentMarks: Number(r.adjustmentMarks),
        })),
        total,
        query,
      ),
    };
  }

  /**
   * Summary statistics over the counted attempts (those with a rank), within the
   * rows the caller may see, so a staff member's numbers describe their own
   * students and not the whole exam.
   */
  private async statistics(where: Prisma.ExamResultWhereInput) {
    const counted: Prisma.ExamResultWhereInput = { AND: [where, { rank: { not: null } }] };
    const rows = await this.prisma.examResult.findMany({
      where: counted,
      select: { id: true, marksObtained: true, percentage: true, passed: true },
    });
    const n = rows.length;
    if (n === 0) {
      return {
        attempted: 0,
        passed: 0,
        average: 0,
        highest: 0,
        lowest: 0,
        median: 0,
        distribution: new Array<number>(10).fill(0),
        subjects: [],
      };
    }

    const marks = rows.map((r) => Number(r.marksObtained)).sort((a, b) => a - b);
    const mid = Math.floor(n / 2);
    const median = n % 2 ? marks[mid]! : (marks[mid - 1]! + marks[mid]!) / 2;

    // Ten ten-percent bands. A score below zero or above full marks lands in the end bands.
    const distribution = new Array<number>(10).fill(0);
    for (const r of rows) {
      const band = Math.min(9, Math.max(0, Math.floor(Number(r.percentage) / 10)));
      distribution[band]!++;
    }

    const breakdown = await this.prisma.resultSubjectBreakdown.groupBy({
      by: ['subjectId'],
      where: { resultId: { in: rows.map((r) => r.id) } },
      _avg: { marksObtained: true },
      _sum: { maxMarks: true },
      _count: { _all: true },
    });
    const subjects = await this.prisma.subject.findMany({
      where: { id: { in: breakdown.map((b) => b.subjectId) } },
      select: { id: true, code: true, name: true },
    });
    const byId = new Map(subjects.map((s) => [s.id, s]));

    return {
      attempted: n,
      passed: rows.filter((r) => r.passed).length,
      average: round2(marks.reduce((a, b) => a + b, 0) / n),
      highest: marks[n - 1]!,
      lowest: marks[0]!,
      median: round2(median),
      distribution,
      subjects: breakdown.map((b) => ({
        subjectId: b.subjectId,
        code: byId.get(b.subjectId)?.code ?? '',
        name: byId.get(b.subjectId)?.name ?? '',
        averageMarks: round2(Number(b._avg.marksObtained ?? 0)),
        maxMarks: round2(Number(b._sum.maxMarks ?? 0) / b._count._all),
      })),
    };
  }

  /** One result with its breakdown, history and, for staff, every question's outcome. */
  async detail(sessionId: bigint) {
    const result = await this.prisma.examResult.findUnique({
      where: { sessionId },
      select: {
        ...ROW_SELECT,
        examId: true,
        exam: { select: { name: true, status: true, passMarks: true } },
        breakdown: { include: { subject: { select: { code: true, name: true } } } },
        history: {
          orderBy: { id: 'desc' },
          include: { changedBy: { select: { fullName: true } } },
        },
      },
    });
    if (!result) throw AppException.notFound('No result for that session yet.');

    const questions = await this.fullReview(sessionId);

    return {
      ...result,
      marksObtained: Number(result.marksObtained),
      maxMarks: Number(result.maxMarks),
      percentage: Number(result.percentage),
      percentile: result.percentile === null ? null : Number(result.percentile),
      adjustmentMarks: Number(result.adjustmentMarks),
      exam: { ...result.exam, passMarks: Number(result.exam.passMarks) },
      breakdown: result.breakdown.map((b) => ({
        subject: b.subject,
        correctCount: b.correctCount,
        incorrectCount: b.incorrectCount,
        unansweredCount: b.unansweredCount,
        marksObtained: Number(b.marksObtained),
        maxMarks: Number(b.maxMarks),
      })),
      history: result.history.map((h) => ({
        id: h.id.toString(),
        kind: h.kind,
        reason: h.reason,
        marksBefore: Number(h.marksBefore),
        marksAfter: Number(h.marksAfter),
        evaluatorVersion: h.evaluatorVersion,
        changedBy: h.changedBy.fullName,
        createdAt: h.createdAt,
      })),
      questions,
    };
  }

  /**
   * Answer-by-answer review with the answer key. This is the one place the key
   * leaves the server, and it does no authorization of its own: staff and admin
   * routes call it after their guards, and a student can only reach it through
   * `studentReview`, which checks release and show_correct_answers first.
   */
  async fullReview(sessionId: bigint) {
    const exists = await this.prisma.examSession.findUnique({
      where: { id: sessionId },
      select: { id: true },
    });
    if (!exists) throw AppException.notFound('Session not found.');

    return this.prisma.$transaction(async (tx) => {
      const { items } = await this.evaluation.scoreSession(tx, sessionId);
      return items.map((i) => {
        const byId = new Map(i.snap.options.map((o) => [o.id, o]));
        const order = i.pq.optionOrder.map((o) => o.toString());
        return {
          position: i.pq.position,
          subject: i.snap.subject.code,
          type: i.snap.type,
          body: i.snap.body,
          imagePath: i.snap.imagePath,
          explanation: i.snap.explanation,
          marks: Number(i.pq.marks),
          negativeMarks: Number(i.pq.negativeMarks),
          outcome: i.result.outcome,
          score: i.result.score,
          keyCorrected: i.corrected,
          options: order.map((id) => ({
            id,
            body: byId.get(id)!.body,
            imagePath: byId.get(id)!.imagePath,
            correct: i.key.includes(id),
            selected: i.selected.includes(id),
          })),
        };
      });
    });
  }

  // ── students ─────────────────────────────────────────────────────────────

  private async ownReleasedSession(user: AuthenticatedUser, sessionId: bigint) {
    const studentId = await this.studentId(user);
    const session = await this.prisma.examSession.findUnique({
      where: { id: sessionId },
      include: { exam: true, result: true },
    });
    // Ownership was checked by ScopeGuard; this repeats it because it is cheap
    // and this is the path that carries scores and answer keys.
    if (!session || session.studentId !== studentId) throw AppException.forbidden();

    // An exam ended by an invigilator has no result to show the student.
    if (
      !session.result ||
      session.status === 'TERMINATED' ||
      !ExamSessionService.resultsReleased(session.exam)
    ) {
      // Deliberately generic: no score, no hint about the key, no count.
      throw new AppException(
        ERROR_CODES.FORBIDDEN,
        'Results for this exam have not been released.',
        HttpStatus.FORBIDDEN,
      );
    }
    return { session, result: session.result };
  }

  private async studentId(user: AuthenticatedUser): Promise<bigint> {
    const s = await this.prisma.student.findUnique({
      where: { userId: BigInt(user.id) },
      select: { id: true },
    });
    if (!s) throw AppException.forbidden();
    return s.id;
  }

  /** The student's released results, newest first. Nothing unreleased is listed. */
  async studentList(user: AuthenticatedUser) {
    const studentId = await this.studentId(user);
    const rows = await this.prisma.examResult.findMany({
      where: { studentId },
      include: { exam: true, session: { select: { id: true, attemptNo: true, status: true } } },
      orderBy: { evaluatedAt: 'desc' },
    });
    return rows
      .filter(
        (r) => r.session.status !== 'TERMINATED' && ExamSessionService.resultsReleased(r.exam),
      )
      .map((r) => ({
        sessionId: r.sessionId.toString(),
        examName: r.exam.name,
        attemptNo: r.session.attemptNo,
        marksObtained: Number(r.marksObtained),
        maxMarks: Number(r.maxMarks),
        percentage: Number(r.percentage),
        passed: r.passed,
        reviewAvailable: r.exam.showCorrectAnswers,
      }));
  }

  async studentDetail(user: AuthenticatedUser, sessionId: bigint) {
    const { session, result } = await this.ownReleasedSession(user, sessionId);
    const breakdown = await this.prisma.resultSubjectBreakdown.findMany({
      where: { resultId: result.id },
      include: { subject: { select: { code: true, name: true } } },
    });
    // Rank is only meaningful once the exam has closed and standings are final.
    const final = session.exam.status === 'CLOSED';

    return {
      sessionId: session.id.toString(),
      examId: session.examId.toString(),
      examName: session.exam.name,
      attemptNo: session.attemptNo,
      correctCount: result.correctCount,
      incorrectCount: result.incorrectCount,
      unansweredCount: result.unansweredCount,
      marksObtained: Number(result.marksObtained),
      maxMarks: Number(result.maxMarks),
      percentage: Number(result.percentage),
      passed: result.passed,
      leaderboardAvailable: final && session.exam.showLeaderboard,
      rank: final ? result.rank : null,
      percentile: final && result.percentile !== null ? Number(result.percentile) : null,
      timeTakenSec: result.timeTakenSec,
      reviewAvailable: session.exam.showCorrectAnswers,
      breakdown: breakdown.map((b) => ({
        subject: b.subject,
        correctCount: b.correctCount,
        incorrectCount: b.incorrectCount,
        unansweredCount: b.unansweredCount,
        marksObtained: Number(b.marksObtained),
        maxMarks: Number(b.maxMarks),
      })),
    };
  }

  /**
   * The answer-by-answer review a student may see. Two gates, both checked
   * before a single key byte is read: results must be released, and the exam
   * must have `show_correct_answers` on. Either failing is a 403 whose body
   * carries nothing about the paper.
   */
  async studentReview(user: AuthenticatedUser, sessionId: bigint) {
    const { session } = await this.ownReleasedSession(user, sessionId);
    if (!session.exam.showCorrectAnswers) {
      throw new AppException(
        ERROR_CODES.FORBIDDEN,
        'Answer review is not available for this exam.',
        HttpStatus.FORBIDDEN,
      );
    }
    return this.fullReview(sessionId);
  }

  // ── export ───────────────────────────────────────────────────────────────

  /** The results the caller may see, best-ranked first. Shared by the CSV and background exports. */
  async exportRows(user: AuthenticatedUser, examId: bigint) {
    return this.prisma.examResult.findMany({
      where: { AND: [{ examId }, await this.visibleStudents(user, examId)] },
      select: ROW_SELECT,
      orderBy: [{ rank: { sort: 'asc', nulls: 'last' } }, { marksObtained: 'desc' }],
    });
  }

  /** CSV of the results the caller may see. Cells are escaped, and formulas neutralized. */
  async exportCsv(user: AuthenticatedUser, examId: bigint): Promise<string> {
    const rows = await this.exportRows(user, examId);

    // A cell starting with = + - @ is read as a formula by spreadsheet software.
    // Names are typed by humans, so they are prefixed rather than trusted.
    const cell = (v: unknown): string => {
      let s = v === null || v === undefined ? '' : String(v);
      if (/^[=+\-@\t\r]/.test(s) && typeof v === 'string') s = `'${s}`;
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };

    const header = [
      'Rank',
      'Percentile',
      'Student ID',
      'Name',
      'Roll no',
      'Batch',
      'Attempt',
      'Correct',
      'Wrong',
      'Unanswered',
      'Marks',
      'Max marks',
      'Percentage',
      'Result',
      'Time (s)',
    ];
    const lines = rows.map((r) =>
      [
        r.rank,
        r.percentile === null ? '' : Number(r.percentile),
        r.student.studentCode,
        r.student.user.fullName,
        r.student.rollNo,
        r.student.batch?.name,
        r.session.attemptNo,
        r.correctCount,
        r.incorrectCount,
        r.unansweredCount,
        Number(r.marksObtained),
        Number(r.maxMarks),
        Number(r.percentage),
        r.passed ? 'PASS' : 'FAIL',
        r.timeTakenSec,
      ]
        .map(cell)
        .join(','),
    );
    return [header.join(','), ...lines].join('\r\n') + '\r\n';
  }
}

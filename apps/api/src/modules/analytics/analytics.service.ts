import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ERROR_CODES, type AuthenticatedUser } from '@exam/shared';

import { AppException } from '../../common/errors/app-exception';
import { PrismaService } from '../../database/prisma.service';
import { ExamSessionService } from '../exam-session/exam-session.service';
import { ScopeService } from '../rbac/scope.service';
import {
  batchesSql,
  difficultySql,
  leaderboardSql,
  optionsSql,
  overviewSql,
  questionsSql,
  scoreBandsSql,
  subjectsSql,
  timeBandsSql,
  type LeaderboardRow,
  type OverviewRow,
  type QuestionRow,
} from './analytics.queries';

const round2 = (n: number | null): number | null => (n === null ? null : Math.round(n * 100) / 100);
const bands = (rows: { band: number; n: number }[]): number[] => {
  const out = new Array<number>(10).fill(0);
  for (const r of rows) out[r.band] = r.n;
  return out;
};

export interface ExamAnalytics {
  exam: {
    id: string;
    name: string;
    status: string;
    totalMarks: number;
    passMarks: number;
    durationMinutes: number;
  };
  participation: {
    eligible: number;
    started: number;
    completed: number;
    terminated: number;
    notStarted: number;
    participationPct: number | null;
  };
  scores: {
    mean: number | null;
    median: number | null;
    stddev: number | null;
    min: number | null;
    max: number | null;
    passed: number;
    passPct: number | null;
    avgPercentage: number | null;
    bands: number[];
  };
  time: { avgSec: number | null; medianSec: number | null; durationSec: number; bands: number[] };
  subjects: {
    subjectId: number;
    code: string;
    name: string;
    avgMarks: number;
    maxMarks: number;
    avgPercentage: number | null;
  }[];
  batches: {
    batchId: number;
    name: string;
    n: number;
    mean: number;
    avgPercentage: number;
    passed: number;
  }[];
  difficulty: {
    difficulty: string;
    shown: number;
    correct: number;
    partial: number;
    wrong: number;
    unanswered: number;
    accuracy: number | null;
  }[];
}

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
  ) {}

  /** Everyone for an Admin or the exam's creator; otherwise only the batches supervised. */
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

  // ── one exam ─────────────────────────────────────────────────────────────

  async exam(examId: bigint, batchIds: number[] | null): Promise<ExamAnalytics> {
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      select: {
        id: true,
        name: true,
        status: true,
        totalMarks: true,
        passMarks: true,
        durationMinutes: true,
      },
    });
    if (!exam) throw AppException.notFound('Exam not found.');

    const [[o], scoreBands, timeBands, subjects, batches, difficulty] = await Promise.all([
      this.prisma.$queryRaw<OverviewRow[]>(overviewSql(examId, batchIds)),
      this.prisma.$queryRaw<{ band: number; n: number }[]>(scoreBandsSql(examId, batchIds)),
      this.prisma.$queryRaw<{ band: number; n: number }[]>(timeBandsSql(examId, batchIds)),
      this.prisma.$queryRaw<
        {
          subject_id: number;
          code: string;
          name: string;
          avg_marks: number;
          max_marks: number;
          avg_percentage: number | null;
        }[]
      >(subjectsSql(examId, batchIds)),
      this.prisma.$queryRaw<
        {
          batch_id: number;
          name: string;
          n: number;
          mean: number;
          avg_percentage: number;
          passed: number;
        }[]
      >(batchesSql(examId, batchIds)),
      this.prisma.$queryRaw<
        {
          difficulty: string;
          shown: number;
          correct: number;
          partial: number;
          wrong: number;
          unanswered: number;
        }[]
      >(difficultySql(examId, batchIds)),
    ]);
    const r = o!;

    return {
      exam: {
        id: exam.id.toString(),
        name: exam.name,
        status: exam.status,
        totalMarks: Number(exam.totalMarks),
        passMarks: Number(exam.passMarks),
        durationMinutes: exam.durationMinutes,
      },
      participation: {
        eligible: r.eligible,
        started: r.started,
        completed: r.completed,
        terminated: r.terminated,
        notStarted: r.eligible - r.started,
        participationPct: r.eligible ? round2((r.started / r.eligible) * 100) : null,
      },
      scores: {
        mean: round2(r.mean),
        median: round2(r.median),
        stddev: round2(r.stddev),
        min: round2(r.min),
        max: round2(r.max),
        passed: r.passed,
        passPct: r.completed ? round2((r.passed / r.completed) * 100) : null,
        avgPercentage: round2(r.avg_percentage),
        bands: bands(scoreBands),
      },
      time: {
        avgSec: round2(r.avg_time_sec),
        medianSec: round2(r.median_time_sec),
        durationSec: r.duration_sec,
        bands: bands(timeBands),
      },
      subjects: subjects.map((s) => ({
        subjectId: s.subject_id,
        code: s.code,
        name: s.name,
        avgMarks: round2(s.avg_marks)!,
        maxMarks: round2(s.max_marks)!,
        avgPercentage: round2(s.avg_percentage),
      })),
      batches: batches.map((b) => ({
        batchId: b.batch_id,
        name: b.name,
        n: b.n,
        mean: round2(b.mean)!,
        avgPercentage: round2(b.avg_percentage)!,
        passed: b.passed,
      })),
      difficulty: difficulty.map((d) => ({
        ...d,
        accuracy: d.shown ? round2((d.correct / d.shown) * 100) : null,
      })),
    };
  }

  // ── question by question ─────────────────────────────────────────────────

  /**
   * Accuracy per question, and for each option how many students chose it, so a
   * distractor nobody picks or a "wrong" option that most strong students chose
   * stands out. The question and option text is the frozen paper's, and "correct"
   * is judged against the current key, corrections included.
   */
  async questions(examId: bigint, batchIds: number[] | null) {
    const [rows, optionRows, overrides, snapshots] = await Promise.all([
      this.prisma.$queryRaw<QuestionRow[]>(questionsSql(examId, batchIds)),
      this.prisma.$queryRaw<
        { question_id: bigint; option_id: bigint; chosen: number; is_key: boolean }[]
      >(optionsSql(examId, batchIds)),
      this.prisma.examKeyOverride.findMany({ where: { examId } }),
      this.prisma.examPaperQuestion.findMany({
        where: { paper: { examId } },
        distinct: ['questionId'],
        select: { questionId: true, position: true, snapshot: true },
      }),
    ]);

    const overrideKey = new Map(
      overrides.map((o) => [o.questionId.toString(), new Set(o.correctOptionIds.map(String))]),
    );
    const snapOf = new Map(
      snapshots.map((s) => [
        s.questionId.toString(),
        s.snapshot as unknown as {
          body: string;
          type: string;
          subject: { code: string };
          options: { id: string; body: string; isCorrect: boolean }[];
          correctOptionIds: string[];
        },
      ]),
    );
    const chosen = new Map<string, number>();
    for (const o of optionRows) chosen.set(`${o.question_id}:${o.option_id}`, o.chosen);

    return rows.map((q) => {
      const qid = q.question_id.toString();
      const snap = snapOf.get(qid);
      const key = overrideKey.get(qid) ?? new Set(snap?.correctOptionIds ?? []);
      return {
        questionId: qid,
        subject: q.subject_code,
        difficulty: q.difficulty,
        body: snap?.body ?? '',
        type: snap?.type ?? '',
        shown: q.shown,
        correct: q.correct,
        partial: q.partial,
        wrong: q.wrong,
        unanswered: q.unanswered,
        accuracy: q.shown ? round2((q.correct / q.shown) * 100) : null,
        avgTimeSec: round2(q.avg_time_sec),
        discrimination: round2(q.discrimination),
        keyCorrected: overrideKey.has(qid),
        options: (snap?.options ?? []).map((o) => {
          const n = chosen.get(`${qid}:${o.id}`) ?? 0;
          return {
            optionId: o.id,
            body: o.body,
            isKey: key.has(o.id),
            chosen: n,
            share: q.shown ? round2((n / q.shown) * 100) : null,
          };
        }),
      };
    });
  }

  // ── leaderboard ──────────────────────────────────────────────────────────

  async leaderboard(examId: bigint, batchIds: number[] | null, limit: number) {
    const rows = await this.prisma.$queryRaw<LeaderboardRow[]>(
      leaderboardSql(examId, batchIds, limit),
    );
    return rows.map((r) => ({
      rank: r.rank,
      studentId: r.student_id.toString(),
      studentCode: r.student_code,
      name: r.name,
      batch: r.batch,
      marks: r.marks,
      maxMarks: r.max_marks,
      percentage: r.percentage,
    }));
  }

  /**
   * A student's view of the leaderboard: only if the examiner switched it on for
   * this exam, only once results are released, and only for an exam the student
   * sat. Their own position is included even when it is outside the top.
   */
  async studentLeaderboard(user: AuthenticatedUser, examId: bigint, limit: number) {
    const student = await this.prisma.student.findUnique({
      where: { userId: BigInt(user.id) },
      select: { id: true },
    });
    if (!student) throw AppException.forbidden();

    const exam = await this.prisma.exam.findUnique({ where: { id: examId } });
    const sat = exam
      ? await this.prisma.examResult.count({
          where: { examId, studentId: student.id, session: { status: { not: 'TERMINATED' } } },
        })
      : 0;
    // One refusal for every reason, so the response says nothing about the exam.
    if (!exam || sat === 0 || !exam.showLeaderboard || !ExamSessionService.resultsReleased(exam)) {
      throw new AppException(
        ERROR_CODES.FORBIDDEN,
        'The leaderboard is not available for this exam.',
        HttpStatus.FORBIDDEN,
      );
    }
    // Standings are final only once the exam has closed.
    if (exam.status !== 'CLOSED') {
      throw new AppException(
        ERROR_CODES.FORBIDDEN,
        'The leaderboard appears when the exam has closed.',
        HttpStatus.FORBIDDEN,
      );
    }

    const all = await this.leaderboard(examId, null, 100_000);
    const mine = all.find((r) => r.studentId === student.id.toString()) ?? null;
    return {
      top: all.slice(0, limit).map((r) => ({
        rank: r.rank,
        name: r.name,
        batch: r.batch,
        marks: r.marks,
        maxMarks: r.maxMarks,
        percentage: r.percentage,
        isMe: r.studentId === student.id.toString(),
      })),
      me: mine && {
        rank: mine.rank,
        marks: mine.marks,
        maxMarks: mine.maxMarks,
        percentage: mine.percentage,
      },
      counted: all.length,
    };
  }

  // ── across exams ─────────────────────────────────────────────────────────

  /** The dashboard numbers: how much there is, and how recent exams went. */
  async overview(user: AuthenticatedUser) {
    const admin = user.role === 'ADMIN';
    const batchIds = admin ? null : await this.scope.assignedBatchIds(BigInt(user.id));

    const examVisibility: Prisma.ExamWhereInput = admin
      ? {}
      : {
          OR: [
            { createdById: BigInt(user.id) },
            { eligibleStudents: { some: { student: { batchId: { in: batchIds ?? [] } } } } },
          ],
        };

    const [byStatus, students, questions, sitting, recent] = await Promise.all([
      this.prisma.exam.groupBy({ by: ['status'], where: examVisibility, _count: { _all: true } }),
      this.prisma.student.count({
        where: admin
          ? { user: { deletedAt: null, status: 'ACTIVE' } }
          : { batchId: { in: batchIds ?? [] }, user: { deletedAt: null, status: 'ACTIVE' } },
      }),
      this.prisma.question.groupBy({
        by: ['status'],
        where: { deletedAt: null },
        _count: { _all: true },
      }),
      this.prisma.examSession.count({
        where: { status: 'IN_PROGRESS', exam: examVisibility },
      }),
      this.prisma.exam.findMany({
        where: { AND: [examVisibility, { status: { in: ['LIVE', 'CLOSED'] } }] },
        orderBy: { windowStart: 'desc' },
        take: 10,
        select: { id: true, name: true, windowStart: true, createdById: true },
      }),
    ]);

    // Oldest first, so the trend reads left to right.
    const trend = await Promise.all(
      recent.reverse().map(async (e) => {
        const restrict = admin || e.createdById === BigInt(user.id) ? null : batchIds;
        const [o] = await this.prisma.$queryRaw<OverviewRow[]>(overviewSql(e.id, restrict));
        return {
          examId: e.id.toString(),
          name: e.name,
          date: e.windowStart,
          eligible: o!.eligible,
          completed: o!.completed,
          avgPercentage: round2(o!.avg_percentage),
          passPct: o!.completed ? round2((o!.passed / o!.completed) * 100) : null,
        };
      }),
    );

    return {
      exams: Object.fromEntries(byStatus.map((s) => [s.status, s._count._all])),
      students,
      questions: Object.fromEntries(questions.map((q) => [q.status, q._count._all])),
      sittingNow: sitting,
      trend,
    };
  }

  /**
   * A student's own progress, from results released to them only: each exam's
   * score, and which subjects they are strong or weak in across exams. For an
   * exam sat more than once only the best attempt counts, as everywhere else.
   */
  async mine(user: AuthenticatedUser) {
    const student = await this.prisma.student.findUnique({
      where: { userId: BigInt(user.id) },
      select: { id: true },
    });
    if (!student) throw AppException.forbidden();

    // The same rule as ExamSessionService.resultsReleased, expressed in SQL.
    const released = Prisma.sql`(
      e.result_visibility = 'IMMEDIATE'
      OR (e.result_visibility = 'AFTER_WINDOW' AND now() >= e.window_end)
      OR (e.result_visibility = 'MANUAL' AND e.results_published_at IS NOT NULL)
    )`;
    const mineBest = Prisma.sql`
      mine AS (
        SELECT DISTINCT ON (r.exam_id)
          r.id AS result_id, r.exam_id, r.marks_obtained, r.max_marks, r.percentage, r.passed,
          r.time_taken_sec, e.name, e.window_start, e.status
        FROM exam_results r
        JOIN exam_sessions s ON s.id = r.session_id
        JOIN exams e ON e.id = r.exam_id
        WHERE r.student_id = ${student.id} AND s.status <> 'TERMINATED' AND ${released}
        ORDER BY r.exam_id, r.marks_obtained DESC, s.attempt_no ASC
      )`;

    const [history, subjects] = await Promise.all([
      this.prisma.$queryRaw<
        {
          exam_id: bigint;
          name: string;
          window_start: Date;
          marks_obtained: number;
          max_marks: number;
          percentage: number;
          passed: boolean;
        }[]
      >(Prisma.sql`
        WITH ${mineBest}
        SELECT exam_id, name, window_start, marks_obtained::float8, max_marks::float8, percentage::float8, passed
        FROM mine ORDER BY window_start`),
      this.prisma.$queryRaw<
        { code: string; name: string; pct: number; exams: number }[]
      >(Prisma.sql`
        WITH ${mineBest}
        SELECT sub.code, sub.name,
               (sum(b.marks_obtained) / NULLIF(sum(b.max_marks), 0) * 100)::float8 AS pct,
               count(*)::int AS exams
        FROM mine
        JOIN result_subject_breakdown b ON b.result_id = mine.result_id
        JOIN subjects sub ON sub.id = b.subject_id
        GROUP BY sub.code, sub.name
        ORDER BY pct DESC`),
    ]);

    return {
      history: history.map((h) => ({
        examId: h.exam_id.toString(),
        name: h.name,
        date: h.window_start,
        marks: h.marks_obtained,
        maxMarks: h.max_marks,
        percentage: h.percentage,
        passed: h.passed,
      })),
      subjects: subjects.map((s) => ({
        code: s.code,
        name: s.name,
        percentage: round2(s.pct),
        exams: s.exams,
      })),
      average: history.length
        ? round2(history.reduce((a, h) => a + h.percentage, 0) / history.length)
        : null,
    };
  }
}

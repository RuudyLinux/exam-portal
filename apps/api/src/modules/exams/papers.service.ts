import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@prisma/client';
import {
  ERROR_CODES,
  InfeasibleBlueprintError,
  generatePaper,
  randomSeed,
  type BlueprintRule,
  type PaperItem,
  type PoolQuestion,
} from '@exam/shared';

import { AppException } from '../../common/errors/app-exception';

type Db = Prisma.TransactionClient | PrismaClient;

const QUESTION_FOR_SNAPSHOT = {
  subject: { select: { id: true, code: true, name: true } },
  options: { orderBy: { sortOrder: 'asc' } },
} satisfies Prisma.QuestionInclude;

type QuestionForSnapshot = Prisma.QuestionGetPayload<{ include: typeof QUESTION_FOR_SNAPSHOT }>;

/** What a paper keeps of a question, exactly as it was when the paper was made. */
export interface QuestionSnapshot {
  body: string;
  imagePath: string | null;
  explanation: string | null;
  type: string;
  difficulty: string;
  subject: { id: number; code: string; name: string };
  chapterId: number | null;
  topicId: number | null;
  version: number;
  options: { id: string; body: string; imagePath: string | null; isCorrect: boolean }[];
  correctOptionIds: string[];
}

export function snapshotOf(q: QuestionForSnapshot): QuestionSnapshot {
  const options = q.options.map((o) => ({
    id: o.id.toString(),
    body: o.body,
    imagePath: o.imagePath,
    isCorrect: o.isCorrect,
  }));
  return {
    body: q.body,
    imagePath: q.imagePath,
    explanation: q.explanation,
    type: q.type,
    difficulty: q.difficulty,
    subject: q.subject,
    chapterId: q.chapterId,
    topicId: q.topicId,
    version: q.version,
    options,
    correctOptionIds: options.filter((o) => o.isCorrect).map((o) => o.id),
  };
}

export interface ExamForPaper {
  id: bigint;
  defaultMarks: Prisma.Decimal;
  defaultNegativeMarks: Prisma.Decimal;
  randomizeQuestions: boolean;
  randomizeOptions: boolean;
  blueprintRules: {
    subjectId: number;
    chapterId: number | null;
    difficulty: 'EASY' | 'MEDIUM' | 'HARD' | null;
    questionCount: number;
    marksOverride: Prisma.Decimal | null;
    negativeOverride: Prisma.Decimal | null;
  }[];
}

export function toEngineRules(exam: ExamForPaper): BlueprintRule[] {
  return exam.blueprintRules.map((r) => ({
    subjectId: r.subjectId,
    chapterId: r.chapterId,
    difficulty: r.difficulty,
    questionCount: r.questionCount,
    marksOverride: r.marksOverride === null ? null : Number(r.marksOverride),
    negativeOverride: r.negativeOverride === null ? null : Number(r.negativeOverride),
  }));
}

@Injectable()
export class PapersService {
  /**
   * The questions a paper may draw from: ACTIVE and not deleted, in the given
   * subjects. Drafts and retired questions can never appear in a paper.
   */
  async loadPool(db: Db, subjectIds: number[]): Promise<PoolQuestion[]> {
    if (subjectIds.length === 0) return [];
    const rows = await db.question.findMany({
      where: { status: 'ACTIVE', deletedAt: null, subjectId: { in: subjectIds } },
      select: {
        id: true,
        subjectId: true,
        chapterId: true,
        difficulty: true,
        options: { select: { id: true }, orderBy: { sortOrder: 'asc' } },
      },
    });
    return rows.map((q) => ({
      id: q.id.toString(),
      subjectId: q.subjectId,
      chapterId: q.chapterId,
      difficulty: q.difficulty,
      optionIds: q.options.map((o) => o.id.toString()),
    }));
  }

  /** Builds a paper in memory. Throws a 409 with per-rule shortfalls if the bank cannot satisfy it. */
  async build(
    db: Db,
    exam: ExamForPaper,
    seed: bigint = randomSeed(),
  ): Promise<{ items: PaperItem[]; seed: bigint }> {
    const rules = toEngineRules(exam);
    const pool = await this.loadPool(db, [...new Set(rules.map((r) => r.subjectId))]);
    try {
      const items = generatePaper({
        rules,
        pool,
        seed,
        randomizeQuestions: exam.randomizeQuestions,
        randomizeOptions: exam.randomizeOptions,
        defaultMarks: Number(exam.defaultMarks),
        defaultNegativeMarks: Number(exam.defaultNegativeMarks),
      });
      return { items, seed };
    } catch (err) {
      if (err instanceof InfeasibleBlueprintError) {
        throw new AppException(
          ERROR_CODES.BLUEPRINT_INFEASIBLE,
          'The question bank can no longer satisfy this exam blueprint.',
          HttpStatus.CONFLICT,
          { shortfalls: err.shortfalls },
        );
      }
      throw err;
    }
  }

  async snapshots(db: Db, questionIds: string[]): Promise<Map<string, QuestionSnapshot>> {
    const rows = await db.question.findMany({
      where: { id: { in: questionIds.map((id) => BigInt(id)) } },
      include: QUESTION_FOR_SNAPSHOT,
    });
    return new Map(rows.map((q) => [q.id.toString(), snapshotOf(q)]));
  }

  /**
   * Generates and stores one student's paper, freezing every question.
   *
   * The snapshot is the point. Scoring and review read the paper, never the
   * live question, so a typo fix made after generation, or a year later, cannot
   * silently re-score or re-word a paper a student already sat. `question_id` is
   * kept beside it for analytics only, and is ON DELETE RESTRICT.
   *
   * Must run inside the caller's transaction, so a half-written paper is
   * impossible.
   */
  async materialize(
    tx: Prisma.TransactionClient,
    exam: ExamForPaper,
    studentId: bigint,
    attemptNo = 1,
    seed?: bigint,
  ) {
    const { items, seed: used } = await this.build(tx, exam, seed);
    const snaps = await this.snapshots(
      tx,
      items.map((i) => i.questionId),
    );

    const totalCents = items.reduce((n, i) => n + Math.round(i.marks * 100), 0);
    const paper = await tx.examPaper.create({
      data: {
        examId: exam.id,
        studentId,
        attemptNo,
        // Postgres BIGINT is signed; the 64-bit seed is stored two's-complement
        // and restored with BigInt.asUintN(64, ...).
        seed: BigInt.asIntN(64, used),
        totalMarks: totalCents / 100,
      },
    });

    await tx.examPaperQuestion.createMany({
      data: items.map((i) => ({
        paperId: paper.id,
        position: i.position,
        questionId: BigInt(i.questionId),
        marks: i.marks,
        negativeMarks: i.negativeMarks,
        optionOrder: i.optionOrder.map((id) => BigInt(id)),
        snapshot: snaps.get(i.questionId) as unknown as Prisma.InputJsonValue,
      })),
    });

    return { paperId: paper.id, questionCount: items.length, totalMarks: totalCents / 100 };
  }
}

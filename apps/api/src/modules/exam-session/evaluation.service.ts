import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { scoreQuestion, totalScores, type ScoreResult } from '@exam/shared';
import type { QuestionSnapshot } from '../exams/papers.service';

/**
 * Stamped on every result so a scoring change, and any re-evaluation, is traceable.
 * Bump it whenever scoring behaviour changes; re-evaluating an exam restamps it.
 * v2: answer-key corrections (exam_key_overrides) are applied.
 */
export const EVALUATOR_VERSION = 'v2';

const toHundredths = (x: number): number => Math.round(x * 100);

export interface Computed {
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  /** Scored marks before any manual adjustment. */
  rawMarks: number;
  maxMarks: number;
  timeTakenSec: number;
  breakdown: {
    subjectId: number;
    correctCount: number;
    incorrectCount: number;
    unansweredCount: number;
    marksObtained: number;
    maxMarks: number;
  }[];
}

@Injectable()
export class EvaluationService {
  /** The key a question is scored against: the paper's own, unless an admin corrected it for this exam. */
  private keyFor(
    snap: QuestionSnapshot,
    questionId: bigint,
    overrides: Map<string, string[]>,
  ): string[] {
    return overrides.get(questionId.toString()) ?? snap.correctOptionIds;
  }

  /**
   * Scores every question of a session from its frozen paper. Pure with respect to
   * the live bank: it reads the snapshot and the stored marks, never the live
   * question, so the key used is the one the student's paper was made with, plus
   * any explicit correction recorded for this exam.
   */
  async scoreSession(tx: Prisma.TransactionClient, sessionId: bigint) {
    const session = await tx.examSession.findUniqueOrThrow({
      where: { id: sessionId },
      include: {
        exam: { select: { multiCorrectPolicy: true } },
        paper: { include: { questions: { orderBy: { position: 'asc' } } } },
        responses: true,
      },
    });

    const overrideRows = await tx.examKeyOverride.findMany({ where: { examId: session.examId } });
    const overrides = new Map(
      overrideRows.map((o) => [
        o.questionId.toString(),
        o.correctOptionIds.map((id) => id.toString()),
      ]),
    );
    const responseByPq = new Map(session.responses.map((r) => [r.paperQuestionId, r]));

    const items = session.paper.questions.map((pq) => {
      const snap = pq.snapshot as unknown as QuestionSnapshot;
      const selected = (responseByPq.get(pq.id)?.selectedOptionIds ?? []).map((id) =>
        id.toString(),
      );
      const key = this.keyFor(snap, pq.questionId, overrides);
      const result = scoreQuestion({
        type: snap.type as 'SINGLE_CORRECT' | 'MULTI_CORRECT',
        correctOptionIds: key,
        selectedOptionIds: selected,
        marks: Number(pq.marks),
        negativeMarks: Number(pq.negativeMarks),
        policy: session.exam.multiCorrectPolicy,
      });
      return {
        pq,
        snap,
        key,
        selected,
        result,
        corrected: overrides.has(pq.questionId.toString()),
      };
    });

    return { session, items };
  }

  async compute(tx: Prisma.TransactionClient, sessionId: bigint): Promise<Computed> {
    const { session, items } = await this.scoreSession(tx, sessionId);

    const results: ScoreResult[] = items.map((i) => i.result);
    const bySubject = new Map<number, { results: ScoreResult[]; maxCents: number }>();
    let maxCents = 0;
    for (const i of items) {
      const marksCents = toHundredths(Number(i.pq.marks));
      maxCents += marksCents;
      const bucket = bySubject.get(i.snap.subject.id) ?? { results: [], maxCents: 0 };
      bucket.results.push(i.result);
      bucket.maxCents += marksCents;
      bySubject.set(i.snap.subject.id, bucket);
    }

    const total = totalScores(results);
    const submitted = session.submittedAt ?? new Date();

    return {
      correctCount: total.correct,
      incorrectCount: total.wrong,
      unansweredCount: total.unanswered,
      rawMarks: total.total,
      maxMarks: maxCents / 100,
      timeTakenSec: Math.max(
        0,
        Math.round((submitted.getTime() - session.startedAt.getTime()) / 1000),
      ),
      breakdown: [...bySubject.entries()].map(([subjectId, b]) => {
        const t = totalScores(b.results);
        return {
          subjectId,
          correctCount: t.correct,
          incorrectCount: t.wrong,
          unansweredCount: t.unanswered,
          marksObtained: t.total,
          maxMarks: b.maxCents / 100,
        };
      }),
    };
  }

  private percentage(marks: number, max: number): number {
    return max > 0 ? Math.round((marks / max) * 10000) / 100 : 0;
  }

  /**
   * Scores a finished session and stores the result. Runs inside the submit
   * transaction, so a session can never be locked without being scored, nor
   * scored without being locked. Idempotent: a session that already has a
   * result is left alone.
   */
  async evaluate(tx: Prisma.TransactionClient, sessionId: bigint): Promise<void> {
    if (await tx.examResult.findUnique({ where: { sessionId }, select: { id: true } })) return;

    const [c, session] = await Promise.all([
      this.compute(tx, sessionId),
      tx.examSession.findUniqueOrThrow({
        where: { id: sessionId },
        include: { exam: { select: { passMarks: true } } },
      }),
    ]);

    const created = await tx.examResult.create({
      data: {
        sessionId,
        examId: session.examId,
        studentId: session.studentId,
        correctCount: c.correctCount,
        incorrectCount: c.incorrectCount,
        unansweredCount: c.unansweredCount,
        marksObtained: c.rawMarks,
        maxMarks: c.maxMarks,
        percentage: this.percentage(c.rawMarks, c.maxMarks),
        passed: c.rawMarks >= Number(session.exam.passMarks),
        timeTakenSec: c.timeTakenSec,
        evaluatorVersion: EVALUATOR_VERSION,
      },
    });

    await tx.resultSubjectBreakdown.createMany({
      data: c.breakdown.map((b) => ({ resultId: created.id, ...b })),
    });
  }

  /**
   * Recomputes a stored result, keeping any manual adjustment on top, restamping
   * the evaluator version, and recording the change. Returns whether the marks
   * moved.
   */
  async reevaluate(
    tx: Prisma.TransactionClient,
    resultId: bigint,
    by: { userId: bigint; reason: string },
  ): Promise<{ before: number; after: number }> {
    const result = await tx.examResult.findUniqueOrThrow({
      where: { id: resultId },
      include: { session: { include: { exam: { select: { passMarks: true } } } } },
    });
    const c = await this.compute(tx, result.sessionId);

    const adjustment = Number(result.adjustmentMarks);
    const finalMarks = Math.round((c.rawMarks + adjustment) * 100) / 100;
    const before = Number(result.marksObtained);

    await tx.examResult.update({
      where: { id: resultId },
      data: {
        correctCount: c.correctCount,
        incorrectCount: c.incorrectCount,
        unansweredCount: c.unansweredCount,
        marksObtained: finalMarks,
        maxMarks: c.maxMarks,
        percentage: this.percentage(finalMarks, c.maxMarks),
        passed: finalMarks >= Number(result.session.exam.passMarks),
        evaluatorVersion: EVALUATOR_VERSION,
        evaluatedAt: new Date(),
        revision: { increment: 1 },
      },
    });

    await tx.resultSubjectBreakdown.deleteMany({ where: { resultId } });
    await tx.resultSubjectBreakdown.createMany({
      data: c.breakdown.map((b) => ({ resultId, ...b })),
    });

    await tx.resultHistory.create({
      data: {
        resultId,
        kind: 'REEVALUATE',
        reason: by.reason,
        marksBefore: before,
        marksAfter: finalMarks,
        evaluatorVersion: EVALUATOR_VERSION,
        changedById: by.userId,
      },
    });

    return { before, after: finalMarks };
  }
}

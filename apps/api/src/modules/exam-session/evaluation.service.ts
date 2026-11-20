import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { scoreQuestion, totalScores, type ScoreResult } from '@exam/shared';
import type { QuestionSnapshot } from '../exams/papers.service';

/** Stamped on every result so a scoring change, and any re-evaluation, is traceable. */
export const EVALUATOR_VERSION = 'v1';

const toHundredths = (x: number): number => Math.round(x * 100);

@Injectable()
export class EvaluationService {
  /**
   * Scores a finished session and stores the result. Runs inside the submit
   * transaction, so a session can never be locked without being scored, nor
   * scored without being locked.
   *
   * Reads the paper's frozen snapshot and marks, never the live question, so the
   * answer key used is the one the student's paper was made with. Idempotent:
   * a session that already has a result is left alone.
   */
  async evaluate(tx: Prisma.TransactionClient, sessionId: bigint): Promise<void> {
    if (await tx.examResult.findUnique({ where: { sessionId }, select: { id: true } })) return;

    const session = await tx.examSession.findUniqueOrThrow({
      where: { id: sessionId },
      include: {
        exam: { select: { multiCorrectPolicy: true, passMarks: true } },
        paper: { include: { questions: true } },
        responses: true,
      },
    });

    const responseByPq = new Map(session.responses.map((r) => [r.paperQuestionId, r]));
    const results: ScoreResult[] = [];
    const bySubject = new Map<number, { results: ScoreResult[]; maxCents: number }>();
    let maxCents = 0;

    for (const pq of session.paper.questions) {
      const snap = pq.snapshot as unknown as QuestionSnapshot;
      const selected = (responseByPq.get(pq.id)?.selectedOptionIds ?? []).map((id) =>
        id.toString(),
      );

      const result = scoreQuestion({
        type: snap.type as 'SINGLE_CORRECT' | 'MULTI_CORRECT',
        correctOptionIds: snap.correctOptionIds,
        selectedOptionIds: selected,
        marks: Number(pq.marks),
        negativeMarks: Number(pq.negativeMarks),
        policy: session.exam.multiCorrectPolicy,
      });
      results.push(result);

      const marksCents = toHundredths(Number(pq.marks));
      maxCents += marksCents;
      const bucket = bySubject.get(snap.subject.id) ?? { results: [], maxCents: 0 };
      bucket.results.push(result);
      bucket.maxCents += marksCents;
      bySubject.set(snap.subject.id, bucket);
    }

    const total = totalScores(results);
    const maxMarks = maxCents / 100;
    const submitted = session.submittedAt ?? new Date();

    const created = await tx.examResult.create({
      data: {
        sessionId,
        examId: session.examId,
        studentId: session.studentId,
        correctCount: total.correct,
        incorrectCount: total.wrong,
        unansweredCount: total.unanswered,
        marksObtained: total.total,
        maxMarks,
        percentage: maxMarks > 0 ? Math.round((total.total / maxMarks) * 10000) / 100 : 0,
        passed: total.total >= Number(session.exam.passMarks),
        timeTakenSec: Math.max(
          0,
          Math.round((submitted.getTime() - session.startedAt.getTime()) / 1000),
        ),
        evaluatorVersion: EVALUATOR_VERSION,
      },
    });

    await tx.resultSubjectBreakdown.createMany({
      data: [...bySubject.entries()].map(([subjectId, b]) => {
        const t = totalScores(b.results);
        return {
          resultId: created.id,
          subjectId,
          correctCount: t.correct,
          incorrectCount: t.wrong,
          unansweredCount: t.unanswered,
          marksObtained: t.total,
          maxMarks: b.maxCents / 100,
        };
      }),
    });
  }
}

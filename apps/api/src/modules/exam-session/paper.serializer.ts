import type { StudentQuestion } from '@exam/shared';
import type { QuestionSnapshot } from '../exams/papers.service';

export interface StoredPaperQuestion {
  id: bigint;
  position: number;
  marks: { toString(): string } | number;
  negativeMarks: { toString(): string } | number;
  optionOrder: bigint[];
  snapshot: unknown;
}

/**
 * The only function that turns a stored paper into something a student receives.
 *
 * It builds the output field by field from an allow-list. It never spreads or
 * copies the snapshot, so a key added to the snapshot later (an explanation, a
 * hint, a per-option flag) cannot reach a student by accident. `isCorrect`,
 * `correctOptionIds` and `explanation` are deliberately absent and have a test
 * that fails if they ever appear (docs/03, docs/04 §4).
 *
 * Options come out in this student's stored order, not the question's.
 */
export function serializePaperForStudent(rows: readonly StoredPaperQuestion[]): StudentQuestion[] {
  return [...rows]
    .sort((a, b) => a.position - b.position)
    .map((row) => {
      const snap = row.snapshot as QuestionSnapshot;
      const byId = new Map(snap.options.map((o) => [o.id, o]));

      return {
        paperQuestionId: row.id.toString(),
        position: row.position,
        type: snap.type as StudentQuestion['type'],
        body: snap.body,
        imagePath: snap.imagePath,
        marks: Number(row.marks),
        negativeMarks: Number(row.negativeMarks),
        subject: { id: snap.subject.id, code: snap.subject.code, name: snap.subject.name },
        options: row.optionOrder.map((oid) => {
          const o = byId.get(oid.toString());
          // A stored order naming an option the snapshot lacks means corrupt data.
          // Fail loudly rather than serve a paper with a hole in it.
          if (!o) throw new Error(`Paper question ${row.id}: option ${oid} missing from snapshot`);
          return { id: o.id, body: o.body, imagePath: o.imagePath };
        }),
      };
    });
}

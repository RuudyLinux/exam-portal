export interface RankInput {
  /** Result id. */
  id: string;
  studentId: string;
  marks: number;
  /** Lower is earlier; breaks a tie between one student's own attempts. */
  attemptNo: number;
}

export interface RankOutput {
  id: string;
  /** null for an attempt that is not the student's counted one. */
  rank: number | null;
  percentile: number | null;
}

const hundredths = (x: number): number => Math.round(x * 100);

/**
 * Ranks an exam's results.
 *
 * Each student counts once, with their best attempt, so retaking an exam cannot
 * push classmates down twice. Ties share a rank and the next rank skips
 * ("competition" ranking: 1, 2, 2, 4). Marks are compared in whole hundredths so
 * two scores that print the same are never split by floating-point noise.
 *
 * Percentile is the share of counted students who scored strictly lower, to two
 * decimals, so equal scores get equal percentiles and the top scorer is below
 * 100. Tie-breaking beyond marks (for example by subject) is deliberately not
 * done here: it is a policy decision and would hide ties the invigilators
 * should see.
 */
export function rankResults(inputs: readonly RankInput[]): RankOutput[] {
  const bestByStudent = new Map<string, RankInput>();
  for (const r of inputs) {
    const cur = bestByStudent.get(r.studentId);
    if (
      !cur ||
      hundredths(r.marks) > hundredths(cur.marks) ||
      (hundredths(r.marks) === hundredths(cur.marks) && r.attemptNo < cur.attemptNo)
    ) {
      bestByStudent.set(r.studentId, r);
    }
  }

  const counted = [...bestByStudent.values()];
  const n = counted.length;
  const scores = counted.map((r) => hundredths(r.marks));

  const rankOf = new Map<string, { rank: number; percentile: number }>();
  for (const r of counted) {
    const m = hundredths(r.marks);
    const higher = scores.filter((s) => s > m).length;
    const lower = scores.filter((s) => s < m).length;
    rankOf.set(r.id, {
      rank: higher + 1,
      percentile: n > 0 ? Math.round((lower / n) * 10000) / 100 : 0,
    });
  }

  return inputs.map((r) => {
    const got = rankOf.get(r.id);
    return { id: r.id, rank: got?.rank ?? null, percentile: got?.percentile ?? null };
  });
}

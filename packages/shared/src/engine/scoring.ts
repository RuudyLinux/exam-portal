import type { MultiCorrectPolicy, QuestionType } from '../constants/exam.js';

export type Outcome = 'CORRECT' | 'WRONG' | 'PARTIAL' | 'UNANSWERED';

export interface ScoreInput {
  type: QuestionType;
  correctOptionIds: readonly string[];
  selectedOptionIds: readonly string[];
  marks: number;
  /** Stored positive and subtracted here. */
  negativeMarks: number;
  policy: MultiCorrectPolicy;
}

export interface ScoreResult {
  outcome: Outcome;
  /** Signed, to two decimals. */
  score: number;
}

/** Marks are DECIMAL(6,2). All arithmetic is in whole hundredths so sums never drift. */
const toHundredths = (x: number): number => Math.round(x * 100);
const fromHundredths = (n: number): number => n / 100;

/**
 * Scores one question. Pure: no clock, no database, no randomness, so the
 * evaluator and the review screen cannot disagree (docs/02 §5).
 *
 * Unanswered is always 0, never negative. A wrong answer costs the negative
 * mark. For multi-correct under PARTIAL_CREDIT, selecting any wrong option
 * costs the negative mark, otherwise credit is proportional to the share of
 * correct options chosen, rounded half-up to the hundredth.
 */
export function scoreQuestion(input: ScoreInput): ScoreResult {
  const selected = new Set(input.selectedOptionIds);
  if (selected.size === 0) return { outcome: 'UNANSWERED', score: 0 };

  const correct = new Set(input.correctOptionIds);
  const exact = selected.size === correct.size && [...selected].every((id) => correct.has(id));
  const marks = toHundredths(input.marks);
  const penalty = toHundredths(input.negativeMarks);

  if (exact) return { outcome: 'CORRECT', score: fromHundredths(marks) };

  const wrong = { outcome: 'WRONG' as const, score: fromHundredths(-penalty) };

  if (input.type === 'MULTI_CORRECT' && input.policy === 'PARTIAL_CREDIT') {
    const anyWrong = [...selected].some((id) => !correct.has(id));
    if (anyWrong || correct.size === 0) return wrong;
    // Integer division with half-up rounding: marks * selected / correct.
    const credit = Math.floor((marks * selected.size * 2 + correct.size) / (correct.size * 2));
    return { outcome: 'PARTIAL', score: fromHundredths(credit) };
  }

  return wrong;
}

export interface PaperScore {
  total: number;
  correct: number;
  wrong: number;
  partial: number;
  unanswered: number;
}

export function totalScores(results: readonly ScoreResult[]): PaperScore {
  let cents = 0;
  const out = { correct: 0, wrong: 0, partial: 0, unanswered: 0 };
  for (const r of results) {
    cents += toHundredths(r.score);
    if (r.outcome === 'CORRECT') out.correct++;
    else if (r.outcome === 'WRONG') out.wrong++;
    else if (r.outcome === 'PARTIAL') out.partial++;
    else out.unanswered++;
  }
  return { total: fromHundredths(cents), ...out };
}

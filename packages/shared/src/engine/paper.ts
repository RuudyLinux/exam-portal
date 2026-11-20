import { Rng } from './rng.js';
import {
  allocate,
  type BlueprintRule,
  type PoolQuestion,
  type RuleShortfall,
} from './blueprint.js';

export class InfeasibleBlueprintError extends Error {
  constructor(readonly shortfalls: RuleShortfall[]) {
    super(
      `The blueprint cannot be built from the active question bank (${shortfalls.length} rule${
        shortfalls.length === 1 ? '' : 's'
      } short).`,
    );
    this.name = 'InfeasibleBlueprintError';
  }
}

export interface PaperInput {
  rules: readonly BlueprintRule[];
  /** Active, non-deleted questions only. The caller filters; the engine trusts it. */
  pool: readonly PoolQuestion[];
  seed: bigint;
  randomizeQuestions: boolean;
  randomizeOptions: boolean;
  /** Marks used when a rule has no override. */
  defaultMarks: number;
  defaultNegativeMarks: number;
}

export interface PaperItem {
  /** 1..n, the question number the student sees. */
  position: number;
  questionId: string;
  ruleIndex: number;
  marks: number;
  negativeMarks: number;
  /** Option ids in this student's order. */
  optionOrder: string[];
}

/**
 * Builds one student's paper.
 *
 * Pure and deterministic: the same inputs and seed always give the same paper,
 * which is why the seed stored with a paper is enough to reproduce a draw when
 * a result is disputed. The draw consumes the generator in a fixed order
 * (cells, then question order, then each question's options), so adding an
 * unrelated feature cannot silently change which questions a seed produces.
 *
 * Throws InfeasibleBlueprintError rather than returning a short paper.
 */
export function generatePaper(input: PaperInput): PaperItem[] {
  const plan = allocate(input.rules, input.pool);
  if (!plan.feasible) throw new InfeasibleBlueprintError(plan.shortfalls);

  const rng = new Rng(input.seed);
  const taken = new Set<string>();
  const drawn: { q: PoolQuestion; ruleIndex: number }[] = [];

  input.rules.forEach((_, r) => {
    plan.cells.forEach((cell, c) => {
      const want = plan.allocation[r]![c]!;
      if (want === 0) return;
      // Never reuse a question already taken by another rule in this paper.
      const remaining = cell.questions.filter((q) => !taken.has(q.id));
      for (const q of rng.sample(remaining, want)) {
        taken.add(q.id);
        drawn.push({ q, ruleIndex: r });
      }
    });
  });

  const ordered = input.randomizeQuestions ? rng.shuffle(drawn) : drawn;

  return ordered.map(({ q, ruleIndex }, i) => {
    const rule = input.rules[ruleIndex]!;
    return {
      position: i + 1,
      questionId: q.id,
      ruleIndex,
      marks: rule.marksOverride ?? input.defaultMarks,
      negativeMarks: rule.negativeOverride ?? input.defaultNegativeMarks,
      optionOrder: input.randomizeOptions ? rng.shuffle(q.optionIds) : q.optionIds.slice(),
    };
  });
}

/** Total marks a paper built from these rules is worth. */
export function blueprintTotalMarks(rules: readonly BlueprintRule[], defaultMarks: number): number {
  const cents = rules.reduce(
    (sum, r) => sum + Math.round((r.marksOverride ?? defaultMarks) * 100) * r.questionCount,
    0,
  );
  return cents / 100;
}

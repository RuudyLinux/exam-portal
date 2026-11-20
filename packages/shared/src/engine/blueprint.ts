import type { Difficulty } from '../constants/exam.js';

export interface BlueprintRule {
  subjectId: number;
  /** null = any chapter in the subject, including questions with no chapter. */
  chapterId: number | null;
  /** null = any difficulty. */
  difficulty: Difficulty | null;
  questionCount: number;
  marksOverride?: number | null;
  negativeOverride?: number | null;
}

/** What the engine needs to know about a bank question. Ids are opaque strings. */
export interface PoolQuestion {
  id: string;
  subjectId: number;
  chapterId: number | null;
  difficulty: Difficulty;
  /** Option ids in their stored order. */
  optionIds: string[];
}

export interface Cell {
  key: string;
  subjectId: number;
  chapterId: number | null;
  difficulty: Difficulty;
  questions: PoolQuestion[];
}

export interface RuleShortfall {
  ruleIndex: number;
  requested: number;
  /** Questions matching this rule when it is considered alone. */
  available: number;
  /** How many the best overall allocation could give it. */
  assigned: number;
  /** true when the rule would be satisfiable alone but loses out to other rules. */
  contested: boolean;
}

export interface Allocation {
  feasible: boolean;
  cells: Cell[];
  /** allocation[ruleIndex][cellIndex] = how many questions that rule draws from the cell. */
  allocation: number[][];
  shortfalls: RuleShortfall[];
}

export function ruleMatches(
  rule: BlueprintRule,
  q: Omit<PoolQuestion, 'id' | 'optionIds'>,
): boolean {
  if (q.subjectId !== rule.subjectId) return false;
  if (rule.chapterId !== null && q.chapterId !== rule.chapterId) return false;
  if (rule.difficulty !== null && q.difficulty !== rule.difficulty) return false;
  return true;
}

/** Groups the pool by (subject, chapter, difficulty), in a stable order. */
export function buildCells(pool: readonly PoolQuestion[]): Cell[] {
  const byKey = new Map<string, Cell>();
  for (const q of [...pool].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const key = `${q.subjectId}|${q.chapterId ?? 0}|${q.difficulty}`;
    let cell = byKey.get(key);
    if (!cell) {
      cell = {
        key,
        subjectId: q.subjectId,
        chapterId: q.chapterId,
        difficulty: q.difficulty,
        questions: [],
      };
      byKey.set(key, cell);
    }
    cell.questions.push(q);
  }
  return [...byKey.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/**
 * Decides how many questions each rule takes from each cell of the pool.
 *
 * Drawing rule by rule is not enough. Take "5 easy, any subject" followed by
 * "5 Physics easy" with exactly 5 easy Physics questions in the bank: a naive
 * draw may spend those 5 on the first rule and then fail the second, although
 * a valid paper exists. This is a bipartite flow problem (rules demand, cells
 * supply, a rule may draw only from cells it matches), solved exactly by
 * max-flow, so the answer is "feasible" if and only if a valid paper exists.
 *
 * The allocation is fixed for the exam, not per student: every student gets the
 * same subject and difficulty mix, and only the choice of questions within each
 * cell is random.
 */
export function allocate(
  rules: readonly BlueprintRule[],
  pool: readonly PoolQuestion[],
): Allocation {
  const cells = buildCells(pool);
  const R = rules.length;
  const C = cells.length;

  // Node ids: 0 = source, 1..R = rules, R+1..R+C = cells, R+C+1 = sink.
  const N = R + C + 2;
  const S = 0;
  const T = N - 1;
  const cap: number[][] = Array.from({ length: N }, () => new Array<number>(N).fill(0));

  rules.forEach((rule, r) => {
    cap[S]![r + 1] = rule.questionCount;
    cells.forEach((cell, c) => {
      if (ruleMatches(rule, cell)) cap[r + 1]![R + 1 + c] = rule.questionCount;
    });
  });
  cells.forEach((cell, c) => {
    cap[R + 1 + c]![T] = cell.questions.length;
  });

  const residual = cap.map((row) => row.slice());
  for (;;) {
    // Edmonds-Karp: shortest augmenting path, so the result is deterministic.
    const prev = new Array<number>(N).fill(-1);
    prev[S] = S;
    const queue = [S];
    for (let qi = 0; qi < queue.length && prev[T] === -1; qi++) {
      const u = queue[qi]!;
      for (let v = 0; v < N; v++) {
        if (prev[v] === -1 && residual[u]![v]! > 0) {
          prev[v] = u;
          queue.push(v);
        }
      }
    }
    if (prev[T] === -1) break;

    let push = Infinity;
    for (let v = T; v !== S; v = prev[v]!) push = Math.min(push, residual[prev[v]!]![v]!);
    for (let v = T; v !== S; v = prev[v]!) {
      residual[prev[v]!]![v]! -= push;
      residual[v]![prev[v]!]! += push;
    }
  }

  const allocation = rules.map((_, r) =>
    cells.map((_, c) => cap[r + 1]![R + 1 + c]! - residual[r + 1]![R + 1 + c]!),
  );

  const shortfalls: RuleShortfall[] = [];
  rules.forEach((rule, r) => {
    const assigned = allocation[r]!.reduce((a, b) => a + b, 0);
    if (assigned >= rule.questionCount) return;
    const available = cells.reduce(
      (n, cell) => n + (ruleMatches(rule, cell) ? cell.questions.length : 0),
      0,
    );
    shortfalls.push({
      ruleIndex: r,
      requested: rule.questionCount,
      available,
      assigned,
      contested: available >= rule.questionCount,
    });
  });

  return { feasible: shortfalls.length === 0, cells, allocation, shortfalls };
}

/** Human-readable explanation of why a blueprint cannot be built. */
export function describeShortfall(
  s: RuleShortfall,
  describeRule: (index: number) => string,
): string {
  const what = describeRule(s.ruleIndex);
  return s.contested
    ? `${what}: wants ${s.requested}, but its questions are also needed by other rules; only ${s.assigned} can be given.`
    : `${what}: wants ${s.requested}, but only ${s.available} active question${s.available === 1 ? '' : 's'} match.`;
}

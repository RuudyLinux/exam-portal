import { describe, expect, it } from 'vitest';
import fc from 'fast-check';

import { Rng } from './rng.js';
import { allocate, ruleMatches, type BlueprintRule, type PoolQuestion } from './blueprint.js';
import { InfeasibleBlueprintError, blueprintTotalMarks, generatePaper } from './paper.js';
import { scoreQuestion, totalScores } from './scoring.js';
import type { Difficulty } from '../constants/exam.js';

const DIFFS: Difficulty[] = ['EASY', 'MEDIUM', 'HARD'];

function makePool(
  spec: { subject: number; chapter: number | null; difficulty: Difficulty; n: number }[],
) {
  const pool: PoolQuestion[] = [];
  let id = 1;
  for (const s of spec) {
    for (let i = 0; i < s.n; i++, id++) {
      pool.push({
        id: String(id),
        subjectId: s.subject,
        chapterId: s.chapter,
        difficulty: s.difficulty,
        optionIds: [0, 1, 2, 3].map((k) => `${id}-${k}`),
      });
    }
  }
  return pool;
}

const rule = (
  r: Partial<BlueprintRule> & { subjectId: number; questionCount: number },
): BlueprintRule => ({
  chapterId: null,
  difficulty: null,
  ...r,
});

describe('Rng', () => {
  it('is reproducible from a seed and differs between seeds', () => {
    const a = new Rng(42n);
    const b = new Rng(42n);
    const c = new Rng(43n);
    const seqA = Array.from({ length: 20 }, () => a.nextU64());
    expect(Array.from({ length: 20 }, () => b.nextU64())).toEqual(seqA);
    expect(Array.from({ length: 20 }, () => c.nextU64())).not.toEqual(seqA);
  });

  it('below(n) stays in range and is close to uniform', () => {
    const rng = new Rng(7n);
    const counts = new Array<number>(6).fill(0);
    const draws = 60_000;
    for (let i = 0; i < draws; i++) counts[rng.below(6)]!++;
    for (const c of counts) expect(Math.abs(c / draws - 1 / 6)).toBeLessThan(0.01);
  });

  it('shuffle is a permutation and sample returns distinct members', () => {
    const rng = new Rng(99n);
    const items = Array.from({ length: 50 }, (_, i) => i);
    expect([...rng.shuffle(items)].sort((a, b) => a - b)).toEqual(items);
    const s = rng.sample(items, 20);
    expect(new Set(s).size).toBe(20);
    expect(s.every((x) => items.includes(x))).toBe(true);
  });

  it('rejects impossible requests instead of returning short', () => {
    expect(() => new Rng(1n).sample([1, 2], 3)).toThrow(RangeError);
    expect(() => new Rng(1n).below(0)).toThrow(RangeError);
  });
});

describe('allocate', () => {
  it('finds the valid split a rule-by-rule draw would miss', () => {
    // 5 easy questions in the whole bank, all Physics. Rule 1 takes any 5 easy,
    // rule 2 takes 5 easy Physics. A greedy draw spends the 5 on rule 1 and
    // fails rule 2; the only way to satisfy both is... impossible, as both need
    // the same 5 questions. Add 5 easy Chemistry and it becomes feasible only if
    // rule 1 is steered to Chemistry.
    const pool = makePool([
      { subject: 1, chapter: null, difficulty: 'EASY', n: 5 },
      { subject: 2, chapter: null, difficulty: 'EASY', n: 5 },
    ]);
    const rules: BlueprintRule[] = [
      { subjectId: 1, chapterId: null, difficulty: 'EASY', questionCount: 5 },
      { subjectId: 2, chapterId: null, difficulty: 'EASY', questionCount: 5 },
    ];
    expect(allocate(rules, pool).feasible).toBe(true);

    const tight = allocate(
      [
        { subjectId: 1, chapterId: null, difficulty: null, questionCount: 5 },
        { subjectId: 1, chapterId: null, difficulty: 'EASY', questionCount: 5 },
      ],
      makePool([{ subject: 1, chapter: null, difficulty: 'EASY', n: 5 }]),
    );
    expect(tight.feasible).toBe(false);
    expect(tight.shortfalls.some((s) => s.contested)).toBe(true);
  });

  it('reports a rule that simply lacks questions as uncontested', () => {
    const plan = allocate(
      [rule({ subjectId: 1, questionCount: 10 })],
      makePool([{ subject: 1, chapter: null, difficulty: 'EASY', n: 4 }]),
    );
    expect(plan.feasible).toBe(false);
    expect(plan.shortfalls[0]).toMatchObject({ requested: 10, available: 4, contested: false });
  });

  it('treats a chapter rule as only matching that chapter', () => {
    const q = { subjectId: 1, chapterId: 5, difficulty: 'EASY' as const };
    expect(ruleMatches(rule({ subjectId: 1, chapterId: 5, questionCount: 1 }), q)).toBe(true);
    expect(ruleMatches(rule({ subjectId: 1, chapterId: 6, questionCount: 1 }), q)).toBe(false);
    expect(ruleMatches(rule({ subjectId: 1, chapterId: null, questionCount: 1 }), q)).toBe(true);
    expect(ruleMatches(rule({ subjectId: 2, questionCount: 1 }), q)).toBe(false);
  });

  it('never assigns more than a cell holds or a rule asked for', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            subject: fc.integer({ min: 1, max: 3 }),
            difficulty: fc.constantFrom(...DIFFS),
            n: fc.integer({ min: 0, max: 8 }),
          }),
          { maxLength: 9 },
        ),
        fc.array(
          fc.record({
            subjectId: fc.integer({ min: 1, max: 3 }),
            difficulty: fc.option(fc.constantFrom(...DIFFS), { nil: null }),
            questionCount: fc.integer({ min: 1, max: 10 }),
          }),
          { maxLength: 5 },
        ),
        (spec, rawRules) => {
          const pool = makePool(spec.map((s) => ({ ...s, chapter: null })));
          const rules = rawRules.map((r) => rule(r));
          const plan = allocate(rules, pool);
          plan.cells.forEach((cell, c) => {
            const used = plan.allocation.reduce((n, row) => n + row[c]!, 0);
            expect(used).toBeLessThanOrEqual(cell.questions.length);
          });
          rules.forEach((r, i) => {
            const got = plan.allocation[i]!.reduce((a, b) => a + b, 0);
            expect(got).toBeLessThanOrEqual(r.questionCount);
            if (plan.feasible) expect(got).toBe(r.questionCount);
          });
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe('generatePaper', () => {
  const pool = makePool([
    { subject: 1, chapter: 10, difficulty: 'EASY', n: 30 },
    { subject: 1, chapter: 10, difficulty: 'HARD', n: 12 },
    { subject: 1, chapter: 11, difficulty: 'MEDIUM', n: 25 },
    { subject: 2, chapter: 20, difficulty: 'EASY', n: 30 },
    { subject: 2, chapter: 20, difficulty: 'MEDIUM', n: 30 },
    { subject: 3, chapter: null, difficulty: 'MEDIUM', n: 40 },
  ]);
  const rules: BlueprintRule[] = [
    {
      subjectId: 1,
      chapterId: 10,
      difficulty: 'EASY',
      questionCount: 8,
      marksOverride: 4,
      negativeOverride: 1,
    },
    { subjectId: 1, chapterId: null, difficulty: 'HARD', questionCount: 4 },
    { subjectId: 2, chapterId: null, difficulty: null, questionCount: 12 },
    {
      subjectId: 3,
      chapterId: null,
      difficulty: 'MEDIUM',
      questionCount: 10,
      marksOverride: 2,
      negativeOverride: 0,
    },
  ];
  const base = {
    rules,
    pool,
    randomizeQuestions: true,
    randomizeOptions: true,
    defaultMarks: 4,
    defaultNegativeMarks: 1,
  };

  it('is deterministic for a seed and independent of pool order', () => {
    const a = generatePaper({ ...base, seed: 123n });
    const b = generatePaper({ ...base, seed: 123n, pool: [...pool].reverse() });
    expect(b).toEqual(a);
    expect(generatePaper({ ...base, seed: 124n })).not.toEqual(a);
  });

  it('1000 papers: no duplicates, blueprint satisfied exactly, positions 1..n', () => {
    const total = rules.reduce((n, r) => n + r.questionCount, 0);
    const byId = new Map(pool.map((q) => [q.id, q]));

    for (let seed = 1n; seed <= 1000n; seed++) {
      const paper = generatePaper({ ...base, seed });

      expect(paper).toHaveLength(total);
      expect(new Set(paper.map((p) => p.questionId)).size).toBe(total);
      expect(paper.map((p) => p.position).sort((a, b) => a - b)).toEqual(
        Array.from({ length: total }, (_, i) => i + 1),
      );

      rules.forEach((r, i) => {
        const mine = paper.filter((p) => p.ruleIndex === i);
        expect(mine).toHaveLength(r.questionCount);
        for (const p of mine) {
          expect(ruleMatches(r, byId.get(p.questionId)!)).toBe(true);
          expect(p.marks).toBe(r.marksOverride ?? 4);
          expect(p.negativeMarks).toBe(r.negativeOverride ?? 1);
        }
      });

      for (const p of paper) {
        expect([...p.optionOrder].sort()).toEqual([...byId.get(p.questionId)!.optionIds].sort());
      }
    }
  });

  it('gives every student the same subject and difficulty mix', () => {
    const byId = new Map(pool.map((q) => [q.id, q]));
    const mix = (seed: bigint) =>
      generatePaper({ ...base, seed })
        .map((p) => `${byId.get(p.questionId)!.subjectId}|${byId.get(p.questionId)!.difficulty}`)
        .sort()
        .join(',');
    const first = mix(1n);
    for (let s = 2n; s <= 50n; s++) expect(mix(s)).toBe(first);
  });

  it('spreads option positions near-uniformly across 1000 papers', () => {
    // Each of the 4 options should land first about 25% of the time.
    const firstCounts = new Map<number, number>();
    let n = 0;
    for (let seed = 1n; seed <= 1000n; seed++) {
      for (const p of generatePaper({ ...base, seed })) {
        const idx = Number(p.optionOrder[0]!.split('-')[1]);
        firstCounts.set(idx, (firstCounts.get(idx) ?? 0) + 1);
        n++;
      }
    }
    for (let k = 0; k < 4; k++)
      expect(Math.abs((firstCounts.get(k) ?? 0) / n - 0.25)).toBeLessThan(0.02);
  });

  it('keeps blueprint order and option order when randomization is off', () => {
    const paper = generatePaper({
      ...base,
      seed: 5n,
      randomizeQuestions: false,
      randomizeOptions: false,
    });
    const ruleOrder = paper.map((p) => p.ruleIndex);
    expect(ruleOrder).toEqual([...ruleOrder].sort((a, b) => a - b));
    const byId = new Map(pool.map((q) => [q.id, q]));
    for (const p of paper) expect(p.optionOrder).toEqual(byId.get(p.questionId)!.optionIds);
  });

  it('refuses an infeasible blueprint with a per-rule shortfall', () => {
    const impossible = [
      ...rules,
      { subjectId: 3, chapterId: null, difficulty: null, questionCount: 500 } as BlueprintRule,
    ];
    try {
      generatePaper({ ...base, rules: impossible, seed: 1n });
      expect.unreachable('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(InfeasibleBlueprintError);
      const err = e as InfeasibleBlueprintError;
      expect(err.shortfalls).toHaveLength(1);
      expect(err.shortfalls[0]).toMatchObject({ ruleIndex: 4, requested: 500 });
    }
  });

  it('property: any feasible random blueprint yields a valid paper', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            subject: fc.integer({ min: 1, max: 3 }),
            difficulty: fc.constantFrom(...DIFFS),
            n: fc.integer({ min: 1, max: 12 }),
          }),
          { minLength: 1, maxLength: 9 },
        ),
        fc.array(
          fc.record({
            subjectId: fc.integer({ min: 1, max: 3 }),
            difficulty: fc.option(fc.constantFrom(...DIFFS), { nil: null }),
            questionCount: fc.integer({ min: 1, max: 6 }),
          }),
          { minLength: 1, maxLength: 4 },
        ),
        fc.bigInt({ min: 0n, max: (1n << 64n) - 1n }),
        (spec, rawRules, seed) => {
          const p = makePool(spec.map((s) => ({ ...s, chapter: null })));
          const r = rawRules.map((x) => rule(x));
          if (!allocate(r, p).feasible) return;
          const paper = generatePaper({ ...base, rules: r, pool: p, seed });
          expect(paper).toHaveLength(r.reduce((n, x) => n + x.questionCount, 0));
          expect(new Set(paper.map((x) => x.questionId)).size).toBe(paper.length);
        },
      ),
      { numRuns: 300 },
    );
  });

  it('totals marks from overrides and the default', () => {
    expect(blueprintTotalMarks(rules, 4)).toBe(8 * 4 + 4 * 4 + 12 * 4 + 10 * 2);
  });
});

describe('scoreQuestion', () => {
  const single = {
    type: 'SINGLE_CORRECT' as const,
    correctOptionIds: ['b'],
    marks: 4,
    negativeMarks: 1,
    policy: 'ALL_OR_NOTHING' as const,
  };
  const multi = {
    type: 'MULTI_CORRECT' as const,
    correctOptionIds: ['a', 'b', 'c'],
    marks: 4,
    negativeMarks: 1,
    policy: 'ALL_OR_NOTHING' as const,
  };

  it('scores single-correct: right, wrong, unanswered', () => {
    expect(scoreQuestion({ ...single, selectedOptionIds: ['b'] })).toEqual({
      outcome: 'CORRECT',
      score: 4,
    });
    expect(scoreQuestion({ ...single, selectedOptionIds: ['a'] })).toEqual({
      outcome: 'WRONG',
      score: -1,
    });
    expect(scoreQuestion({ ...single, selectedOptionIds: [] })).toEqual({
      outcome: 'UNANSWERED',
      score: 0,
    });
  });

  it('unanswered is never negative, even with a heavy penalty', () => {
    expect(scoreQuestion({ ...single, negativeMarks: 5, selectedOptionIds: [] }).score).toBe(0);
  });

  it('multi-correct all-or-nothing: only the exact set scores', () => {
    expect(scoreQuestion({ ...multi, selectedOptionIds: ['c', 'a', 'b'] }).score).toBe(4);
    expect(scoreQuestion({ ...multi, selectedOptionIds: ['a', 'b'] })).toEqual({
      outcome: 'WRONG',
      score: -1,
    });
    expect(scoreQuestion({ ...multi, selectedOptionIds: ['a', 'b', 'c', 'd'] }).score).toBe(-1);
  });

  it('multi-correct partial credit is proportional and any wrong option costs the penalty', () => {
    const p = { ...multi, policy: 'PARTIAL_CREDIT' as const };
    expect(scoreQuestion({ ...p, selectedOptionIds: ['a'] })).toEqual({
      outcome: 'PARTIAL',
      score: 1.33,
    });
    expect(scoreQuestion({ ...p, selectedOptionIds: ['a', 'b'] })).toEqual({
      outcome: 'PARTIAL',
      score: 2.67,
    });
    expect(scoreQuestion({ ...p, selectedOptionIds: ['a', 'b', 'c'] })).toEqual({
      outcome: 'CORRECT',
      score: 4,
    });
    expect(scoreQuestion({ ...p, selectedOptionIds: ['a', 'd'] })).toEqual({
      outcome: 'WRONG',
      score: -1,
    });
  });

  it('works in whole hundredths so sums never drift', () => {
    const results = Array.from({ length: 10 }, () =>
      scoreQuestion({ ...single, marks: 0.1, negativeMarks: 0.2, selectedOptionIds: ['b'] }),
    );
    expect(totalScores(results).total).toBe(1);
  });

  it('matches a hand-computed fixture to the decimal', () => {
    // 4 single (+4/-1): 2 right, 1 wrong, 1 skipped = 8 - 1 = 7
    // 2 multi partial (+4/-1): {a} of {a,b,c} = 1.33, {a,x} = -1  => 0.33
    const s = (selected: string[]) => scoreQuestion({ ...single, selectedOptionIds: selected });
    const m = (selected: string[]) =>
      scoreQuestion({ ...multi, policy: 'PARTIAL_CREDIT', selectedOptionIds: selected });
    const total = totalScores([s(['b']), s(['b']), s(['a']), s([]), m(['a']), m(['a', 'x'])]);
    expect(total).toEqual({ total: 7.33, correct: 2, wrong: 2, partial: 1, unanswered: 1 });
  });
});

import { describe, expect, it } from 'vitest';
import { rankResults } from './ranking.js';

const r = (id: string, studentId: string, marks: number, attemptNo = 1) => ({
  id,
  studentId,
  marks,
  attemptNo,
});
const byId = (out: ReturnType<typeof rankResults>) => Object.fromEntries(out.map((o) => [o.id, o]));

describe('rankResults', () => {
  it('ranks by marks, ties share a rank and the next rank skips', () => {
    const out = byId(
      rankResults([r('a', 's1', 40), r('b', 's2', 30), r('c', 's3', 30), r('d', 's4', 10)]),
    );
    expect(out.a!.rank).toBe(1);
    expect(out.b!.rank).toBe(2);
    expect(out.c!.rank).toBe(2);
    expect(out.d!.rank).toBe(4);
  });

  it('percentile is the share scoring strictly lower, equal for equal scores', () => {
    const out = byId(
      rankResults([r('a', 's1', 40), r('b', 's2', 30), r('c', 's3', 30), r('d', 's4', 10)]),
    );
    expect(out.a!.percentile).toBe(75); // 3 of 4 below
    expect(out.b!.percentile).toBe(25); // only d is below
    expect(out.c!.percentile).toBe(25);
    expect(out.d!.percentile).toBe(0);
  });

  it('handles negative scores and rounds the percentile to two decimals', () => {
    const out = byId(rankResults([r('a', 's1', 4), r('b', 's2', 0), r('c', 's3', -3)]));
    expect(out.a!.rank).toBe(1);
    expect(out.c!.rank).toBe(3);
    expect(out.a!.percentile).toBe(66.67);
  });

  it('counts each student once, by their best attempt', () => {
    const out = byId(
      rankResults([r('a1', 's1', 20, 1), r('a2', 's1', 50, 2), r('b', 's2', 40), r('c', 's3', 10)]),
    );
    expect(out.a2!.rank).toBe(1);
    expect(out.a1!.rank).toBeNull();
    expect(out.a1!.percentile).toBeNull();
    expect(out.b!.rank).toBe(2);
    // The retaker occupies one place, not two: only s1 and s2 outscore s3.
    expect(out.c!.rank).toBe(3);
    expect(out.b!.percentile).toBe(33.33);
  });

  it('prefers the earlier attempt when a student scores the same twice', () => {
    const out = byId(rankResults([r('a1', 's1', 30, 1), r('a2', 's1', 30, 2)]));
    expect(out.a1!.rank).toBe(1);
    expect(out.a2!.rank).toBeNull();
  });

  it('is not fooled by floating-point noise', () => {
    const out = byId(rankResults([r('a', 's1', 0.1 + 0.2), r('b', 's2', 0.3)]));
    expect(out.a!.rank).toBe(1);
    expect(out.b!.rank).toBe(1);
  });

  it('copes with an empty exam and a single student', () => {
    expect(rankResults([])).toEqual([]);
    expect(rankResults([r('a', 's1', 12)])).toEqual([{ id: 'a', rank: 1, percentile: 0 }]);
  });
});

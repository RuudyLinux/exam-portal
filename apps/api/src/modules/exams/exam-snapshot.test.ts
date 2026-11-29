import { describe, expect, it } from 'vitest';
import { buildSnapshot, diffSnapshot, type SnapshotSource } from './exam-snapshot';

const source = (over: Partial<SnapshotSource> = {}): SnapshotSource => ({
  exam: {
    name: 'Physics Mid-Term',
    description: null,
    type: 'FULL_LENGTH',
    instructions: 'Read carefully.',
    durationMinutes: 60,
    windowStart: new Date('2026-12-01T09:00:00.000Z'),
    windowEnd: new Date('2026-12-01T12:00:00.000Z'),
    maxAttempts: 1,
    totalQuestions: 50,
    totalMarks: '200',
    passMarks: '80.00',
    defaultMarks: 4,
    defaultNegativeMarks: '1',
    multiCorrectPolicy: 'ALL_OR_NOTHING',
    randomizeQuestions: true,
    randomizeOptions: true,
    allowBackNavigation: true,
    resultVisibility: 'MANUAL',
    showCorrectAnswers: false,
    showLeaderboard: false,
    requireSeb: true,
  },
  rules: [
    {
      subjectId: 2,
      chapterId: null,
      difficulty: null,
      questionCount: 20,
      marksOverride: null,
      negativeOverride: null,
    },
    {
      subjectId: 1,
      chapterId: 7,
      difficulty: 'EASY',
      questionCount: 30,
      marksOverride: '4',
      negativeOverride: '1',
    },
  ],
  targets: [
    { targetType: 'BATCH', targetId: 3n },
    { targetType: 'STUDENT', targetId: 11n },
  ],
  eligible: [11n, 5n, 7n],
  ...over,
});

describe('buildSnapshot', () => {
  it('produces a 64-character hex fingerprint', () => {
    expect(buildSnapshot(source()).fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  it('ignores the order of rules, targets and eligible students', () => {
    const a = buildSnapshot(source());
    const b = buildSnapshot(
      source({
        rules: [...source().rules].reverse(),
        targets: [...source().targets].reverse(),
        eligible: [7n, 11n, 5n],
      }),
    );
    expect(b.fingerprint).toBe(a.fingerprint);
  });

  it('treats equal decimals written differently as equal', () => {
    const a = buildSnapshot(source());
    const b = buildSnapshot(
      source({
        exam: { ...source().exam, totalMarks: 200, passMarks: '80', defaultMarks: '4.00' },
      }),
    );
    expect(b.fingerprint).toBe(a.fingerprint);
  });

  it('changes when anything submitted changes', () => {
    const base = buildSnapshot(source()).fingerprint;
    expect(buildSnapshot(source({ eligible: [5n, 7n] })).fingerprint).not.toBe(base);
    expect(
      buildSnapshot(source({ exam: { ...source().exam, instructions: 'Changed.' } })).fingerprint,
    ).not.toBe(base);
  });
});

describe('diffSnapshot', () => {
  const s = (over: Partial<SnapshotSource>) => buildSnapshot(source(over)).snapshot;
  const base = buildSnapshot(source()).snapshot;

  it('names nothing when equal', () => {
    expect(diffSnapshot(base, s({}))).toEqual([]);
  });

  it('names the schedule', () => {
    const later = new Date('2026-12-01T13:00:00.000Z');
    expect(diffSnapshot(base, s({ exam: { ...source().exam, windowEnd: later } }))).toEqual([
      'schedule',
    ]);
  });

  it('names marking, content, blueprint, assignments and roster', () => {
    expect(diffSnapshot(base, s({ exam: { ...source().exam, passMarks: '90' } }))).toEqual([
      'marking',
    ]);
    expect(diffSnapshot(base, s({ exam: { ...source().exam, name: 'Other' } }))).toEqual([
      'content',
    ]);
    expect(diffSnapshot(base, s({ rules: [source().rules[0]!] }))).toEqual(['blueprint']);
    expect(diffSnapshot(base, s({ targets: [] }))).toEqual(['assignments']);
    expect(diffSnapshot(base, s({ eligible: [5n, 7n, 11n, 12n] }))).toEqual(['roster']);
  });
});

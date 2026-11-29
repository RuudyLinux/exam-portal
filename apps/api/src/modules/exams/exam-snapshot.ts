import { createHash } from 'node:crypto';

/**
 * The canonical form of "the exam that was submitted for publication".
 *
 * Admin may publish only while the live exam still produces the same
 * fingerprint as the submitted version. Everything that decides what a student
 * sits, how it is marked, when, and who sits it is included; machine
 * configuration (SEB keys), ids, timestamps and status are not.
 *
 * Canonical means: decimals as fixed 2-place strings, dates as ISO strings,
 * bigints as strings, every list sorted, object keys sorted. So two equal exams
 * always hash the same, however the database happened to return them.
 */

type Decimalish = { toString(): string } | number | string;

export interface SnapshotSource {
  exam: {
    name: string;
    description: string | null;
    type: string;
    instructions: string | null;
    durationMinutes: number;
    windowStart: Date;
    windowEnd: Date;
    maxAttempts: number;
    totalQuestions: number;
    totalMarks: Decimalish;
    passMarks: Decimalish;
    defaultMarks: Decimalish;
    defaultNegativeMarks: Decimalish;
    multiCorrectPolicy: string;
    randomizeQuestions: boolean;
    randomizeOptions: boolean;
    allowBackNavigation: boolean;
    resultVisibility: string;
    showCorrectAnswers: boolean;
    showLeaderboard: boolean;
    requireSeb: boolean;
  };
  rules: {
    subjectId: number;
    chapterId: number | null;
    difficulty: string | null;
    questionCount: number;
    marksOverride: Decimalish | null;
    negativeOverride: Decimalish | null;
  }[];
  targets: { targetType: string; targetId: bigint | number | string }[];
  eligible: (bigint | number | string)[];
}

export type SnapshotGroup =
  'content' | 'marking' | 'schedule' | 'blueprint' | 'assignments' | 'roster';

export interface ExamSnapshot {
  content: Record<string, unknown>;
  marking: Record<string, unknown>;
  schedule: Record<string, unknown>;
  blueprint: Record<string, unknown>[];
  assignments: string[];
  roster: string[];
}

const GROUP_ORDER: SnapshotGroup[] = [
  'content',
  'marking',
  'schedule',
  'blueprint',
  'assignments',
  'roster',
];

const dec = (v: Decimalish): string => Number(v.toString()).toFixed(2);
const decOrNull = (v: Decimalish | null): string | null => (v === null ? null : dec(v));

/** JSON with object keys sorted at every level. */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)),
        )
      : v,
  );
}

export function buildSnapshot(src: SnapshotSource): {
  snapshot: ExamSnapshot;
  fingerprint: string;
} {
  const e = src.exam;
  const snapshot: ExamSnapshot = {
    content: {
      name: e.name,
      description: e.description,
      type: e.type,
      instructions: e.instructions,
      maxAttempts: e.maxAttempts,
      totalQuestions: e.totalQuestions,
      randomizeQuestions: e.randomizeQuestions,
      randomizeOptions: e.randomizeOptions,
      allowBackNavigation: e.allowBackNavigation,
      resultVisibility: e.resultVisibility,
      showCorrectAnswers: e.showCorrectAnswers,
      showLeaderboard: e.showLeaderboard,
      requireSeb: e.requireSeb,
    },
    marking: {
      totalMarks: dec(e.totalMarks),
      passMarks: dec(e.passMarks),
      defaultMarks: dec(e.defaultMarks),
      defaultNegativeMarks: dec(e.defaultNegativeMarks),
      multiCorrectPolicy: e.multiCorrectPolicy,
    },
    schedule: {
      durationMinutes: e.durationMinutes,
      windowStart: e.windowStart.toISOString(),
      windowEnd: e.windowEnd.toISOString(),
    },
    blueprint: src.rules
      .map((r) => ({
        subjectId: r.subjectId,
        chapterId: r.chapterId,
        difficulty: r.difficulty,
        questionCount: r.questionCount,
        marksOverride: decOrNull(r.marksOverride),
        negativeOverride: decOrNull(r.negativeOverride),
      }))
      .sort((a, b) => canonicalJson(a).localeCompare(canonicalJson(b))),
    assignments: src.targets.map((t) => `${t.targetType}:${t.targetId.toString()}`).sort(),
    roster: src.eligible
      .map((id) => BigInt(id))
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      .map((id) => id.toString()),
  };
  const fingerprint = createHash('sha256').update(canonicalJson(snapshot)).digest('hex');
  return { snapshot, fingerprint };
}

/** Which parts of a submitted exam differ between two snapshots, in a fixed order. */
export function diffSnapshot(a: ExamSnapshot, b: ExamSnapshot): SnapshotGroup[] {
  return GROUP_ORDER.filter((g) => canonicalJson(a[g]) !== canonicalJson(b[g]));
}

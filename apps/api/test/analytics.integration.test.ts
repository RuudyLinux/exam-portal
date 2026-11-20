/* eslint-disable @typescript-eslint/no-explicit-any --
 * Response bodies are untyped JSON in these tests. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import argon2 from 'argon2';
import { scoreQuestion } from '@exam/shared';

import { startLiveApp, type LiveApp } from './helpers/live-app';
import { ExamSessionService } from '../src/modules/exam-session/exam-session.service';
import type { QuestionSnapshot } from '../src/modules/exams/papers.service';

/**
 * Phase 8 gate (docs/05): every analytics number is reproducible by hand.
 *
 * The fixture is the same hand-worked six-student exam as the results suite, plus
 * a seventh student whose exam was terminated (so must count for nothing):
 *
 *   S1 19.5   S2 7.0   S3 4.5   S4 7.0   S5 -4.5   S6 0.0   (S7 terminated)
 *   max 19.5, pass mark 8; S1, S2 and S7 are in batch X, the rest in batch Y.
 *
 * Each figure is checked three ways: against arithmetic worked out here by hand;
 * against an independent recomputation in this file that reads the stored
 * snapshots and responses and uses the shared scoring function, not the
 * analytics SQL; and (in the docs) against SQL a person can run themselves.
 *
 * Opt-in with RUN_DB_TESTS=1.
 */
const enabled = process.env.RUN_DB_TESTS === '1' && !!process.env.DATABASE_URL;

const PAPER = {
  M1: { subject: 'M', multi: false, correct: ['A'], difficulty: 'EASY' },
  M2: { subject: 'M', multi: false, correct: ['C'], difficulty: 'MEDIUM' },
  M3: { subject: 'M', multi: true, correct: ['A', 'C'], difficulty: 'HARD' },
  P1: { subject: 'P', multi: false, correct: ['B'], difficulty: 'EASY' },
  P2: { subject: 'P', multi: false, correct: ['D'], difficulty: 'MEDIUM' },
  P3: { subject: 'P', multi: false, correct: ['A'], difficulty: 'MEDIUM' },
} as const;
type Tag = keyof typeof PAPER;

const ANSWERS: Record<string, Partial<Record<Tag, string[]>>> = {
  S1: { M1: ['A'], M2: ['C'], M3: ['A', 'C'], P1: ['B'], P2: ['D'], P3: ['A'] },
  S2: { M1: ['A'], M2: ['D'], M3: ['A'], P1: ['B'], P3: ['B'] },
  S3: { M1: ['A'], M3: ['A', 'B'], P1: ['C'], P2: ['C'], P3: ['A'] },
  S4: { M1: ['A'], M2: ['D'], M3: ['A'], P1: ['B'], P3: ['B'] },
  S5: { M1: ['B'], M2: ['B'], M3: ['B', 'D'], P1: ['C'], P2: ['C'], P3: ['B'] },
  S6: {},
  S7: { M1: ['A'], M2: ['C'] },
};
const BATCH_X = ['S1', 'S2', 'S7'];

describe.skipIf(!enabled)('analytics reproduce by hand (live API)', () => {
  let live: LiveApp;
  let examId = '';
  let batchX = 0;
  let batchY = 0;
  const subjects: Record<string, number> = {};
  const sessionOf: Record<string, string> = {};
  const questionIds: Record<string, string> = {};

  const get = async (who: string, path: string) => live.api(who, 'GET', path);
  const analytics = async (who = 'admin') => (await get(who, `/analytics/exams/${examId}`)).json;
  const questions = async (who = 'admin') =>
    (await get(who, `/analytics/exams/${examId}/questions`)).json as any[];
  const byTag = (qs: any[], tag: Tag) => qs.find((q) => q.questionId === questionIds[tag]);

  beforeAll(async () => {
    live = await startLiveApp();
    const { prisma, tag } = live;
    await live.makeUser('admin');
    await live.makeUser('staff');
    const adminId = live.creds.admin!.id;

    for (const [key, name] of [
      ['M', 'Maths'],
      ['P', 'Physics'],
    ] as const) {
      subjects[key] = (
        await prisma.subject.create({
          data: { code: `${tag}${key}`.toUpperCase().slice(0, 16), name },
        })
      ).id;
    }
    for (const [t, q] of Object.entries(PAPER)) {
      const created = await prisma.question.create({
        data: {
          subjectId: subjects[q.subject]!,
          type: q.multi ? 'MULTI_CORRECT' : 'SINGLE_CORRECT',
          difficulty: q.difficulty,
          status: 'ACTIVE',
          body: `AN-${t} ${tag} question`,
          createdById: adminId,
          options: {
            create: ['A', 'B', 'C', 'D'].map((letter, i) => ({
              body: `opt ${letter}`,
              isCorrect: (q.correct as readonly string[]).includes(letter),
              sortOrder: i,
            })),
          },
        },
      });
      questionIds[t] = created.id.toString();
    }

    const cls = await prisma.class.create({ data: { name: `${tag}-C`, academicYear: '2026' } });
    batchX = (await prisma.batch.create({ data: { classId: cls.id, name: `${tag}-X` } })).id;
    batchY = (await prisma.batch.create({ data: { classId: cls.id, name: `${tag}-Y` } })).id;
    for (const s of Object.keys(ANSWERS)) {
      const u = await prisma.user.create({
        data: {
          username: `${tag}_${s}`,
          fullName: `Analytics ${s}`,
          role: 'STUDENT',
          passwordHash: await argon2.hash('x', { type: argon2.argon2id }),
          student: {
            create: {
              studentCode: `${tag}-${s}`,
              classId: cls.id,
              batchId: BATCH_X.includes(s) ? batchX : batchY,
            },
          },
        },
      });
      await live.sessionFor(u.id, s);
    }
    const staff = await prisma.staffProfile.findFirstOrThrow({
      where: { userId: live.creds.staff!.id },
    });
    await prisma.staffBatchAssignment.create({ data: { staffId: staff.id, batchId: batchX } });

    const created = await live.api('admin', 'POST', '/exams', {
      name: `Analytics exam ${tag}`,
      durationMinutes: 60,
      windowStart: new Date(Date.now() - 600_000).toISOString(),
      windowEnd: new Date(Date.now() + 4 * 3_600_000).toISOString(),
      requireSeb: false,
      passMarks: 8,
      multiCorrectPolicy: 'PARTIAL_CREDIT',
      resultVisibility: 'MANUAL',
      rules: [
        { subjectId: subjects.M, questionCount: 3, marksOverride: 4, negativeOverride: 1 },
        { subjectId: subjects.P, questionCount: 3, marksOverride: 2.5, negativeOverride: 0.5 },
      ],
    });
    expect(created.status).toBe(201);
    examId = created.json.id;
    await live.api('admin', 'PUT', `/exams/${examId}/assignments`, {
      targets: [{ type: 'CLASS', id: String(cls.id) }],
    });
    expect((await live.api('admin', 'POST', `/exams/${examId}/publish`)).status).toBe(200);

    for (const s of Object.keys(ANSWERS)) {
      const r = await live.api(s, 'POST', '/exam-session/start', { examId });
      sessionOf[s] = r.json.sessionId;
      const view = (await live.api(s, 'GET', `/exam-session/${sessionOf[s]}`)).json;
      const writes = view.questions.flatMap((q: any) => {
        const t = (Object.keys(PAPER) as Tag[]).find((x) => q.body.startsWith(`AN-${x}`))!;
        const picks = ANSWERS[s]![t];
        if (!picks) return [];
        return [
          {
            paperQuestionId: q.paperQuestionId,
            selectedOptionIds: picks.map(
              (l) => q.options.find((o: any) => o.body === `opt ${l}`).id,
            ),
            marked: false,
            revision: 1,
            timeSpentMs: 4000,
          },
        ];
      });
      if (writes.length)
        await live.api(s, 'POST', `/exam-session/${sessionOf[s]}/response/bulk`, {
          responses: writes,
        });
      if (s === 'S6') {
        // Goes quiet and runs out of time.
        await live.prisma.examSession.update({
          where: { id: BigInt(sessionOf[s]!) },
          data: {
            startedAt: new Date(Date.now() - 3_600_000),
            endsAt: new Date(Date.now() - 2000),
          },
        });
        await live.app.get(ExamSessionService).autoSubmitExpired();
      } else if (s === 'S7') {
        const t = await live.api(
          'admin',
          'POST',
          `/monitoring/sessions/${sessionOf[s]}/terminate`,
          { reason: 'Caught using a second device' },
        );
        expect(t.status).toBe(200);
      } else {
        expect(
          (await live.api(s, 'POST', `/exam-session/${sessionOf[s]}/submit`, { confirm: true }))
            .status,
        ).toBe(200);
      }
    }
  }, 240_000);

  afterAll(async () => {
    if (examId)
      await live.api('admin', 'POST', `/exams/${examId}/cancel`, { reason: 'Test cleanup' });
    await live.prisma.user.updateMany({
      where: { username: { startsWith: `${live.tag}_S` } },
      data: { status: 'INACTIVE', deletedAt: new Date() },
    });
    await live.close();
  });

  // ── exam analytics ───────────────────────────────────────────────────────

  describe('participation and scores match the hand arithmetic', () => {
    it('counts who sat, who finished and who was terminated', async () => {
      const a = await analytics();
      expect(a.participation).toEqual({
        eligible: 7,
        started: 7,
        completed: 6,
        terminated: 1,
        notStarted: 0,
        participationPct: 100,
      });
    });

    it('computes mean, median, spread, extremes and pass rate over the six counted results', async () => {
      const { scores } = await analytics();
      // 19.5 + 7 + 4.5 + 7 - 4.5 + 0 = 33.5; 33.5 / 6 = 5.5833
      expect(scores.mean).toBe(5.58);
      // sorted: -4.5, 0, 4.5, 7, 7, 19.5 -> (4.5 + 7) / 2
      expect(scores.median).toBe(5.75);
      // population variance 331.7083 / 6 = 55.2847; square root 7.4354
      expect(scores.stddev).toBe(7.44);
      expect(scores.min).toBe(-4.5);
      expect(scores.max).toBe(19.5);
      expect(scores.passed).toBe(1); // only 19.5 reaches the pass mark of 8
      expect(scores.passPct).toBe(16.67);
      // (100 + 35.90 + 23.08 + 35.90 - 23.08 + 0) / 6 = 28.6333
      expect(scores.avgPercentage).toBe(28.63);
    });

    it('does not let the terminated attempt into any figure', async () => {
      const { scores, participation } = await analytics();
      // S7 answered two questions correctly (8 marks); counting it would move all of these.
      expect(participation.completed).toBe(6);
      expect(scores.max).toBe(19.5);
      expect(scores.mean).toBe(5.58);
    });

    it('bands scores in tens of percent, with negatives in the first band', async () => {
      // S1 100% -> 9; S2, S4 35.9% -> 3; S3 23.08% -> 2; S6 0% and S5 -23.08% -> 0
      expect((await analytics()).scores.bands).toEqual([2, 0, 1, 2, 0, 0, 0, 0, 0, 1]);
    });

    it('breaks the average down by subject', async () => {
      const { subjects: s } = await analytics();
      const by = (c: string) => s.find((x: any) => x.code.endsWith(c));
      // Maths: 12, 5, 3, 5, -3, 0 = 22 over 6; out of 12. Physics: 7.5, 2, 1.5, 2, -1.5, 0 = 11.5 over 6; out of 7.5.
      expect(by('M')).toMatchObject({ avgMarks: 3.67, maxMarks: 12, avgPercentage: 30.56 }); // 22/72
      expect(by('P')).toMatchObject({ avgMarks: 1.92, maxMarks: 7.5, avgPercentage: 25.56 }); // 11.5/45
    });

    it('compares batches, with the terminated student left out', async () => {
      const { batches } = await analytics();
      const x = batches.find((b: any) => b.name.endsWith('-X'));
      const y = batches.find((b: any) => b.name.endsWith('-Y'));
      expect(x).toMatchObject({ n: 2, mean: 13.25, passed: 1 }); // S1 19.5, S2 7; (19.5 + 7) / 2
      expect(x.avgPercentage).toBe(67.95); // (100 + 35.9) / 2
      expect(y).toMatchObject({ n: 4, mean: 1.75, passed: 0 }); // 4.5, 7, -4.5, 0
      expect(y.avgPercentage).toBeCloseTo(8.98, 1);
    });

    it('reports difficulty-wise accuracy over every question every counted student saw', async () => {
      const { difficulty } = await analytics();
      // 36 sightings: correct 12 (S1 6, S2 2, S3 2, S4 2), partial 2 (S2, S4), wrong 13, unanswered 9.
      const total = difficulty.reduce(
        (a: any, d: any) => ({
          shown: a.shown + d.shown,
          correct: a.correct + d.correct,
          partial: a.partial + d.partial,
          wrong: a.wrong + d.wrong,
          unanswered: a.unanswered + d.unanswered,
        }),
        { shown: 0, correct: 0, partial: 0, wrong: 0, unanswered: 0 },
      );
      expect(total).toEqual({ shown: 36, correct: 12, partial: 2, wrong: 13, unanswered: 9 });

      const by = (d: string) => difficulty.find((x: any) => x.difficulty === d);
      // EASY = M1 + P1 (12 sightings): M1 4 right, P1 3 right.
      expect(by('EASY')).toMatchObject({ shown: 12, correct: 7, accuracy: 58.33 });
      // MEDIUM = M2 + P2 + P3 (18): M2 1, P2 1, P3 2 right.
      expect(by('MEDIUM')).toMatchObject({ shown: 18, correct: 4, accuracy: 22.22 });
      // HARD = M3 (6): only S1 right, S2 and S4 partial.
      expect(by('HARD')).toMatchObject({ shown: 6, correct: 1, partial: 2, accuracy: 16.67 });
    });

    it("reports time used, in bands of the exam's duration", async () => {
      const { time } = await analytics();
      expect(time.durationSec).toBe(3600);
      expect(time.bands.reduce((a: number, b: number) => a + b, 0)).toBe(6);
      expect(time.avgSec).toBeGreaterThanOrEqual(0);
      // S6 used the whole hour (auto-submitted at the deadline): the last band.
      expect(time.bands[9]).toBeGreaterThanOrEqual(1);
    });
  });

  // ── question analysis ────────────────────────────────────────────────────

  describe('question-wise accuracy and distractors', () => {
    it('matches the hand count for every question', async () => {
      const qs = await questions();
      const expected: Record<Tag, [number, number, number, number]> = {
        // [correct, partial, wrong, unanswered] across the six counted students
        M1: [4, 0, 1, 1],
        M2: [1, 0, 3, 2],
        M3: [1, 2, 2, 1],
        P1: [3, 0, 2, 1],
        P2: [1, 0, 2, 3],
        P3: [2, 0, 3, 1],
      };
      for (const [t, [c, p, w, u]] of Object.entries(expected)) {
        const q = byTag(qs, t as Tag);
        expect([q.shown, q.correct, q.partial, q.wrong, q.unanswered], t).toEqual([6, c, p, w, u]);
        expect(q.accuracy, t).toBe(Math.round((c / 6) * 10000) / 100);
      }
    });

    it('agrees with an independent recomputation from the stored snapshots and responses', async () => {
      // No analytics SQL here: read what was stored and judge it with the shared scoring function.
      const counted = (
        await live.prisma.examResult.findMany({
          where: { examId: BigInt(examId), session: { status: { not: 'TERMINATED' } } },
          select: { sessionId: true },
        })
      ).map((r) => r.sessionId);
      expect(counted).toHaveLength(6);

      const tally: Record<
        string,
        { correct: number; partial: number; wrong: number; unanswered: number }
      > = {};
      for (const sessionId of counted) {
        const session = await live.prisma.examSession.findUniqueOrThrow({
          where: { id: sessionId },
          include: { paper: { include: { questions: true } }, responses: true },
        });
        for (const pq of session.paper.questions) {
          const snap = pq.snapshot as unknown as QuestionSnapshot;
          const sel = (
            session.responses.find((r) => r.paperQuestionId === pq.id)?.selectedOptionIds ?? []
          ).map(String);
          const out = scoreQuestion({
            type: snap.type as any,
            correctOptionIds: snap.correctOptionIds,
            selectedOptionIds: sel,
            marks: 4,
            negativeMarks: 1,
            policy: 'PARTIAL_CREDIT',
          }).outcome;
          const t = (tally[pq.questionId.toString()] ??= {
            correct: 0,
            partial: 0,
            wrong: 0,
            unanswered: 0,
          });
          if (out === 'CORRECT') t.correct++;
          else if (out === 'PARTIAL') t.partial++;
          else if (out === 'WRONG') t.wrong++;
          else t.unanswered++;
        }
      }
      for (const q of await questions())
        expect(
          { correct: q.correct, partial: q.partial, wrong: q.wrong, unanswered: q.unanswered },
          q.body,
        ).toEqual(tally[q.questionId]);
    });

    it('shows how many chose each option, so a popular wrong answer stands out', async () => {
      const m2 = byTag(await questions(), 'M2'); // key C
      const chosen = Object.fromEntries(m2.options.map((o: any) => [o.body, o.chosen]));
      // S1 picked C; S2 and S4 picked D; S5 picked B; nobody picked A.
      expect(chosen).toEqual({ 'opt A': 0, 'opt B': 1, 'opt C': 1, 'opt D': 2 });
      expect(m2.options.find((o: any) => o.isKey).body).toBe('opt C');
      expect(m2.options.find((o: any) => o.body === 'opt D')).toMatchObject({
        share: 33.33,
        isKey: false,
      });

      const m3 = byTag(await questions(), 'M3'); // multi-correct: A and C
      expect(
        m3.options
          .filter((o: any) => o.isKey)
          .map((o: any) => o.body)
          .sort(),
      ).toEqual(['opt A', 'opt C']);
      expect(Object.fromEntries(m3.options.map((o: any) => [o.body, o.chosen]))).toEqual({
        'opt A': 4,
        'opt B': 2,
        'opt C': 1,
        'opt D': 1,
      });
    });

    it('withholds discrimination when there are too few students to mean anything', async () => {
      for (const q of await questions()) expect(q.discrimination).toBeNull();
    });

    it('follows an answer-key correction, and marks the question as corrected', async () => {
      const m2Pq = await live.prisma.examPaperQuestion.findFirstOrThrow({
        where: { questionId: BigInt(questionIds.M2!), paper: { examId: BigInt(examId) } },
        include: { question: { include: { options: true } } },
      });
      const optD = m2Pq.question.options.find((o) => o.body === 'opt D')!.id.toString();
      await live.api('admin', 'PUT', `/exams/${examId}/key-overrides`, {
        questionId: questionIds.M2,
        correctOptionIds: [optD],
        reason: 'The key for M2 was wrong',
      });
      try {
        const m2 = byTag(await questions(), 'M2');
        // Now D is right: S2 and S4 are correct, S1 (C) is wrong; accuracy 2 of 6.
        expect(m2).toMatchObject({
          correct: 2,
          wrong: 2,
          unanswered: 2,
          accuracy: 33.33,
          keyCorrected: true,
        });
        expect(m2.options.find((o: any) => o.isKey).body).toBe('opt D');
      } finally {
        await live.api('admin', 'DELETE', `/exams/${examId}/key-overrides/${questionIds.M2}`);
      }
      expect(byTag(await questions(), 'M2')).toMatchObject({ correct: 1, keyCorrected: false });
    });
  });

  // ── leaderboard ──────────────────────────────────────────────────────────

  describe('the leaderboard', () => {
    it('ranks the counted students, ties sharing a place, the terminated one absent', async () => {
      const lb = (await get('admin', `/analytics/exams/${examId}/leaderboard?limit=20`)).json;
      expect(lb.map((r: any) => [r.studentCode.split('-').pop(), r.rank])).toEqual([
        ['S1', 1],
        ['S2', 2],
        ['S4', 2],
        ['S3', 4],
        ['S6', 5],
        ['S5', 6],
      ]);
      expect(lb[0]).toMatchObject({ marks: 19.5, maxMarks: 19.5, percentage: 100 });
      expect(
        (await get('admin', `/analytics/exams/${examId}/leaderboard?limit=3`)).json,
      ).toHaveLength(3);
      expect((await get('admin', `/analytics/exams/${examId}/leaderboard?limit=0`)).status).toBe(
        400,
      );
    });
  });

  // ── scope ────────────────────────────────────────────────────────────────

  describe('staff see only their own students, in every figure', () => {
    it('restricts the exam analytics to the supervised batch', async () => {
      const a = await analytics('staff');
      // Batch X on the roster: S1, S2 and the terminated S7.
      expect(a.participation).toEqual({
        eligible: 3,
        started: 3,
        completed: 2,
        terminated: 1,
        notStarted: 0,
        participationPct: 100,
      });
      expect(a.scores).toMatchObject({ mean: 13.25, max: 19.5, min: 7, passed: 1 });
      expect(a.batches).toHaveLength(1);
    });

    it('restricts the question analysis and the leaderboard the same way', async () => {
      const qs = await questions('staff');
      expect(byTag(qs, 'M1').shown).toBe(2);
      const lb = (await get('staff', `/analytics/exams/${examId}/leaderboard`)).json;
      expect(lb.map((r: any) => r.studentCode.split('-').pop())).toEqual(['S1', 'S2']);
    });

    it('is refused to everyone without result.view, and to a student', async () => {
      for (const path of [
        `/analytics/exams/${examId}`,
        `/analytics/exams/${examId}/questions`,
        `/analytics/exams/${examId}/leaderboard`,
        '/analytics/overview',
      ]) {
        expect((await get('S1', path)).status, path).toBe(403);
        expect((await get('anon', path)).status, path).toBe(401);
      }
      expect((await get('admin', '/analytics/exams/abc')).status).toBe(404);
    });
  });

  // ── across exams ─────────────────────────────────────────────────────────

  describe('the overview', () => {
    it('counts what exists and trends recent exams', async () => {
      // The trend lists the ten most recent windows. Other suites leave exams behind
      // in a shared database, so this exam is made the most recent before looking.
      await live.prisma.exam.update({
        where: { id: BigInt(examId) },
        data: { windowStart: new Date(Date.now() + 3_600_000) },
      });
      const o = (await get('admin', '/analytics/overview')).json;
      expect(o.students).toBeGreaterThanOrEqual(7);
      expect(o.exams.LIVE ?? 0).toBeGreaterThanOrEqual(1);
      const mine = o.trend.find((t: any) => t.examId === examId);
      expect(mine).toMatchObject({
        eligible: 7,
        completed: 6,
        avgPercentage: 28.63,
        passPct: 16.67,
      });
    });

    it('is scoped for staff: only exams they can see, with only their students', async () => {
      const o = (await get('staff', '/analytics/overview')).json;
      const mine = o.trend.find((t: any) => t.examId === examId);
      expect(mine).toMatchObject({ eligible: 3, completed: 2 });
    });
  });

  // ── what a student may see ───────────────────────────────────────────────

  describe("a student's own view", () => {
    it('shows no progress, and no leaderboard, before results are released', async () => {
      expect((await get('S1', '/student/analytics')).json.history).toEqual([]);
      expect((await get('S1', `/student/leaderboard/${examId}`)).status).toBe(403);
    });

    it('shows released results only, with subject strengths from the best attempt', async () => {
      await live.api('admin', 'POST', `/exams/${examId}/results/release`);
      const me = (await get('S2', '/student/analytics')).json;
      expect(me.history).toHaveLength(1);
      expect(me.history[0]).toMatchObject({
        marks: 7,
        maxMarks: 19.5,
        percentage: 35.9,
        passed: false,
      });
      // Maths 5 of 12 = 41.67%, Physics 2 of 7.5 = 26.67%: strongest subject first.
      expect(me.subjects.map((s: any) => [s.code.slice(-1), s.percentage])).toEqual([
        ['M', 41.67],
        ['P', 26.67],
      ]);
      expect(me.average).toBe(35.9);
    });

    it('shows a terminated student nothing', async () => {
      expect((await get('S7', '/student/analytics')).json.history).toEqual([]);
    });

    it('keeps the leaderboard closed until the examiner enables it and the exam has closed', async () => {
      expect((await get('S1', `/student/leaderboard/${examId}`)).status).toBe(403); // not enabled

      await live.prisma.exam.update({
        where: { id: BigInt(examId) },
        data: {
          windowStart: new Date(Date.now() - 7_200_000),
          windowEnd: new Date(Date.now() - 1000),
        },
      });
      await live.app.get(ExamSessionService).advanceExamLifecycle();
      expect(
        (await live.api('admin', 'PATCH', `/exams/${examId}`, { showLeaderboard: true })).status,
      ).toBe(200);

      const lb = (await get('S2', `/student/leaderboard/${examId}`)).json;
      expect(lb.top.map((r: any) => r.rank)).toEqual([1, 2, 2, 4, 5, 6]);
      expect(lb.me).toMatchObject({ rank: 2, marks: 7 });
      expect(lb.top.filter((r: any) => r.isMe)).toHaveLength(1);
      expect(lb.counted).toBe(6);
    });

    it('refuses the leaderboard to a student who did not sit the exam, or whose exam was terminated', async () => {
      expect((await get('S7', `/student/leaderboard/${examId}`)).status).toBe(403);
      expect((await get('staff', `/student/leaderboard/${examId}`)).status).toBe(403);
      expect((await get('S1', '/student/leaderboard/abc')).status).toBe(404);
      expect((await get('S1', '/student/leaderboard/999999999')).status).toBe(403);
    });

    it('gives staff and admin no access to the student routes', async () => {
      for (const who of ['admin', 'staff']) {
        expect((await get(who, '/student/analytics')).status).toBe(403);
      }
    });
  });
});

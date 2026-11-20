/* eslint-disable @typescript-eslint/no-explicit-any --
 * Response bodies are untyped JSON in these tests. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import argon2 from 'argon2';

import { startLiveApp, type LiveApp } from './helpers/live-app';
import { ExamSessionService } from '../src/modules/exam-session/exam-session.service';

/**
 * Phase 5 gate (docs/05): a hand-computed fixture exam (correct / wrong /
 * unanswered / multi-correct partial, with negative marking) matches the engine to
 * the decimal, and a student calling the review endpoint before release gets 403
 * with no key material in the body.
 *
 * THE FIXTURE (every figure below is worked by hand, not read back from the engine)
 *
 *   Maths   3 questions, +4 / -1:   M1 single (key A), M2 single (key C),
 *                                   M3 multi  (key A+C), partial credit
 *   Physics 3 questions, +2.5 / -0.5: P1 key B, P2 key D, P3 key A
 *   Maximum 3*4 + 3*2.5 = 19.5. Pass mark 8.
 *
 *   student  M1  M2   M3        P1  P2  P3     Maths  Physics  Total
 *   S1       A   C    A+C       B   D   A       +12    +7.5    19.5
 *   S2       A   D    A         B   -   B        +5     +2      7.0   (M3: 1 of 2 correct = +2)
 *   S3       A   -    A+B       C   C   A        +3     +1.5    4.5   (M3 has a wrong option = -1)
 *   S4       A   D    A         B   -   B        +5     +2      7.0   (ties S2)
 *   S5       B   B    B+D       C   C   B        -3     -1.5   -4.5
 *   S6       (starts, answers nothing, runs out of time)         0     0       0.0
 *
 *   Ranks: S1 1, S2 and S4 2 (tie), S3 4, S6 5, S5 6.   N = 6
 *   Percentile (share strictly below): S1 83.33, S2/S4 50, S3 33.33, S6 16.67, S5 0
 *
 * Opt-in with RUN_DB_TESTS=1.
 */
const enabled = process.env.RUN_DB_TESTS === '1' && !!process.env.DATABASE_URL;

const PAPER = {
  M1: { subject: 'M', multi: false, correct: ['A'] },
  M2: { subject: 'M', multi: false, correct: ['C'] },
  M3: { subject: 'M', multi: true, correct: ['A', 'C'] },
  P1: { subject: 'P', multi: false, correct: ['B'] },
  P2: { subject: 'P', multi: false, correct: ['D'] },
  P3: { subject: 'P', multi: false, correct: ['A'] },
} as const;
type Tag = keyof typeof PAPER;

const ANSWERS: Record<string, Partial<Record<Tag, string[]>>> = {
  S1: { M1: ['A'], M2: ['C'], M3: ['A', 'C'], P1: ['B'], P2: ['D'], P3: ['A'] },
  S2: { M1: ['A'], M2: ['D'], M3: ['A'], P1: ['B'], P3: ['B'] },
  S3: { M1: ['A'], M3: ['A', 'B'], P1: ['C'], P2: ['C'], P3: ['A'] },
  S4: { M1: ['A'], M2: ['D'], M3: ['A'], P1: ['B'], P3: ['B'] },
  S5: { M1: ['B'], M2: ['B'], M3: ['B', 'D'], P1: ['C'], P2: ['C'], P3: ['B'] },
  S6: {},
};

describe.skipIf(!enabled)('results, ranking, release and corrections (live API)', () => {
  let live: LiveApp;
  let examId = '';
  let classId = 0;
  let batchX = 0;
  let batchY = 0;
  const subjects: Record<string, number> = {};
  const sessionOf: Record<string, string> = {};
  const studentUser: Record<string, bigint> = {};

  const answerPaper = async (
    who: string,
    sessionId: string,
    spec: Partial<Record<Tag, string[]>>,
  ) => {
    const view = (await live.api(who, 'GET', `/exam-session/${sessionId}`)).json;
    const writes = view.questions.flatMap((q: any) => {
      const tag = (Object.keys(PAPER) as Tag[]).find((t) => q.body.startsWith(`FIX-${t}`))!;
      const picks = spec[tag];
      if (!picks) return [];
      const ids = picks.map((letter) => q.options.find((o: any) => o.body === `opt ${letter}`).id);
      return [
        {
          paperQuestionId: q.paperQuestionId,
          selectedOptionIds: ids,
          marked: false,
          revision: 1,
          timeSpentMs: 500,
        },
      ];
    });
    if (writes.length)
      await live.api(who, 'POST', `/exam-session/${sessionId}/response/bulk`, {
        responses: writes,
      });
  };

  const results = async (who = 'admin', query = '') =>
    (await live.api(who, 'GET', `/results/exams/${examId}?limit=100${query}`)).json;
  const rowOf = (json: any, student: string) =>
    json.data.find((r: any) => r.student.studentCode.endsWith(`-${student}`));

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

    // The pool is exactly the six fixture questions, so every paper is the same six.
    for (const [t, q] of Object.entries(PAPER)) {
      await prisma.question.create({
        data: {
          subjectId: subjects[q.subject]!,
          type: q.multi ? 'MULTI_CORRECT' : 'SINGLE_CORRECT',
          status: 'ACTIVE',
          body: `FIX-${t} ${tag} question`,
          explanation: `EXPLAIN-${t}`,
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
    }

    classId = (await prisma.class.create({ data: { name: `${tag}-C`, academicYear: '2026' } })).id;
    batchX = (await prisma.batch.create({ data: { classId, name: `${tag}-X` } })).id;
    batchY = (await prisma.batch.create({ data: { classId, name: `${tag}-Y` } })).id;
    for (const s of Object.keys(ANSWERS)) {
      const u = await prisma.user.create({
        data: {
          username: `${tag}_${s}`,
          fullName: s === 'S3' ? '=HYPERLINK("http://evil.example")' : `Fixture ${s}`,
          role: 'STUDENT',
          passwordHash: await argon2.hash('x', { type: argon2.argon2id }),
          student: {
            create: {
              studentCode: `${tag}-${s}`,
              classId,
              batchId: s === 'S1' || s === 'S2' ? batchX : batchY,
            },
          },
        },
      });
      studentUser[s] = u.id;
      await live.sessionFor(u.id, s);
    }
    const staff = await prisma.staffProfile.findFirstOrThrow({
      where: { userId: live.creds.staff!.id },
    });
    await prisma.staffBatchAssignment.create({ data: { staffId: staff.id, batchId: batchX } });

    const created = await live.api('admin', 'POST', '/exams', {
      name: `Fixture exam ${tag}`,
      durationMinutes: 60,
      requireSeb: false,
      windowStart: new Date(Date.now() - 600_000).toISOString(),
      windowEnd: new Date(Date.now() + 4 * 3_600_000).toISOString(),
      passMarks: 8,
      multiCorrectPolicy: 'PARTIAL_CREDIT',
      resultVisibility: 'MANUAL',
      showCorrectAnswers: false,
      rules: [
        { subjectId: subjects.M, questionCount: 3, marksOverride: 4, negativeOverride: 1 },
        { subjectId: subjects.P, questionCount: 3, marksOverride: 2.5, negativeOverride: 0.5 },
      ],
    });
    expect(created.status).toBe(201);
    examId = created.json.id;
    await live.api('admin', 'PUT', `/exams/${examId}/assignments`, {
      targets: [{ type: 'CLASS', id: String(classId) }],
    });
    expect((await live.api('admin', 'POST', `/exams/${examId}/publish`)).status).toBe(200);

    // Everyone sits; five submit, S6 just starts and goes quiet.
    for (const s of Object.keys(ANSWERS)) {
      const r = await live.api(s, 'POST', '/exam-session/start', { examId });
      expect(r.status).toBe(200);
      sessionOf[s] = r.json.sessionId;
      await answerPaper(s, sessionOf[s]!, ANSWERS[s]!);
      if (s !== 'S6')
        expect(
          (await live.api(s, 'POST', `/exam-session/${sessionOf[s]}/submit`, { confirm: true }))
            .status,
        ).toBe(200);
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

  // ── the engine against the hand-computed fixture ─────────────────────────

  describe('scoring matches the hand-computed fixture to the decimal', () => {
    const expected: Record<
      string,
      {
        total: number;
        maths: number;
        physics: number;
        correct: number;
        wrong: number;
        unanswered: number;
        pct: number;
      }
    > = {
      S1: { total: 19.5, maths: 12, physics: 7.5, correct: 6, wrong: 0, unanswered: 0, pct: 100 },
      S2: { total: 7, maths: 5, physics: 2, correct: 2, wrong: 2, unanswered: 1, pct: 35.9 },
      S3: { total: 4.5, maths: 3, physics: 1.5, correct: 2, wrong: 3, unanswered: 1, pct: 23.08 },
      S4: { total: 7, maths: 5, physics: 2, correct: 2, wrong: 2, unanswered: 1, pct: 35.9 },
      S5: {
        total: -4.5,
        maths: -3,
        physics: -1.5,
        correct: 0,
        wrong: 6,
        unanswered: 0,
        pct: -23.08,
      },
    };

    it.each(Object.keys(expected))('%s', async (s) => {
      const e = expected[s]!;
      const r = await live.prisma.examResult.findUniqueOrThrow({
        where: { sessionId: BigInt(sessionOf[s]!) },
        include: { breakdown: true },
      });
      expect(Number(r.marksObtained)).toBe(e.total);
      expect(Number(r.maxMarks)).toBe(19.5);
      expect(Number(r.percentage)).toBe(e.pct);
      expect(r.correctCount).toBe(e.correct);
      expect(r.incorrectCount).toBe(e.wrong);
      expect(r.unansweredCount).toBe(e.unanswered);
      expect(r.passed).toBe(e.total >= 8);

      const bySubject = Object.fromEntries(
        r.breakdown.map((b) => [b.subjectId, Number(b.marksObtained)]),
      );
      expect(bySubject[subjects.M!]).toBe(e.maths);
      expect(bySubject[subjects.P!]).toBe(e.physics);
    });

    it('counts a partial multi-correct answer as neither right nor wrong', async () => {
      // S2's M3 (just A of A+C) scored +2: it is in the total, not in correct or wrong.
      const r = await live.prisma.examResult.findUniqueOrThrow({
        where: { sessionId: BigInt(sessionOf.S2!) },
      });
      expect(r.correctCount + r.incorrectCount + r.unansweredCount).toBe(5); // 6 questions, 1 partial
    });
  });

  // ── a student sitting blocks release; auto-submit scores the silent one ───

  describe('release and the student view (phase gate)', () => {
    it('refuses to release while a student is still sitting', async () => {
      const r = await live.api('admin', 'POST', `/exams/${examId}/results/release`);
      expect(r.status).toBe(409);
      expect(r.json.error.message).toMatch(/1 student is still sitting/);
    });

    it('auto-submits the student who went quiet and scores them zero', async () => {
      await live.prisma.examSession.update({
        where: { id: BigInt(sessionOf.S6!) },
        data: { startedAt: new Date(Date.now() - 3_600_000), endsAt: new Date(Date.now() - 2000) },
      });
      await live.app.get(ExamSessionService).autoSubmitExpired();
      const r = await live.prisma.examResult.findUniqueOrThrow({
        where: { sessionId: BigInt(sessionOf.S6!) },
      });
      expect(Number(r.marksObtained)).toBe(0);
      expect(r.unansweredCount).toBe(6);
    });

    it('gives a student 403 and no key material from the review endpoint before release', async () => {
      for (const path of [
        `/student/results/${sessionOf.S1}/review`,
        `/student/results/${sessionOf.S1}`,
      ]) {
        const res = await fetch(`${live.base}/api/v1${path}`, {
          headers: { cookie: live.creds.S1!.cookie },
        });
        const text = await res.text();
        expect(res.status, path).toBe(403);
        // Nothing about the paper or the score may be in the body.
        for (const leak of [
          'FIX-',
          'opt A',
          'EXPLAIN',
          'correct',
          'isCorrect',
          'marksObtained',
          '19.5',
          'rank',
        ]) {
          expect(text, `${path} leaked "${leak}"`).not.toContain(leak);
        }
      }
      expect((await live.api('S1', 'GET', '/student/results')).json).toEqual([]);
      const summary = (await live.api('S1', 'GET', `/exam-session/${sessionOf.S1}/summary`)).json;
      expect(summary.result).toBeUndefined();
    });

    it("keeps one student out of another student's results", async () => {
      for (const path of [
        `/student/results/${sessionOf.S1}`,
        `/student/results/${sessionOf.S1}/review`,
      ]) {
        expect((await live.api('S2', 'GET', path)).status).toBe(403);
      }
    });

    it('releases by hand, rebuilding the rankings first', async () => {
      const r = await live.api('admin', 'POST', `/exams/${examId}/results/release`);
      expect(r.status).toBe(200);
      expect(r.json.released).toBe(true);
    });

    it('then shows a student their own score, and no rank until the exam has closed', async () => {
      const list = (await live.api('S1', 'GET', '/student/results')).json;
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({
        marksObtained: 19.5,
        maxMarks: 19.5,
        passed: true,
        reviewAvailable: false,
      });

      const detail = (await live.api('S2', 'GET', `/student/results/${sessionOf.S2}`)).json;
      expect(detail).toMatchObject({
        marksObtained: 7,
        maxMarks: 19.5,
        passed: false,
        rank: null,
        percentile: null,
      });
      expect(detail.breakdown.map((b: any) => b.marksObtained).sort()).toEqual([2, 5]);
    });

    it('still withholds the answer key when show_correct_answers is off', async () => {
      const res = await fetch(`${live.base}/api/v1/student/results/${sessionOf.S1}/review`, {
        headers: { cookie: live.creds.S1!.cookie },
      });
      const text = await res.text();
      expect(res.status).toBe(403);
      for (const leak of ['FIX-', 'opt A', 'EXPLAIN', 'isCorrect'])
        expect(text).not.toContain(leak);
    });

    it('shows the review with the key once both gates are open', async () => {
      expect(
        (await live.api('admin', 'PATCH', `/exams/${examId}`, { showCorrectAnswers: true })).status,
      ).toBe(200);
      const review = (await live.api('S2', 'GET', `/student/results/${sessionOf.S2}/review`)).json;
      expect(review).toHaveLength(6);

      const m3 = review.find((q: any) => q.body.startsWith('FIX-M3'));
      expect(m3.outcome).toBe('PARTIAL');
      expect(m3.score).toBe(2);
      expect(
        m3.options
          .filter((o: any) => o.correct)
          .map((o: any) => o.body)
          .sort(),
      ).toEqual(['opt A', 'opt C']);
      expect(m3.options.filter((o: any) => o.selected).map((o: any) => o.body)).toEqual(['opt A']);
      expect(m3.explanation).toBe('EXPLAIN-M3');

      const skipped = review.find((q: any) => q.body.startsWith('FIX-P2'));
      expect(skipped).toMatchObject({ outcome: 'UNANSWERED', score: 0 });
    });

    it('unreleasing hides it again, immediately', async () => {
      await live.api('admin', 'POST', `/exams/${examId}/results/unrelease`);
      expect((await live.api('S1', 'GET', `/student/results/${sessionOf.S1}`)).status).toBe(403);
      expect((await live.api('S1', 'GET', '/student/results')).json).toEqual([]);
      await live.api('admin', 'POST', `/exams/${examId}/results/release`);
    });
  });

  // ── ranking ──────────────────────────────────────────────────────────────

  describe('rank and percentile match the hand-computed standings', () => {
    it('ranks with ties sharing a place, and the next place skipped', async () => {
      const json = await results();
      const rank = (s: string) => rowOf(json, s).rank;
      expect([rank('S1'), rank('S2'), rank('S4'), rank('S3'), rank('S6'), rank('S5')]).toEqual([
        1, 2, 2, 4, 5, 6,
      ]);
    });

    it('computes percentile as the share scoring strictly lower', async () => {
      const json = await results();
      const pct = (s: string) => rowOf(json, s).percentile;
      expect([pct('S1'), pct('S2'), pct('S4'), pct('S3'), pct('S6'), pct('S5')]).toEqual([
        83.33, 50, 50, 33.33, 16.67, 0,
      ]);
    });

    it('orders the list by rank by default', async () => {
      const json = await results();
      expect(json.data.map((r: any) => r.rank)).toEqual([1, 2, 2, 4, 5, 6]);
    });

    it('computes the summary statistics by hand-checked arithmetic', async () => {
      const { stats } = await results();
      expect(stats).toMatchObject({
        attempted: 6,
        passed: 1,
        highest: 19.5,
        lowest: -4.5,
        median: 5.75,
        average: 5.58,
      });
      expect(stats.distribution.reduce((a: number, b: number) => a + b, 0)).toBe(6);
      expect(stats.distribution[9]).toBe(1); // S1, 100%
      expect(stats.distribution[0]).toBe(2); // S6 (0%) and S5 (-23%); S3 (23%) is band 2, S2/S4 (36%) band 3
      expect(stats.distribution[2]).toBe(1);
      expect(stats.distribution[3]).toBe(2);
    });

    it('breaks the average down by subject', async () => {
      const { stats } = await results();
      const by = (code: string) => stats.subjects.find((s: any) => s.code.endsWith(code));
      expect(by('M')).toMatchObject({ averageMarks: 3.67, maxMarks: 12 });
      expect(by('P')).toMatchObject({ averageMarks: 1.92, maxMarks: 7.5 });
    });

    it('shows a student their rank once the exam has closed', async () => {
      await live.prisma.exam.update({
        where: { id: BigInt(examId) },
        data: {
          windowStart: new Date(Date.now() - 7_200_000),
          windowEnd: new Date(Date.now() - 1000),
        },
      });
      await live.app.get(ExamSessionService).advanceExamLifecycle();
      expect(
        (await live.prisma.exam.findUniqueOrThrow({ where: { id: BigInt(examId) } })).status,
      ).toBe('CLOSED');

      const d = (await live.api('S2', 'GET', `/student/results/${sessionOf.S2}`)).json;
      expect(d).toMatchObject({ rank: 2, percentile: 50 });
    });
  });

  // ── adjustment ───────────────────────────────────────────────────────────

  describe('manual adjustment', () => {
    it("is admin-only, needs a real reason, and stays inside the exam's marks", async () => {
      const path = `/results/sessions/${sessionOf.S5}/adjust`;
      expect(
        (await live.api('staff', 'POST', path, { marks: 0, reason: 'Ruled a printing error' }))
          .status,
      ).toBe(403);
      expect(
        (await live.api('S5', 'POST', path, { marks: 0, reason: 'Ruled a printing error' })).status,
      ).toBe(403);
      expect((await live.api('admin', 'POST', path, { marks: 0 })).status).toBe(400);
      expect((await live.api('admin', 'POST', path, { marks: 0, reason: 'short' })).status).toBe(
        400,
      );
      expect(
        (await live.api('admin', 'POST', path, { marks: 99, reason: 'Far above the maximum' }))
          .status,
      ).toBe(400);
      expect(
        (await live.api('admin', 'POST', path, { marks: -4.5, reason: 'No change at all here' }))
          .status,
      ).toBe(400);
    });

    it('stores who, why, before and after; rebuilds the ranks; keeps raw and adjusted apart', async () => {
      const r = await live.api('admin', 'POST', `/results/sessions/${sessionOf.S5}/adjust`, {
        marks: 0,
        reason: 'Option wording was ambiguous; credit restored',
      });
      expect(r.status).toBe(200);
      expect(r.json).toMatchObject({ before: -4.5, after: 0, delta: 4.5 });

      const row = await live.prisma.examResult.findUniqueOrThrow({
        where: { sessionId: BigInt(sessionOf.S5!) },
        include: { history: true },
      });
      expect(Number(row.marksObtained)).toBe(0);
      expect(Number(row.adjustmentMarks)).toBe(4.5);
      expect(row.history).toHaveLength(1);
      expect(row.history[0]).toMatchObject({
        kind: 'ADJUST',
        reason: 'Option wording was ambiguous; credit restored',
      });
      expect(row.history[0]!.changedById).toBe(live.creds.admin!.id);

      // S5 (0) now ties S6 (0) for fifth place.
      const json = await results();
      expect([rowOf(json, 'S6').rank, rowOf(json, 'S5').rank]).toEqual([5, 5]);

      const detail = (await live.api('admin', 'GET', `/results/sessions/${sessionOf.S5}`)).json;
      expect(detail.history).toHaveLength(1);
      expect(detail.history[0]).toMatchObject({ marksBefore: -4.5, marksAfter: 0 });
    });
  });

  // ── re-evaluation and answer-key corrections ─────────────────────────────

  describe('re-evaluation with an answer-key correction', () => {
    let m2Question = '';
    let m2OptionD = '';

    it('refuses corrections that cannot apply', async () => {
      const pq = await live.prisma.examPaperQuestion.findFirstOrThrow({
        where: {
          paper: { examId: BigInt(examId) },
          snapshot: { path: ['body'], string_starts_with: 'FIX-M2' },
        },
        include: { question: { include: { options: true } } },
      });
      m2Question = pq.questionId.toString();
      m2OptionD = pq.question.options.find((o) => o.body === 'opt D')!.id.toString();

      const put = (b: object, who = 'admin') =>
        live.api(who, 'PUT', `/exams/${examId}/key-overrides`, b);
      const reason = 'The published key for M2 was wrong';
      expect(
        (await put({ questionId: m2Question, correctOptionIds: [m2OptionD], reason }, 'staff'))
          .status,
      ).toBe(403);
      expect(
        (await put({ questionId: '999999999', correctOptionIds: [m2OptionD], reason })).status,
      ).toBe(400);
      expect(
        (await put({ questionId: m2Question, correctOptionIds: ['999999999'], reason })).status,
      ).toBe(400);
      expect((await put({ questionId: m2Question, correctOptionIds: [], reason })).status).toBe(
        400,
      );
      expect(
        (await put({ questionId: m2Question, correctOptionIds: [m2OptionD], reason: 'bad' }))
          .status,
      ).toBe(400);
    });

    it('records the correction but changes no score until the exam is re-evaluated', async () => {
      const put = await live.api('admin', 'PUT', `/exams/${examId}/key-overrides`, {
        questionId: m2Question,
        correctOptionIds: [m2OptionD],
        reason: 'The published key for M2 was wrong',
      });
      expect(put.status).toBe(200);
      expect((await live.api('admin', 'GET', `/exams/${examId}/key-overrides`)).json).toHaveLength(
        1,
      );

      const s1 = await live.prisma.examResult.findUniqueOrThrow({
        where: { sessionId: BigInt(sessionOf.S1!) },
      });
      expect(Number(s1.marksObtained)).toBe(19.5);
    });

    it('needs a reason and the admin', async () => {
      const path = `/exams/${examId}/results/reevaluate`;
      expect(
        (await live.api('staff', 'POST', path, { reason: 'Answer key corrected' })).status,
      ).toBe(403);
      expect((await live.api('admin', 'POST', path, {})).status).toBe(400);
    });

    it('re-scores every result, keeps the manual adjustment, restamps the evaluator and rebuilds the ranks', async () => {
      // Pretend S1 was scored by an older evaluator, to prove the stamp is refreshed.
      await live.prisma.examResult.update({
        where: { sessionId: BigInt(sessionOf.S1!) },
        data: { evaluatorVersion: 'v1' },
      });

      const r = await live.api('admin', 'POST', `/exams/${examId}/results/reevaluate`, {
        reason: 'Answer key for M2 corrected to D',
      });
      expect(r.status).toBe(200);
      expect(r.json).toMatchObject({ evaluated: 6, changed: 3, evaluatorVersion: 'v2' });

      // M2's key is now D. S1 chose C: +4 becomes -1 (-5). S2 and S4 chose D: -1 becomes +4 (+5).
      // S3 skipped it, S5 chose B (still wrong), S6 skipped it: unchanged.
      const marks = async (s: string) =>
        Number(
          (
            await live.prisma.examResult.findUniqueOrThrow({
              where: { sessionId: BigInt(sessionOf[s]!) },
            })
          ).marksObtained,
        );
      expect(await Promise.all(['S1', 'S2', 'S3', 'S4', 'S5', 'S6'].map(marks))).toEqual([
        14.5, 12, 4.5, 12, 0, 0,
      ]);

      const s5 = await live.prisma.examResult.findUniqueOrThrow({
        where: { sessionId: BigInt(sessionOf.S5!) },
      });
      expect(Number(s5.adjustmentMarks)).toBe(4.5); // the person's decision survived
      expect(s5.revision).toBe(2);

      const s1 = await live.prisma.examResult.findUniqueOrThrow({
        where: { sessionId: BigInt(sessionOf.S1!) },
        include: { history: true },
      });
      expect(s1.evaluatorVersion).toBe('v2');
      expect(s1.history.at(-1)).toMatchObject({
        kind: 'REEVALUATE',
        reason: 'Answer key for M2 corrected to D',
      });
      expect(Number(s1.history.at(-1)!.marksBefore)).toBe(19.5);
      expect(Number(s1.history.at(-1)!.marksAfter)).toBe(14.5);

      // S2/S4 now pass (12 >= 8), and the standings are rebuilt: 14.5, 12, 12, 4.5, 0, 0.
      const json = await results();
      expect(json.data.map((x: any) => x.rank)).toEqual([1, 2, 2, 4, 5, 5]);
      expect(rowOf(json, 'S2').passed).toBe(true);
      expect(json.stats.passed).toBe(3);
    });

    it('marks the corrected question in the review, so the change is visible', async () => {
      const review = (await live.api('admin', 'GET', `/results/sessions/${sessionOf.S1}/review`))
        .json;
      const m2 = review.find((q: any) => q.body.startsWith('FIX-M2'));
      expect(m2).toMatchObject({ keyCorrected: true, outcome: 'WRONG', score: -1 });
      expect(m2.options.find((o: any) => o.correct).body).toBe('opt D');
    });

    it('can withdraw a correction', async () => {
      expect(
        (await live.api('admin', 'DELETE', `/exams/${examId}/key-overrides/${m2Question}`)).status,
      ).toBe(204);
      expect(
        (await live.api('admin', 'DELETE', `/exams/${examId}/key-overrides/${m2Question}`)).status,
      ).toBe(404);
      await live.api('admin', 'POST', `/exams/${examId}/results/reevaluate`, {
        reason: 'Correction withdrawn again',
      });
      const s1 = await live.prisma.examResult.findUniqueOrThrow({
        where: { sessionId: BigInt(sessionOf.S1!) },
      });
      expect(Number(s1.marksObtained)).toBe(19.5);
    });
  });

  // ── staff scope and export ───────────────────────────────────────────────

  describe('staff see only their own students', () => {
    it('lists, counts and averages only the batch the staff member supervises', async () => {
      const json = await results('staff');
      expect(json.data.map((r: any) => r.student.studentCode.split('-').pop()).sort()).toEqual([
        'S1',
        'S2',
      ]);
      expect(json.meta.total).toBe(2);
      expect(json.stats.attempted).toBe(2);
      expect(json.stats.highest).toBe(19.5);
    });

    it("refuses another batch's session, detail and review alike", async () => {
      for (const s of ['S3', 'S4', 'S5']) {
        expect(
          (await live.api('staff', 'GET', `/results/sessions/${sessionOf[s]}`)).status,
          s,
        ).toBe(403);
        expect(
          (await live.api('staff', 'GET', `/results/sessions/${sessionOf[s]}/review`)).status,
          s,
        ).toBe(403);
      }
      expect((await live.api('staff', 'GET', `/results/sessions/${sessionOf.S1}`)).status).toBe(
        200,
      );
    });

    it('needs the export grant, then exports only visible rows', async () => {
      expect((await live.api('staff', 'GET', `/results/exams/${examId}/export`)).status).toBe(403);
      const p = await live.prisma.permission.findUniqueOrThrow({
        where: { code: 'report.export' },
      });
      await live.prisma.userPermission.create({
        data: { userId: live.creds.staff!.id, permissionId: p.id, granted: true },
      });

      const csv = (await live.api('staff', 'GET', `/results/exams/${examId}/export`))
        .json as string;
      expect(csv.split('\r\n')[0]).toMatch(/^Rank,Percentile,Student ID/);
      expect(csv.split('\r\n').filter(Boolean)).toHaveLength(3); // header + S1 + S2
    });

    it('exports every row for the admin, with formulas in names defanged', async () => {
      const csv = (await live.api('admin', 'GET', `/results/exams/${examId}/export`))
        .json as string;
      const lines = csv.split('\r\n').filter(Boolean);
      expect(lines).toHaveLength(7);
      const s3 = lines.find((l) => l.includes('-S3,'))!;
      expect(s3).toContain(`'=HYPERLINK`); // would otherwise run as a formula in a spreadsheet
      expect(s3).not.toMatch(/,=HYPERLINK/);
    });

    it('and a student can reach none of the staff routes', async () => {
      for (const path of [
        `/results/exams/${examId}`,
        `/results/sessions/${sessionOf.S1}`,
        `/results/sessions/${sessionOf.S1}/review`,
        `/results/exams/${examId}/export`,
        `/exams/${examId}/key-overrides`,
      ]) {
        expect((await live.api('S1', 'GET', path)).status, path).toBe(403);
      }
      for (const [path, body] of [
        [`/exams/${examId}/results/release`, {}],
        [`/exams/${examId}/results/reevaluate`, { reason: 'Student trying this on' }],
        [
          `/results/sessions/${sessionOf.S1}/adjust`,
          { marks: 19.5, reason: 'Student trying this on' },
        ],
      ] as const) {
        expect((await live.api('S1', 'POST', path, body)).status, path).toBe(403);
      }
    });
  });

  describe('release rules', () => {
    it.each([
      ['IMMEDIATE', null, new Date(Date.now() + 3600_000), true],
      ['AFTER_WINDOW', null, new Date(Date.now() + 3600_000), false],
      ['AFTER_WINDOW', null, new Date(Date.now() - 3600_000), true],
      ['MANUAL', null, new Date(), false],
      ['MANUAL', new Date(), new Date(), true],
      ['HIDDEN', new Date(), new Date(Date.now() - 3600_000), false],
    ])(
      '%s (published=%s, windowEnd=%s) releases: %s',
      (visibility, published, windowEnd, expected) => {
        expect(
          ExamSessionService.resultsReleased({
            resultVisibility: visibility,
            resultsPublishedAt: published,
            windowEnd,
          }),
        ).toBe(expected);
      },
    );

    it('lets an admin change only how results are shown once the exam has closed', async () => {
      expect(
        (await live.api('admin', 'PATCH', `/exams/${examId}`, { durationMinutes: 5 })).status,
      ).toBe(409);
      expect(
        (await live.api('admin', 'PATCH', `/exams/${examId}`, { name: 'Renamed after closing' }))
          .status,
      ).toBe(409);
      expect(
        (await live.api('staff', 'PATCH', `/exams/${examId}`, { showCorrectAnswers: false }))
          .status,
      ).toBe(403);
      expect(
        (await live.api('admin', 'PATCH', `/exams/${examId}`, { showCorrectAnswers: true })).status,
      ).toBe(200);
    });

    it('refuses manual release for an exam that releases by rule', async () => {
      await live.api('admin', 'PATCH', `/exams/${examId}`, { resultVisibility: 'IMMEDIATE' });
      const r = await live.api('admin', 'POST', `/exams/${examId}/results/release`);
      expect(r.status).toBe(409);
      expect(r.json.error.message).toMatch(/releases results by rule/);
    });
  });
});

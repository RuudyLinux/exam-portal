/* eslint-disable @typescript-eslint/no-explicit-any, no-restricted-syntax --
 * Fixtures write answer keys (`isCorrect: true`) as test data, which the
 * restricted-syntax rule (a guard for student-facing reads) is not about.
 * Response bodies are untyped JSON. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import argon2 from 'argon2';

import { startLiveApp, type LiveApp } from './helpers/live-app';
import { ExamSessionService } from '../src/modules/exam-session/exam-session.service';
import type { QuestionSnapshot } from '../src/modules/exams/papers.service';

/**
 * Phase 4 gate (docs/05), exercised against the live API:
 *  - kill the browser mid-exam, reopen: identical paper, order, answers, reduced timer;
 *  - answer offline, reconnect: every write lands exactly once;
 *  - double-click Start in two tabs: one session, one paper;
 *  - let the clock expire with nobody connected: auto-submitted and scored.
 *
 * The two browser-only halves (an actual closed tab, an unplugged cable) are
 * covered by their server-side equivalents here and by the client queue's unit
 * tests; they still need a manual run on real machines.
 *
 * Papers and sessions are append-only by design, so a run leaves its exam,
 * sessions and papers behind (cancelled, with users deactivated). Every run uses
 * a unique tag so runs never collide.
 */
const enabled = process.env.RUN_DB_TESTS === '1' && !!process.env.DATABASE_URL;

describe.skipIf(!enabled)('student exam engine (live API)', () => {
  let live: LiveApp;
  let examId = '';
  let futureExamId = '';
  let subjectId = 0;
  let batchId = 0;
  let classId = 0;
  const students: { key: string; studentId: bigint; userId: bigint }[] = [];
  let next = 0;

  const QUESTIONS = 20;

  /** Each test takes a fresh student so attempts never interfere. */
  const take = () => {
    const s = students[next++];
    if (!s) throw new Error('ran out of fixture students');
    return s.key;
  };

  const start = (who: string, id = examId) =>
    live.api(who, 'POST', '/exam-session/start', { examId: id });

  const begin = async (who = take()) => {
    const r = await start(who);
    expect(r.status).toBe(200);
    const view = await live.api(who, 'GET', `/exam-session/${r.json.sessionId}`);
    return { who, id: r.json.sessionId as string, view: view.json };
  };

  /** Reads the frozen key straight from the stored snapshot, as the evaluator does. */
  const keyOf = async (sessionId: string) => {
    const session = await live.prisma.examSession.findUniqueOrThrow({
      where: { id: BigInt(sessionId) },
    });
    const rows = await live.prisma.examPaperQuestion.findMany({
      where: { paperId: session.paperId },
      orderBy: { position: 'asc' },
    });
    return rows.map((r) => ({
      id: r.id.toString(),
      correct: (r.snapshot as unknown as QuestionSnapshot).correctOptionIds,
      options: r.optionOrder.map((o) => o.toString()),
    }));
  };

  const answer = (pq: string, selected: string[], revision: number, extra: object = {}) => ({
    paperQuestionId: pq,
    selectedOptionIds: selected,
    marked: false,
    revision,
    timeSpentMs: 1000,
    ...extra,
  });

  beforeAll(async () => {
    live = await startLiveApp();
    const { prisma, tag } = live;
    await live.makeUser('admin');
    await live.makeUser('staff');
    const adminId = live.creds.admin!.id;

    subjectId = (
      await prisma.subject.create({
        data: { code: `${tag}S`.toUpperCase().slice(0, 16), name: 'Engine subject' },
      })
    ).id;
    for (let i = 0; i < 30; i++) {
      await prisma.question.create({
        data: {
          subjectId,
          difficulty: 'MEDIUM',
          status: 'ACTIVE',
          body: `Engine question ${i} ${tag} $x_${i}$`,
          explanation: `SECRET-EXPLANATION-${i}`,
          createdById: adminId,
          options: {
            create: [0, 1, 2, 3].map((k) => ({
              body: `option ${k}`,
              isCorrect: k === 2,
              sortOrder: k,
            })),
          },
        },
      });
    }

    classId = (await prisma.class.create({ data: { name: `${tag}-C`, academicYear: '2026' } })).id;
    batchId = (await prisma.batch.create({ data: { classId, name: `${tag}-B` } })).id;
    for (let i = 0; i < 40; i++) {
      const u = await prisma.user.create({
        data: {
          username: `${tag}_e${i}`,
          fullName: `Engine student ${i}`,
          role: 'STUDENT',
          passwordHash: await argon2.hash('x', { type: argon2.argon2id }),
          student: { create: { studentCode: `${tag}-E${i}`, classId, batchId } },
        },
        include: { student: true },
      });
      const key = `stu${i}`;
      await live.sessionFor(u.id, key);
      students.push({ key, studentId: u.student!.id, userId: u.id });
    }

    const window = (startMin: number, endMin: number) => ({
      windowStart: new Date(Date.now() + startMin * 60_000).toISOString(),
      windowEnd: new Date(Date.now() + endMin * 60_000).toISOString(),
    });
    const make = async (name: string, w: object, extra: object = {}) => {
      const created = await live.api('admin', 'POST', '/exams', {
        name,
        durationMinutes: 60,
        ...w,
        requireSeb: false, // these tests are about the engine, not Safe Exam Browser
        passMarks: 0,
        resultVisibility: 'MANUAL',
        rules: [{ subjectId, questionCount: QUESTIONS }],
        ...extra,
      });
      expect(created.status).toBe(201);
      const id = created.json.id as string;
      await live.api('admin', 'PUT', `/exams/${id}/assignments`, {
        targets: [{ type: 'BATCH', id: String(batchId) }],
      });
      const published = await live.api('admin', 'POST', `/exams/${id}/publish`);
      expect(published.status).toBe(200);
      return id;
    };

    examId = await make(`Engine exam ${tag}`, window(-10, 180));
    futureExamId = await make(`Future exam ${tag}`, window(60, 240));
  }, 180_000);

  afterAll(async () => {
    // Exams with sessions cannot be deleted (append-only references), so close them out.
    for (const id of [examId, futureExamId]) {
      if (id) await live.api('admin', 'POST', `/exams/${id}/cancel`, { reason: 'Test cleanup' });
    }
    await live.prisma.user.updateMany({
      where: { username: { startsWith: `${live.tag}_e` } },
      data: { status: 'INACTIVE', deletedAt: new Date() },
    });
    await live.close();
  });

  // ── listing and instructions ─────────────────────────────────────────────

  describe('exam list and instructions', () => {
    it('lists the exam as available, with attempts and no answer material', async () => {
      const r = await live.api(take(), 'GET', '/student/exams');
      expect(r.status).toBe(200);
      const exam = r.json.find((e: any) => e.examId === examId);
      expect(exam).toMatchObject({
        phase: 'AVAILABLE',
        attemptsLeft: 1,
        attemptsUsed: 0,
        activeSessionId: null,
      });
      const future = r.json.find((e: any) => e.examId === futureExamId);
      expect(future.phase).toBe('UPCOMING');
    });

    it('serves instructions to an eligible student and refuses everyone else', async () => {
      const ok = await live.api(take(), 'GET', `/student/exams/${examId}/instructions`);
      expect(ok.status).toBe(200);
      expect(ok.json.marking).toMatchObject({ correct: 4, incorrect: 1 });

      // A student who is not on the roster.
      const stranger = await live.prisma.user.create({
        data: {
          username: `${live.tag}_outsider`,
          fullName: 'Outsider',
          role: 'STUDENT',
          passwordHash: 'x',
          student: { create: { studentCode: `${live.tag}-OUT` } },
        },
      });
      await live.sessionFor(stranger.id, 'outsider');
      const list = await live.api('outsider', 'GET', '/student/exams');
      expect(list.json).toEqual([]);
      const denied = await live.api('outsider', 'GET', `/student/exams/${examId}/instructions`);
      expect(denied.status).toBe(403);
      expect(denied.json.error.code).toBe('NOT_ELIGIBLE');
      expect((await start('outsider')).json.error.code).toBe('NOT_ELIGIBLE');
    });

    it('only students may use the runtime routes', async () => {
      for (const who of ['admin', 'staff']) {
        expect((await live.api(who, 'GET', '/student/exams')).status).toBe(403);
        expect((await start(who)).status).toBe(403);
        expect((await live.api(who, 'GET', '/exam-session/1')).status).toBe(403);
      }
      expect((await live.api('anon', 'GET', '/student/exams')).status).toBe(401);
      expect((await live.api('anon', 'POST', '/exam-session/start', { examId })).status).toBe(401);
    });
  });

  // ── start, resume, double start ──────────────────────────────────────────

  describe('starting and resuming (phase gate)', () => {
    it('creates a session and a frozen paper, with no answer key in the response', async () => {
      const { view, id } = await begin();
      expect(view.session).toMatchObject({
        status: 'IN_PROGRESS',
        durationMinutes: 60,
        totalMarks: QUESTIONS * 4,
      });
      expect(view.questions).toHaveLength(QUESTIONS);
      expect(view.responses).toHaveLength(QUESTIONS);
      expect(view.responses.every((r: any) => r.state === 'NOT_VISITED' && r.revision === 0)).toBe(
        true,
      );
      expect(view.session.remainingSec).toBeGreaterThan(3500);
      expect(view.session.remainingSec).toBeLessThanOrEqual(3600);

      const raw = JSON.stringify(view);
      for (const forbidden of [
        'isCorrect',
        'correctOptionIds',
        'explanation',
        'SECRET-EXPLANATION',
      ]) {
        expect(raw).not.toContain(forbidden);
      }
      expect(new Set(view.questions.map((q: any) => q.paperQuestionId)).size).toBe(QUESTIONS);
      expect(id).toMatch(/^\d+$/);
    });

    it('double-clicking Start, even from many tabs at once, yields one session and one paper', async () => {
      const who = take();
      const responses = await Promise.all(Array.from({ length: 8 }, () => start(who)));

      expect(responses.every((r) => r.status === 200)).toBe(true);
      const ids = new Set(responses.map((r) => r.json.sessionId));
      expect(ids.size).toBe(1);
      expect(responses.filter((r) => r.json.resumed === false)).toHaveLength(1);

      const student = students.find((s) => s.key === who)!;
      expect(
        await live.prisma.examSession.count({
          where: { studentId: student.studentId, examId: BigInt(examId) },
        }),
      ).toBe(1);
      expect(
        await live.prisma.examPaper.count({
          where: { studentId: student.studentId, examId: BigInt(examId) },
        }),
      ).toBe(1);
    });

    it('reopening after the browser dies returns the identical paper, order, answers and a reduced timer', async () => {
      const { who, id, view } = await begin();
      const key = await keyOf(id);
      await live.api(
        who,
        'POST',
        `/exam-session/${id}/response`,
        answer(key[0]!.id, [key[0]!.options[1]!], 1),
      );
      await live.api(
        who,
        'POST',
        `/exam-session/${id}/response`,
        answer(key[1]!.id, [], 1, { marked: true }),
      );

      // "Reopen": a new start call and a fresh read, as a restarted browser would make.
      await new Promise((r) => setTimeout(r, 1100));
      const again = await start(who);
      expect(again.json).toMatchObject({ sessionId: id, resumed: true });
      const reopened = (await live.api(who, 'GET', `/exam-session/${id}`)).json;

      expect(reopened.questions).toEqual(view.questions); // same questions, same order, same option order
      expect(reopened.responses.find((r: any) => r.paperQuestionId === key[0]!.id)).toMatchObject({
        selectedOptionIds: [key[0]!.options[1]],
        state: 'ANSWERED',
        revision: 1,
      });
      expect(reopened.responses.find((r: any) => r.paperQuestionId === key[1]!.id).state).toBe(
        'MARKED',
      );
      expect(reopened.session.remainingSec).toBeLessThan(view.session.remainingSec);
    });

    it('gives different students different papers from the same blueprint', async () => {
      const a = await begin();
      const b = await begin();
      const ids = (v: any) => v.questions.map((q: any) => q.body).join('|');
      expect(ids(a.view)).not.toBe(ids(b.view));
      expect(a.view.questions).toHaveLength(b.view.questions.length);
    });

    it('refuses a start before the window opens and after it closes', async () => {
      const early = await start(take(), futureExamId);
      expect(early.status).toBe(409);
      expect(early.json.error.code).toBe('EXAM_NOT_STARTED');

      const who = take();
      await live.prisma.exam.update({
        where: { id: BigInt(examId) },
        data: { windowEnd: new Date(Date.now() - 1000) },
      });
      try {
        const late = await start(who);
        expect(late.json.error.code).toBe('EXAM_WINDOW_CLOSED');
      } finally {
        await live.prisma.exam.update({
          where: { id: BigInt(examId) },
          data: { windowEnd: new Date(Date.now() + 180 * 60_000) },
        });
      }
    });

    it('moves the exam to LIVE on the first start', async () => {
      const exam = await live.prisma.exam.findUniqueOrThrow({ where: { id: BigInt(examId) } });
      expect(exam.status).toBe('LIVE');
    });
  });

  // ── saving answers ───────────────────────────────────────────────────────

  describe('saving answers', () => {
    it('derives the palette state from what was selected, never from the client', async () => {
      const { who, id } = await begin();
      const key = await keyOf(id);
      const save = (i: number, selected: string[], marked: boolean, rev: number) =>
        live.api(
          who,
          'POST',
          `/exam-session/${id}/response`,
          answer(key[i]!.id, selected, rev, { marked }),
        );

      expect((await save(0, [key[0]!.options[0]!], false, 1)).json.status).toBe('applied');
      expect((await save(1, [key[1]!.options[0]!], true, 1)).json.status).toBe('applied');
      expect((await save(2, [], true, 1)).json.status).toBe('applied');
      expect((await save(3, [], false, 1)).json.status).toBe('applied');

      const state = (await live.api(who, 'GET', `/exam-session/${id}`)).json.responses;
      const of = (i: number) => state.find((r: any) => r.paperQuestionId === key[i]!.id).state;
      expect([of(0), of(1), of(2), of(3), of(4)]).toEqual([
        'ANSWERED',
        'ANSWERED_MARKED',
        'MARKED',
        'NOT_ANSWERED',
        'NOT_VISITED',
      ]);
    });

    it('applies a write once: a retry is a duplicate, an older revision is stale', async () => {
      const { who, id } = await begin();
      const key = await keyOf(id);
      const pq = key[0]!.id;
      const send = (sel: string[], rev: number) =>
        live.api(who, 'POST', `/exam-session/${id}/response`, answer(pq, sel, rev));

      expect((await send([key[0]!.options[0]!], 2)).json.status).toBe('applied');
      expect((await send([key[0]!.options[0]!], 2)).json.status).toBe('duplicate');

      const stale = await send([key[0]!.options[3]!], 1);
      expect(stale.json.status).toBe('stale');
      expect(stale.json.current).toMatchObject({
        revision: 2,
        selectedOptionIds: [key[0]!.options[0]],
      });

      // Same revision, different content: not a retry, and not applied.
      expect((await send([key[0]!.options[3]!], 2)).json.status).toBe('stale');

      const events = await live.prisma.responseEvent.count({
        where: { sessionId: BigInt(id), paperQuestionId: BigInt(pq), action: 'SAVE' },
      });
      expect(events).toBe(1);
    });

    it('rejects options that are not on the question, and several options for a single-answer one', async () => {
      const { who, id } = await begin();
      const key = await keyOf(id);
      const send = (sel: string[]) =>
        live.api(who, 'POST', `/exam-session/${id}/response`, answer(key[0]!.id, sel, 1));

      expect((await send(['999999999'])).json.status).toBe('invalid');
      // An option belonging to a different question.
      expect((await send([key[1]!.options[0]!])).json.status).toBe('invalid');
      expect((await send([key[0]!.options[0]!, key[0]!.options[1]!])).json.status).toBe('invalid');
      expect((await send([key[0]!.options[0]!])).json.status).toBe('applied');
    });

    it("will not write to another student's paper question, or into another student's session", async () => {
      const mine = await begin();
      const theirs = await begin();
      const theirKey = await keyOf(theirs.id);
      const myKey = await keyOf(mine.id);

      // Their paper question id, sent to my session.
      const cross = await live.api(
        mine.who,
        'POST',
        `/exam-session/${mine.id}/response`,
        answer(theirKey[0]!.id, [theirKey[0]!.options[0]!], 1),
      );
      expect(cross.json.status).toBe('invalid');

      // My credentials, their session.
      for (const [method, path, body] of [
        ['GET', `/exam-session/${theirs.id}`, undefined],
        ['GET', `/exam-session/${theirs.id}/clock`, undefined],
        ['POST', `/exam-session/${theirs.id}/response`, answer(theirKey[0]!.id, [], 1)],
        [
          'POST',
          `/exam-session/${theirs.id}/response/bulk`,
          { responses: [answer(theirKey[0]!.id, [], 1)] },
        ],
        ['POST', `/exam-session/${theirs.id}/heartbeat`, {}],
        ['POST', `/exam-session/${theirs.id}/security-event`, { type: 'WINDOW_BLUR' }],
        ['POST', `/exam-session/${theirs.id}/submit`, { confirm: true }],
        ['GET', `/exam-session/${theirs.id}/summary`, undefined],
      ] as const) {
        expect((await live.api(mine.who, method, path, body)).status, `${method} ${path}`).toBe(
          403,
        );
      }
      expect(myKey).toHaveLength(QUESTIONS);
    });

    it('lands every offline write exactly once when the buffer is replayed, even if replayed twice', async () => {
      const { who, id } = await begin();
      const key = await keyOf(id);
      const queue = [0, 1, 2].map((i) => answer(key[i]!.id, [key[i]!.options[1]!], 1));

      const first = await live.api(who, 'POST', `/exam-session/${id}/response/bulk`, {
        responses: queue,
      });
      expect(first.status).toBe(200);
      expect(first.json.results.map((r: any) => r.status)).toEqual([
        'applied',
        'applied',
        'applied',
      ]);

      // The browser was unsure the first replay succeeded and sends it again.
      const second = await live.api(who, 'POST', `/exam-session/${id}/response/bulk`, {
        responses: queue,
      });
      expect(second.json.results.map((r: any) => r.status)).toEqual([
        'duplicate',
        'duplicate',
        'duplicate',
      ]);

      const events = await live.prisma.responseEvent.count({
        where: { sessionId: BigInt(id), action: 'SAVE' },
      });
      expect(events).toBe(3);

      const view = (await live.api(who, 'GET', `/exam-session/${id}`)).json;
      expect(view.responses.filter((r: any) => r.state === 'ANSWERED')).toHaveLength(3);
    });

    it('applies a mixed buffer correctly: newer wins, stale is reported, bad items do not poison the rest', async () => {
      const { who, id } = await begin();
      const key = await keyOf(id);
      const pq = key[0]!.id;

      const out = await live.api(who, 'POST', `/exam-session/${id}/response/bulk`, {
        responses: [
          answer(pq, [key[0]!.options[0]!], 1),
          answer(pq, [key[0]!.options[2]!], 3),
          answer(pq, [key[0]!.options[1]!], 2), // arrives late: older than 3
          answer('999999999', [], 1), // not on this paper
          answer(key[1]!.id, [key[1]!.options[0]!], 1),
        ],
      });
      expect(out.json.results.map((r: any) => r.status)).toEqual([
        'applied',
        'applied',
        'stale',
        'invalid',
        'applied',
      ]);

      const view = (await live.api(who, 'GET', `/exam-session/${id}`)).json;
      expect(view.responses.find((r: any) => r.paperQuestionId === pq).selectedOptionIds).toEqual([
        key[0]!.options[2],
      ]);
    });

    it('validates the request shape', async () => {
      const { who, id } = await begin();
      const key = await keyOf(id);
      const post = (b: object) => live.api(who, 'POST', `/exam-session/${id}/response`, b);
      expect((await post({ ...answer(key[0]!.id, [], 0) })).status).toBe(400); // revision starts at 1
      expect((await post({ ...answer(key[0]!.id, [], 1), marked: 'yes' })).status).toBe(400);
      expect(
        (await post({ paperQuestionId: 'abc', selectedOptionIds: [], marked: false, revision: 1 }))
          .status,
      ).toBe(400);
      expect(
        (await live.api(who, 'POST', `/exam-session/${id}/response/bulk`, { responses: [] }))
          .status,
      ).toBe(400);
    });
  });

  // ── clock, heartbeat, events ─────────────────────────────────────────────

  describe('clock, heartbeat and security events', () => {
    it('is the only time source, reflects extra time, and reduces as time passes', async () => {
      const { who, id } = await begin();
      const a = (await live.api(who, 'GET', `/exam-session/${id}/clock`)).json;
      expect(a.status).toBe('IN_PROGRESS');
      expect(a.remainingSec).toBeLessThanOrEqual(3600);

      await live.prisma.examSession.update({
        where: { id: BigInt(id) },
        data: { extraTimeMinutes: 15 },
      });
      const b = (await live.api(who, 'GET', `/exam-session/${id}/clock`)).json;
      expect(b.remainingSec - a.remainingSec).toBeGreaterThanOrEqual(15 * 60 - 3);
    });

    it('caps the session at the window end when that is sooner than the duration', async () => {
      const exam = await make1HourWindowExam();
      const who = take();
      const r = await start(who, exam);
      const view = (await live.api(who, 'GET', `/exam-session/${r.json.sessionId}`)).json;
      expect(view.session.remainingSec).toBeLessThanOrEqual(30 * 60 + 2);
      expect(view.session.remainingSec).toBeGreaterThan(28 * 60);
    });

    it('records liveness on heartbeat and returns the clock', async () => {
      const { who, id } = await begin();
      const r = await live.api(who, 'POST', `/exam-session/${id}/heartbeat`, {
        answered: 1,
        unanswered: 19,
        marked: 0,
      });
      expect(r.status).toBe(200);
      expect(r.json).toMatchObject({ status: 'IN_PROGRESS' });
      expect(r.json.remainingSec).toBeGreaterThan(0);
      const row = await live.prisma.examSession.findUniqueOrThrow({ where: { id: BigInt(id) } });
      expect(row.lastHeartbeatAt).not.toBeNull();
    });

    it('records security events as evidence, assigns severity itself, and never punishes', async () => {
      const { who, id } = await begin();
      const send = (b: object) => live.api(who, 'POST', `/exam-session/${id}/security-event`, b);

      expect((await send({ type: 'WINDOW_BLUR' })).status).toBe(204);
      expect((await send({ type: 'FULLSCREEN_EXIT', severity: 'INFO' })).status).toBe(204); // client severity ignored
      expect((await send({ type: 'SEB_MISSING' })).status).toBe(400); // server-raised types are not client-reportable
      expect((await send({ type: 'NOPE' })).status).toBe(400);

      const events = await live.prisma.securityEvent.findMany({
        where: { sessionId: BigInt(id) },
        orderBy: { id: 'asc' },
      });
      expect(events.map((e) => [e.type, e.severity])).toEqual([
        ['WINDOW_BLUR', 'INFO'],
        ['FULLSCREEN_EXIT', 'WARNING'],
      ]);
      const row = await live.prisma.examSession.findUniqueOrThrow({ where: { id: BigInt(id) } });
      expect(row.securityEventCount).toBe(2);
      expect(row.status).toBe('IN_PROGRESS'); // recorded, never auto-punitive
    });
  });

  // ── submit and scoring ───────────────────────────────────────────────────

  describe('submit', () => {
    it('requires explicit confirmation', async () => {
      const { who, id } = await begin();
      expect((await live.api(who, 'POST', `/exam-session/${id}/submit`, {})).status).toBe(400);
      expect(
        (await live.api(who, 'POST', `/exam-session/${id}/submit`, { confirm: false })).status,
      ).toBe(400);
    });

    it('locks the session, scores it, and is idempotent', async () => {
      const { who, id } = await begin();
      const key = await keyOf(id);
      const right = (i: number) => key[i]!.correct[0]!;
      const wrong = (i: number) => key[i]!.options.find((o) => !key[i]!.correct.includes(o))!;

      // 3 right, 2 wrong, 1 marked-but-unanswered, the rest never visited.
      const writes = [
        ...[0, 1, 2].map((i) => answer(key[i]!.id, [right(i)], 1)),
        ...[3, 4].map((i) => answer(key[i]!.id, [wrong(i)], 1)),
        answer(key[5]!.id, [], 1, { marked: true }),
      ];
      await live.api(who, 'POST', `/exam-session/${id}/response/bulk`, { responses: writes });

      const first = await live.api(who, 'POST', `/exam-session/${id}/submit`, { confirm: true });
      expect(first.status).toBe(200);
      expect(first.json).toMatchObject({
        status: 'SUBMITTED',
        total: QUESTIONS,
        answered: 5,
        marked: 1,
        notVisited: QUESTIONS - 6,
      });
      expect(first.json.result).toBeUndefined(); // MANUAL release: no score for the student yet

      const second = await live.api(who, 'POST', `/exam-session/${id}/submit`, { confirm: true });
      expect(second.json.submittedAt).toBe(first.json.submittedAt);

      const result = await live.prisma.examResult.findUniqueOrThrow({
        where: { sessionId: BigInt(id) },
        include: { breakdown: true },
      });
      expect(result).toMatchObject({
        correctCount: 3,
        incorrectCount: 2,
        unansweredCount: QUESTIONS - 5,
        evaluatorVersion: 'v2',
      });
      expect(Number(result.marksObtained)).toBe(3 * 4 - 2 * 1);
      expect(Number(result.maxMarks)).toBe(QUESTIONS * 4);
      expect(result.breakdown).toHaveLength(1);
      expect(await live.prisma.examResult.count({ where: { sessionId: BigInt(id) } })).toBe(1);
    });

    it('closes the session to writes and stops serving the paper', async () => {
      const { who, id } = await begin();
      const key = await keyOf(id);
      await live.api(who, 'POST', `/exam-session/${id}/submit`, { confirm: true });

      const write = await live.api(
        who,
        'POST',
        `/exam-session/${id}/response`,
        answer(key[0]!.id, [key[0]!.options[0]!], 1),
      );
      expect(write.status).toBe(409);
      expect(write.json.error.code).toBe('SESSION_ALREADY_SUBMITTED');
      const bulk = await live.api(who, 'POST', `/exam-session/${id}/response/bulk`, {
        responses: [answer(key[0]!.id, [], 1)],
      });
      expect(bulk.status).toBe(409);

      const view = (await live.api(who, 'GET', `/exam-session/${id}`)).json;
      expect(view.session.status).toBe('SUBMITTED');
      expect(view.questions).toEqual([]);
      expect(view.responses).toEqual([]);
    });

    it('uses the answer key frozen in the paper, not the live question', async () => {
      const { who, id } = await begin();
      const key = await keyOf(id);
      await live.api(
        who,
        'POST',
        `/exam-session/${id}/response`,
        answer(key[0]!.id, [key[0]!.correct[0]!], 1),
      );

      // A maintainer flips the key in the live bank mid-exam.
      const pq = await live.prisma.examPaperQuestion.findUniqueOrThrow({
        where: { id: BigInt(key[0]!.id) },
      });
      await live.prisma.questionOption.updateMany({
        where: { questionId: pq.questionId },
        data: { isCorrect: false },
      });
      const options = await live.prisma.questionOption.findMany({
        where: { questionId: pq.questionId },
        orderBy: { sortOrder: 'asc' },
      });
      await live.prisma.questionOption.update({
        where: { id: options[0]!.id },
        data: { isCorrect: true },
      });
      try {
        await live.api(who, 'POST', `/exam-session/${id}/submit`, { confirm: true });
        const result = await live.prisma.examResult.findUniqueOrThrow({
          where: { sessionId: BigInt(id) },
        });
        expect(result.correctCount).toBe(1);
        expect(Number(result.marksObtained)).toBe(4);
      } finally {
        await live.prisma.questionOption.updateMany({
          where: { questionId: pq.questionId },
          data: { isCorrect: false },
        });
        await live.prisma.questionOption.update({
          where: { id: options[2]!.id },
          data: { isCorrect: true },
        });
      }
    });

    it('refuses another attempt once the allowance is used', async () => {
      const { who, id } = await begin();
      await live.api(who, 'POST', `/exam-session/${id}/submit`, { confirm: true });
      const again = await start(who);
      expect(again.status).toBe(409);
      expect(again.json.error.code).toBe('ATTEMPTS_EXHAUSTED');
      const list = (await live.api(who, 'GET', '/student/exams')).json.find(
        (e: any) => e.examId === examId,
      );
      expect(list).toMatchObject({ phase: 'COMPLETED', attemptsLeft: 0, lastSessionId: id });
    });

    it('shows the score only once results are released', async () => {
      const { who, id } = await begin();
      await live.api(who, 'POST', `/exam-session/${id}/submit`, { confirm: true });
      expect(
        (await live.api(who, 'GET', `/exam-session/${id}/summary`)).json.result,
      ).toBeUndefined();

      await live.prisma.exam.update({
        where: { id: BigInt(examId) },
        data: { resultsPublishedAt: new Date() },
      });
      try {
        const released = (await live.api(who, 'GET', `/exam-session/${id}/summary`)).json;
        expect(released.result).toMatchObject({ maxMarks: QUESTIONS * 4, passed: true });
      } finally {
        await live.prisma.exam.update({
          where: { id: BigInt(examId) },
          data: { resultsPublishedAt: null },
        });
      }
    });
  });

  // ── the clock runs out ───────────────────────────────────────────────────

  describe('expiry and auto-submit (phase gate)', () => {
    const expire = (id: string) =>
      live.prisma.examSession.update({
        where: { id: BigInt(id) },
        data: { startedAt: new Date(Date.now() - 3_600_000), endsAt: new Date(Date.now() - 2000) },
      });

    it('auto-submits and scores a session nobody is connected to, via the sweep', async () => {
      const { who, id } = await begin();
      const key = await keyOf(id);
      await live.api(who, 'POST', `/exam-session/${id}/response/bulk`, {
        responses: [
          answer(key[0]!.id, [key[0]!.correct[0]!], 1),
          answer(key[1]!.id, [key[1]!.correct[0]!], 1),
          answer(key[2]!.id, [key[2]!.options.find((o) => !key[2]!.correct.includes(o))!], 1),
        ],
      });

      await expire(id); // the student closed the tab; the clock keeps running
      const closed = await live.app.get(ExamSessionService).autoSubmitExpired();
      expect(closed).toBeGreaterThanOrEqual(1);

      const row = await live.prisma.examSession.findUniqueOrThrow({ where: { id: BigInt(id) } });
      expect(row.status).toBe('AUTO_SUBMITTED');
      expect(row.submittedAt!.getTime()).toBeLessThanOrEqual(Date.now() - 1000); // stamped at the deadline
      const result = await live.prisma.examResult.findUniqueOrThrow({
        where: { sessionId: BigInt(id) },
      });
      expect(Number(result.marksObtained)).toBe(2 * 4 - 1);
      expect(result).toMatchObject({ correctCount: 2, incorrectCount: 1 });
    });

    it('is safe to sweep repeatedly and concurrently', async () => {
      const { id } = await begin();
      await expire(id);
      const svc = live.app.get(ExamSessionService);
      await Promise.all([
        svc.autoSubmitExpired(),
        svc.autoSubmitExpired(),
        svc.autoSubmitExpired(),
      ]);
      await svc.autoSubmitExpired();
      expect(await live.prisma.examResult.count({ where: { sessionId: BigInt(id) } })).toBe(1);
    });

    it('closes an expired session on first contact, without waiting for the sweep', async () => {
      const { who, id } = await begin();
      await expire(id);

      const view = (await live.api(who, 'GET', `/exam-session/${id}`)).json;
      expect(view.session.status).toBe('AUTO_SUBMITTED');
      expect(view.questions).toEqual([]);
      expect(await live.prisma.examResult.count({ where: { sessionId: BigInt(id) } })).toBe(1);
    });

    it('rejects a write that arrives after the deadline and keeps what was saved before it', async () => {
      const { who, id } = await begin();
      const key = await keyOf(id);
      await live.api(
        who,
        'POST',
        `/exam-session/${id}/response`,
        answer(key[0]!.id, [key[0]!.correct[0]!], 1),
      );
      await expire(id);

      const late = await live.api(
        who,
        'POST',
        `/exam-session/${id}/response`,
        answer(key[1]!.id, [key[1]!.correct[0]!], 1),
      );
      expect(late.status).toBe(409);
      expect(late.json.error.code).toBe('SESSION_EXPIRED');

      await live.app.get(ExamSessionService).autoSubmitExpired();
      const result = await live.prisma.examResult.findUniqueOrThrow({
        where: { sessionId: BigInt(id) },
      });
      expect(result.correctCount).toBe(1); // the saved answer counts, the late one does not
    });

    it('honours extra time before expiring', async () => {
      const { id } = await begin();
      await live.prisma.examSession.update({
        where: { id: BigInt(id) },
        data: {
          startedAt: new Date(Date.now() - 3_600_000),
          endsAt: new Date(Date.now() - 2000),
          extraTimeMinutes: 5,
        },
      });
      await live.app.get(ExamSessionService).autoSubmitExpired();
      const row = await live.prisma.examSession.findUniqueOrThrow({ where: { id: BigInt(id) } });
      expect(row.status).toBe('IN_PROGRESS');
    });

    it('starting again after expiry closes the old session out instead of resuming a dead one', async () => {
      const { who, id } = await begin();
      await expire(id);
      const r = await start(who);
      expect(r.status).toBe(409);
      expect(r.json.error.code).toBe('ATTEMPTS_EXHAUSTED');
      const row = await live.prisma.examSession.findUniqueOrThrow({ where: { id: BigInt(id) } });
      expect(row.status).toBe('AUTO_SUBMITTED');
    });
  });

  // ── lifecycle ────────────────────────────────────────────────────────────

  describe('exam lifecycle', () => {
    it('moves PUBLISHED to LIVE at the window and LIVE to CLOSED once nobody is sitting', async () => {
      const id = await make1HourWindowExam();
      await live.prisma.exam.update({ where: { id: BigInt(id) }, data: { status: 'PUBLISHED' } });

      const svc = live.app.get(ExamSessionService);
      await svc.advanceExamLifecycle();
      expect((await live.prisma.exam.findUniqueOrThrow({ where: { id: BigInt(id) } })).status).toBe(
        'LIVE',
      );

      await live.prisma.exam.update({
        where: { id: BigInt(id) },
        data: {
          windowStart: new Date(Date.now() - 7_200_000),
          windowEnd: new Date(Date.now() - 1000),
        },
      });
      await svc.advanceExamLifecycle();
      expect((await live.prisma.exam.findUniqueOrThrow({ where: { id: BigInt(id) } })).status).toBe(
        'CLOSED',
      );
    });
  });

  /** A published exam whose window closes in 30 minutes, shorter than its 60-minute duration. */
  async function make1HourWindowExam(): Promise<string> {
    const created = await live.api('admin', 'POST', '/exams', {
      name: `Short window ${Math.random().toString(36).slice(2, 7)}`,
      durationMinutes: 60,
      requireSeb: false,
      windowStart: new Date(Date.now() - 60_000).toISOString(),
      windowEnd: new Date(Date.now() + 30 * 60_000).toISOString(),
      passMarks: 0,
      rules: [{ subjectId, questionCount: 5 }],
    });
    const id = created.json.id as string;
    await live.api('admin', 'PUT', `/exams/${id}/assignments`, {
      targets: [{ type: 'BATCH', id: String(batchId) }],
    });
    await live.api('admin', 'POST', `/exams/${id}/publish`);
    return id;
  }
});

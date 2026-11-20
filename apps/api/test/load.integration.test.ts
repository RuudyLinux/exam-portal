/* eslint-disable @typescript-eslint/no-explicit-any --
 * Response bodies are untyped JSON in these tests. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import argon2 from 'argon2';

import { startLiveApp, type LiveApp } from './helpers/live-app';

/**
 * Phase 9: 300 students sit one exam at the same moment, against the real
 * application and database, over real HTTP.
 *
 * Each student starts, fetches the paper, answers in batches (revising some
 * answers), sends heartbeats, and submits. The test then checks what matters
 * after a rush: nobody got an error or a rate limit, every sitting was scored
 * exactly once, every score matches what that student answered, and the
 * latencies stayed sensible.
 *
 * This is one machine running the server, the database and 300 clients, so its
 * timings are a floor for confidence, not a promise about the lab hardware. The
 * same flow against a deployed server is scripts/load/exam-load.k6.js.
 *
 * Opt-in: RUN_DB_TESTS=1 RUN_LOAD_TEST=1. LOAD_STUDENTS overrides the 300.
 */
const enabled =
  process.env.RUN_DB_TESTS === '1' &&
  process.env.RUN_LOAD_TEST === '1' &&
  !!process.env.DATABASE_URL;

const STUDENTS = Number(process.env.LOAD_STUDENTS ?? 300);
const QUESTIONS = 20;
const MARK = 1;
const NEGATIVE = 0.25;

describe.skipIf(!enabled)(`${STUDENTS} students sit one exam at once (live API)`, () => {
  let live: LiveApp;
  let examId = '';
  const latency = new Map<string, number[]>();
  const failures: string[] = [];
  const keys: string[] = [];

  /**
   * At most CONNECTIONS requests are in flight at once. Browsers reuse a few
   * connections each and the reverse proxy pools its connections to the API, so
   * the API never sees 300 simultaneous socket opens; and one process playing
   * server and 300 clients would overflow the loopback accept queue on Windows
   * and report refused connections that no real lab would see. Waiting for a
   * slot is not counted in the latency, which is the server's response time.
   */
  const CONNECTIONS = Number(process.env.LOAD_CONNECTIONS ?? 100);
  let inFlight = 0;
  const waiting: (() => void)[] = [];
  const slot = async (): Promise<void> => {
    if (inFlight >= CONNECTIONS) await new Promise<void>((r) => waiting.push(r));
    inFlight++;
  };
  const release = (): void => {
    inFlight--;
    waiting.shift()?.();
  };

  /** Every call is timed and its outcome recorded under a route name. */
  async function call(who: string, route: string, method: string, path: string, body?: unknown) {
    await slot();
    try {
      const t = performance.now();
      const r = await live.api(who, method, path, body);
      const list = latency.get(route) ?? [];
      list.push(performance.now() - t);
      latency.set(route, list);
      if (r.status >= 400) {
        failures.push(`${route} ${r.status} ${JSON.stringify(r.json)?.slice(0, 120)}`);
      }
      return r;
    } finally {
      release();
    }
  }

  beforeAll(async () => {
    live = await startLiveApp();
    const { prisma, tag } = live;
    await live.makeUser('admin');
    const adminId = live.creds.admin!.id;

    const subject = await prisma.subject.create({
      data: { code: `${tag}L`.toUpperCase().slice(0, 16), name: 'Load subject' },
    });
    for (let i = 0; i < QUESTIONS; i++) {
      await prisma.question.create({
        data: {
          subjectId: subject.id,
          type: 'SINGLE_CORRECT',
          difficulty: 'MEDIUM',
          status: 'ACTIVE',
          body: `LOAD ${tag} question ${i}`,
          createdById: adminId,
          options: {
            create: ['A', 'B', 'C', 'D'].map((l, n) => ({
              body: `opt ${l}`,
              isCorrect: n === 0,
              sortOrder: n,
            })),
          },
        },
      });
    }

    const cls = await prisma.class.create({ data: { name: `${tag}-C`, academicYear: '2026' } });
    const hash = await argon2.hash('x', { type: argon2.argon2id });
    await prisma.user.createMany({
      data: Array.from({ length: STUDENTS }, (_, i) => ({
        username: `${tag}_L${i}`,
        fullName: `Load Student ${i}`,
        role: 'STUDENT' as const,
        passwordHash: hash,
      })),
    });
    const users = await prisma.user.findMany({
      where: { username: { startsWith: `${tag}_L` } },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    await prisma.student.createMany({
      data: users.map((u, i) => ({ userId: u.id, studentCode: `${tag}-L${i}`, classId: cls.id })),
    });
    for (let i = 0; i < users.length; i++) {
      keys.push(`L${i}`);
      await live.sessionFor(users[i]!.id, `L${i}`);
    }

    const exam = await live.api('admin', 'POST', '/exams', {
      name: `Load exam ${tag}`,
      durationMinutes: 90,
      windowStart: new Date(Date.now() - 600_000).toISOString(),
      windowEnd: new Date(Date.now() + 4 * 3_600_000).toISOString(),
      requireSeb: false,
      resultVisibility: 'IMMEDIATE',
      rules: [
        {
          subjectId: subject.id,
          questionCount: QUESTIONS,
          marksOverride: MARK,
          negativeOverride: NEGATIVE,
        },
      ],
    });
    expect(exam.status).toBe(201);
    examId = exam.json.id;
    await live.api('admin', 'PUT', `/exams/${examId}/assignments`, {
      targets: [{ type: 'CLASS', id: String(cls.id) }],
    });
    expect((await live.api('admin', 'POST', `/exams/${examId}/publish`)).status).toBe(200);
  }, 300_000);

  afterAll(async () => {
    if (examId) {
      await live.api('admin', 'POST', `/exams/${examId}/cancel`, { reason: 'Test cleanup' });
    }
    await live.prisma.user.updateMany({
      where: { username: { startsWith: `${live.tag}_L` } },
      data: { status: 'INACTIVE', deletedAt: new Date() },
    });
    await live.close();
  }, 120_000);

  it('gets every student through start, answering, heartbeats and submit, scored exactly once', async () => {
    // Student i answers the first (i % 21) questions correctly, then one wrong, rest blank,
    // so the expected mark is known without asking the server.
    const expected = new Map<string, number>();

    const sit = async (key: string, i: number) => {
      const start = await call(key, 'start', 'POST', '/exam-session/start', { examId });
      expect(start.status, `${key} start`).toBe(200);
      const sessionId = start.json.sessionId as string;
      const view = await call(key, 'paper', 'GET', `/exam-session/${sessionId}`);
      expect(view.status).toBe(200);
      const qs = view.json.questions as any[];
      expect(qs).toHaveLength(QUESTIONS);

      const right = i % (QUESTIONS + 1);
      const pick = (q: any, letter: string) =>
        q.options.find((o: any) => o.body === `opt ${letter}`).id;
      const writes = qs.map((q, n) => ({
        paperQuestionId: q.paperQuestionId,
        selectedOptionIds: n < right ? [pick(q, 'A')] : n === right ? [pick(q, 'B')] : [],
        marked: false,
        revision: 1,
        timeSpentMs: 3000,
      }));
      expected.set(
        key,
        Math.round((Math.min(right, QUESTIONS) * MARK - (right < QUESTIONS ? NEGATIVE : 0)) * 100) /
          100,
      );

      // Answers arrive in batches, as the runner sends them, and some are revised.
      for (let b = 0; b < writes.length; b += 5) {
        const batch = writes.slice(b, b + 5).filter((w) => w.selectedOptionIds.length > 0);
        if (batch.length === 0) continue;
        const r = await call(key, 'save', 'POST', `/exam-session/${sessionId}/response/bulk`, {
          responses: batch,
        });
        expect(r.status).toBe(200);
        await call(key, 'heartbeat', 'POST', `/exam-session/${sessionId}/heartbeat`, {});
      }
      // A revision: the same answer written again at a newer revision.
      const again = writes.find((w) => w.selectedOptionIds.length > 0);
      if (again) {
        await call(key, 'save', 'POST', `/exam-session/${sessionId}/response/bulk`, {
          responses: [{ ...again, revision: 2 }],
        });
      }

      const done = await call(key, 'submit', 'POST', `/exam-session/${sessionId}/submit`, {
        confirm: true,
      });
      expect(done.status, `${key} submit`).toBe(200);
      return sessionId;
    };

    const started = performance.now();
    const sessions = await Promise.all(keys.map((k, i) => sit(k, i)));
    const elapsed = performance.now() - started;

    // The report is printed so the numbers can be read, not only asserted.
    const rows = [...latency.entries()].map(([route, xs]) => {
      xs.sort((a, b) => a - b);
      const q = (p: number) => xs[Math.min(xs.length - 1, Math.floor(xs.length * p))]!;
      return { route, n: xs.length, p50: q(0.5), p95: q(0.95), max: xs[xs.length - 1]! };
    });
    // eslint-disable-next-line no-console
    console.log(
      `\n${STUDENTS} students finished in ${(elapsed / 1000).toFixed(1)} s\n` +
        rows
          .map(
            (r) =>
              `  ${r.route.padEnd(10)} n=${String(r.n).padStart(5)}  p50 ${r.p50.toFixed(0).padStart(5)} ms  p95 ${r.p95.toFixed(0).padStart(5)} ms  max ${r.max.toFixed(0).padStart(5)} ms`,
          )
          .join('\n'),
    );

    expect(failures).toEqual([]);
    expect(new Set(sessions).size).toBe(STUDENTS);

    // Exactly one result per sitting, each matching what that student answered.
    const results = await live.prisma.examResult.findMany({ where: { examId: BigInt(examId) } });
    expect(results).toHaveLength(STUDENTS);
    const byStudent = new Map(
      (
        await live.prisma.student.findMany({
          where: { id: { in: results.map((r) => r.studentId) } },
          select: { id: true, studentCode: true },
        })
      ).map((s) => [s.id, s.studentCode]),
    );
    for (const r of results) {
      const key = byStudent.get(r.studentId)!.replace(`${live.tag}-`, '');
      expect(Number(r.marksObtained), key).toBe(expected.get(key));
    }
    const sat = await live.prisma.examSession.count({
      where: { examId: BigInt(examId), status: 'SUBMITTED' },
    });
    expect(sat).toBe(STUDENTS);

    // Nothing in the rush should be slow enough for a student to notice.
    for (const r of rows) {
      expect(r.p95, `${r.route} p95`).toBeLessThan(Number(process.env.LOAD_P95_MS ?? 3000));
    }
  }, 600_000);
});

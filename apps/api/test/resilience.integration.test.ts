/* eslint-disable @typescript-eslint/no-explicit-any --
 * Response bodies are untyped JSON in these tests. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import argon2 from 'argon2';

import { startLiveApp, type LiveApp } from './helpers/live-app';
import { ExamSessionService } from '../src/modules/exam-session/exam-session.service';

/**
 * Phase 9: races, and a server that disappears mid-exam.
 *
 * The roadmap's "power-loss simulation" at the level this repository can reach:
 * the application process is stopped while students are mid-exam, a new one is
 * started against the same database, and the same session cookies must resume
 * the same papers with every saved answer intact. (Losing the database host's
 * power is a PostgreSQL guarantee, WAL plus fsync; docs/06-hardening.md says how
 * to rehearse it on the real machine.)
 *
 * The race tests hit the real endpoints with many requests at once and assert
 * what must be true afterwards, not how any single request fared.
 *
 * Opt-in with RUN_DB_TESTS=1.
 */
const enabled = process.env.RUN_DB_TESTS === '1' && !!process.env.DATABASE_URL;

describe.skipIf(!enabled)('races and restarts (live API)', () => {
  let live: LiveApp;
  let examId = '';
  let classId = 0;
  let counter = 0;
  let closed = false;

  /** A fresh student with a session, who has started the exam. */
  async function sitter() {
    const key = `R${counter++}`;
    const hash = await argon2.hash('x', { type: argon2.argon2id });
    const u = await live.prisma.user.create({
      data: {
        username: `${live.tag}_${key}`,
        fullName: `Resilience ${key}`,
        role: 'STUDENT',
        passwordHash: hash,
        student: { create: { studentCode: `${live.tag}-${key}`, classId } },
      },
    });
    await live.sessionFor(u.id, key);
    // Start is restricted to people on the roster; the class assignment covers them,
    // but eligibility is materialized at publish, so add the new student directly.
    const student = await live.prisma.student.findUniqueOrThrow({ where: { userId: u.id } });
    await live.prisma.examEligibleStudent.create({
      data: { examId: BigInt(examId), studentId: student.id },
    });
    const start = await live.api(key, 'POST', '/exam-session/start', { examId });
    expect(start.status).toBe(200);
    const id = start.json.sessionId as string;
    const view = (await live.api(key, 'GET', `/exam-session/${id}`)).json;
    return { key, id, questions: view.questions as any[] };
  }

  const write = (key: string, id: string, pq: string, sel: string[], revision: number) =>
    live.api(key, 'POST', `/exam-session/${id}/response`, {
      paperQuestionId: pq,
      selectedOptionIds: sel,
      marked: false,
      revision,
      timeSpentMs: 1000,
    });

  beforeAll(async () => {
    live = await startLiveApp();
    const { prisma, tag } = live;
    await live.makeUser('admin');
    const adminId = live.creds.admin!.id;
    const subject = await prisma.subject.create({
      data: { code: `${tag}R`.toUpperCase().slice(0, 16), name: 'Resilience subject' },
    });
    for (let i = 0; i < 3; i++) {
      await prisma.question.create({
        data: {
          subjectId: subject.id,
          type: 'SINGLE_CORRECT',
          difficulty: 'EASY',
          status: 'ACTIVE',
          body: `RES ${tag} question ${i}`,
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
    classId = (await prisma.class.create({ data: { name: `${tag}-C`, academicYear: '2026' } })).id;
    // Publishing needs someone on the roster; the sitters join it individually.
    await prisma.user.create({
      data: {
        username: `${tag}_Rseed`,
        fullName: 'Resilience seed',
        role: 'STUDENT',
        passwordHash: await argon2.hash('x', { type: argon2.argon2id }),
        student: { create: { studentCode: `${tag}-Rseed`, classId } },
      },
    });
    const exam = await live.api('admin', 'POST', '/exams', {
      name: `Resilience exam ${tag}`,
      durationMinutes: 60,
      windowStart: new Date(Date.now() - 600_000).toISOString(),
      windowEnd: new Date(Date.now() + 4 * 3_600_000).toISOString(),
      requireSeb: false,
      resultVisibility: 'IMMEDIATE',
      rules: [{ subjectId: subject.id, questionCount: 3, marksOverride: 4, negativeOverride: 1 }],
    });
    expect(exam.status).toBe(201);
    examId = exam.json.id;
    await live.api('admin', 'PUT', `/exams/${examId}/assignments`, {
      targets: [{ type: 'CLASS', id: String(classId) }],
    });
    expect((await live.api('admin', 'POST', `/exams/${examId}/publish`)).status).toBe(200);
  }, 120_000);

  afterAll(async () => {
    // The restart test stops this instance and cleans up through its replacement.
    if (closed) return;
    if (examId) {
      await live.api('admin', 'POST', `/exams/${examId}/cancel`, { reason: 'Test cleanup' });
    }
    await live.prisma.user.updateMany({
      where: { username: { startsWith: `${live.tag}_R` } },
      data: { status: 'INACTIVE', deletedAt: new Date() },
    });
    await live.close();
  }, 60_000);

  it('applies exactly one of many simultaneous writes to the same revision', async () => {
    const { key, id, questions } = await sitter();
    const q = questions[0];
    const options = q.options.map((o: any) => o.id) as string[];

    const outcomes = await Promise.all(
      Array.from({ length: 24 }, (_, i) => write(key, id, q.paperQuestionId, [options[i % 4]!], 1)),
    );
    for (const o of outcomes) expect(o.status).toBe(200);
    const statuses = outcomes.map((o) => o.json.status as string);
    expect(statuses.filter((s) => s === 'applied')).toHaveLength(1);
    expect(statuses.every((s) => ['applied', 'duplicate', 'stale'].includes(s))).toBe(true);

    const stored = await live.prisma.studentResponse.findFirstOrThrow({
      where: { sessionId: BigInt(id), paperQuestionId: BigInt(q.paperQuestionId) },
    });
    expect(stored.revision).toBe(1);
    expect(stored.selectedOptionIds).toHaveLength(1);
    expect(options).toContain(stored.selectedOptionIds[0]!.toString());
    // The evidence trail has one save, not 24.
    const events = await live.prisma.responseEvent.count({
      where: { sessionId: BigInt(id), paperQuestionId: BigInt(q.paperQuestionId), action: 'SAVE' },
    });
    expect(events).toBe(1);
  });

  it('keeps the newest of a burst of increasing revisions, whatever order they land in', async () => {
    const { key, id, questions } = await sitter();
    const q = questions[1];
    const options = q.options.map((o: any) => o.id) as string[];
    // Revisions 1..12 sent together; each selects an option derived from its revision.
    await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        write(key, id, q.paperQuestionId, [options[(i + 1) % 4]!], i + 1),
      ),
    );
    const stored = await live.prisma.studentResponse.findFirstOrThrow({
      where: { sessionId: BigInt(id), paperQuestionId: BigInt(q.paperQuestionId) },
    });
    expect(stored.revision).toBe(12);
    expect(stored.selectedOptionIds.map(String)).toEqual([options[12 % 4]!]);
  });

  it('scores a sitting once, however many times and from however many places it is submitted', async () => {
    const { key, id, questions } = await sitter();
    await write(key, id, questions[0].paperQuestionId, [questions[0].options[0].id], 1);

    const outcomes = await Promise.all(
      Array.from({ length: 12 }, () =>
        live.api(key, 'POST', `/exam-session/${id}/submit`, { confirm: true }),
      ),
    );
    for (const o of outcomes) expect(o.status, JSON.stringify(o.json)).toBe(200);
    const results = await live.prisma.examResult.findMany({ where: { sessionId: BigInt(id) } });
    expect(results).toHaveLength(1);
  });

  it('finishes a sitting once when the student, the invigilator and the expiry sweep all act together', async () => {
    const { key, id, questions } = await sitter();
    await write(key, id, questions[0].paperQuestionId, [questions[0].options[0].id], 1);
    // Time has run out, so the sweep has real work to do.
    await live.prisma.examSession.update({
      where: { id: BigInt(id) },
      data: { startedAt: new Date(Date.now() - 3_600_000), endsAt: new Date(Date.now() - 1000) },
    });

    const sweep = live.app.get(ExamSessionService);
    const settled = await Promise.allSettled([
      live.api(key, 'POST', `/exam-session/${id}/submit`, { confirm: true }),
      live.api('admin', 'POST', `/monitoring/sessions/${id}/force-submit`, {
        reason: 'Racing the sweep on purpose',
      }),
      sweep.autoSubmitExpired(),
      sweep.autoSubmitExpired(),
      live.api(key, 'POST', `/exam-session/${id}/submit`, { confirm: true }),
    ]);
    for (const s of settled) expect(s.status).toBe('fulfilled');
    for (const s of settled) {
      const v = (s as PromiseFulfilledResult<any>).value;
      if (v && typeof v.status === 'number') {
        expect(v.status, JSON.stringify(v.json)).toBeLessThan(500);
      }
    }

    expect(await live.prisma.examResult.count({ where: { sessionId: BigInt(id) } })).toBe(1);
    const session = await live.prisma.examSession.findUniqueOrThrow({ where: { id: BigInt(id) } });
    expect(['SUBMITTED', 'AUTO_SUBMITTED', 'FORCE_SUBMITTED']).toContain(session.status);
  });

  it('lets students resume the same papers, answers and clock after the server is restarted mid-exam', async () => {
    const students = await Promise.all([sitter(), sitter(), sitter()]);
    const saved = new Map<string, string[]>();
    for (const s of students) {
      for (const [n, q] of s.questions.slice(0, 2).entries()) {
        const pick = [q.options[(n + 1) % 4].id];
        expect((await write(s.key, s.id, q.paperQuestionId, pick, 1)).json.status).toBe('applied');
        saved.set(`${s.id}:${q.paperQuestionId}`, pick);
      }
    }
    const before = await Promise.all(
      students.map(async (s) => (await live.api(s.key, 'GET', `/exam-session/${s.id}`)).json),
    );
    const cookies = students.map((s) => live.creds[s.key]!);
    const adminCookie = live.creds.admin!;
    const tag = live.tag;

    // The process stops (as if the power went) and a new one starts on the same database.
    const oldBase = live.base;
    await live.app.close();
    closed = true;
    const second = await startLiveApp();
    try {
      expect(second.base).not.toBe(oldBase);
      const again = async (i: number, path: string, method = 'GET', body?: unknown) => {
        const res = await fetch(`${second.base}/api/v1${path}`, {
          method,
          headers: {
            cookie: cookies[i]!.cookie,
            'x-csrf-token': cookies[i]!.csrf,
            'content-type': 'application/json',
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        return { status: res.status, json: (await res.json().catch(() => null)) as any };
      };

      for (const [i, s] of students.entries()) {
        // The old session cookie is still good, and the paper is the same paper.
        const resumed = await again(i, `/exam-session/${s.id}`);
        expect(resumed.status).toBe(200);
        expect(resumed.json.questions.map((q: any) => q.paperQuestionId)).toEqual(
          before[i].questions.map((q: any) => q.paperQuestionId),
        );
        // Every saved answer is where it was left.
        for (const r of resumed.json.responses) {
          const want = saved.get(`${s.id}:${r.paperQuestionId}`);
          if (want) expect(r.selectedOptionIds).toEqual(want);
        }
        expect(
          resumed.json.responses.filter((r: any) => r.selectedOptionIds.length > 0),
        ).toHaveLength(2);
        // Starting again resumes rather than reshuffling, and the clock kept running.
        const restart = await again(i, '/exam-session/start', 'POST', { examId });
        expect(restart.json).toEqual({ sessionId: s.id, resumed: true });
        expect(resumed.json.session.remainingSec).toBeLessThanOrEqual(
          before[i].session.remainingSec,
        );
        // And the exam can be finished normally on the new process.
        const done = await again(i, `/exam-session/${s.id}/submit`, 'POST', { confirm: true });
        expect(done.status).toBe(200);
      }
      const results = await second.prisma.examResult.findMany({
        where: { sessionId: { in: students.map((s) => BigInt(s.id)) } },
      });
      expect(results).toHaveLength(3);
      for (const r of results) expect(Number(r.maxMarks)).toBe(12);
    } finally {
      await second.prisma.examSession.updateMany({
        where: { examId: BigInt(examId), status: 'IN_PROGRESS' },
        data: { status: 'ABANDONED' },
      });
      await fetch(`${second.base}/api/v1/exams/${examId}/cancel`, {
        method: 'POST',
        headers: {
          cookie: adminCookie.cookie,
          'x-csrf-token': adminCookie.csrf,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ reason: 'Test cleanup' }),
      });
      await second.prisma.user.updateMany({
        where: { username: { startsWith: `${tag}_R` } },
        data: { status: 'INACTIVE', deletedAt: new Date() },
      });
      await second.close();
    }
  });
});

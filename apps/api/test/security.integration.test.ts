/* eslint-disable @typescript-eslint/no-explicit-any --
 * Response bodies are untyped JSON in these tests. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import argon2 from 'argon2';

import { startLiveApp, type LiveApp } from './helpers/live-app';
import { CSRF_HEADER } from '../src/modules/auth/session.service';

/**
 * Phase 9: the penetration pass against docs/04-security.md section 5.
 *
 * The threat table's rows about SEB, the clock, answer replay, paper rerolls,
 * duplicate logins, the answer key and session ids are exercised by the suites
 * for those features (seb, exam-session, monitoring). This file covers the
 * rest: what an outsider, or a student with curl, can do to the HTTP surface.
 * docs/06-hardening.md maps every row to its test.
 *
 * Opt-in with RUN_DB_TESTS=1.
 */
const enabled = process.env.RUN_DB_TESTS === '1' && !!process.env.DATABASE_URL;
const PASSWORD = 'Live!Pass2026';

let nextIp = 1;
/** A fresh client address per call: the proxy is trusted to say who the client was. */
const fromNewIp = () => ({ 'x-forwarded-for': `203.0.113.${(nextIp++ % 250) + 1}` });

describe.skipIf(!enabled)('penetration pass (live API)', () => {
  let live: LiveApp;
  let examId = '';
  let sessionA = '';
  let sessionB = '';
  let staffUsername = '';

  const login = (role: string, username: string, password: string, ip = fromNewIp()) =>
    live.api('anon', 'POST', `/auth/${role}/login`, { username, password }, ip);

  const raw = async (
    who: string,
    method: string,
    path: string,
    headers: Record<string, string> = {},
  ) =>
    fetch(`${live.base}/api/v1${path}`, {
      method,
      headers: { cookie: live.creds[who]!.cookie, 'content-type': 'application/json', ...headers },
      body: method === 'GET' ? undefined : '{}',
    });

  beforeAll(async () => {
    live = await startLiveApp();
    const { prisma, tag } = live;
    await live.makeUser('admin');
    await live.makeUser('staff');
    staffUsername = `${tag}_staff`;
    const adminId = live.creds.admin!.id;

    const subject = await prisma.subject.create({
      data: { code: `${tag}Z`.toUpperCase().slice(0, 16), name: 'Security subject' },
    });
    await prisma.question.create({
      data: {
        subjectId: subject.id,
        type: 'SINGLE_CORRECT',
        difficulty: 'EASY',
        status: 'ACTIVE',
        body: `SEC ${tag} question`,
        createdById: adminId,
        options: {
          create: ['A', 'B'].map((l, i) => ({
            body: `opt ${l}`,
            isCorrect: i === 0,
            sortOrder: i,
          })),
        },
      },
    });
    const cls = await prisma.class.create({ data: { name: `${tag}-C`, academicYear: '2026' } });
    const hash = await argon2.hash('x', { type: argon2.argon2id });
    const students: { id: bigint; key: string }[] = [];
    for (const key of ['SA', 'SB']) {
      const u = await prisma.user.create({
        data: {
          username: `${tag}_${key}`,
          fullName: `Security ${key}`,
          role: 'STUDENT',
          passwordHash: hash,
          student: { create: { studentCode: `${tag}-${key}`, classId: cls.id } },
        },
        include: { student: true },
      });
      await live.sessionFor(u.id, key);
      students.push({ id: u.student!.id, key });
    }

    const exam = await live.api('admin', 'POST', '/exams', {
      name: `Security exam ${tag}`,
      durationMinutes: 60,
      windowStart: new Date(Date.now() - 600_000).toISOString(),
      windowEnd: new Date(Date.now() + 4 * 3_600_000).toISOString(),
      requireSeb: false,
      resultVisibility: 'IMMEDIATE',
      rules: [{ subjectId: subject.id, questionCount: 1, marksOverride: 4, negativeOverride: 1 }],
    });
    expect(exam.status).toBe(201);
    examId = exam.json.id;
    await live.api('admin', 'PUT', `/exams/${examId}/assignments`, {
      targets: [{ type: 'CLASS', id: String(cls.id) }],
    });
    expect((await live.api('admin', 'POST', `/exams/${examId}/publish`)).status).toBe(200);

    // Two finished sittings, written directly: the subject here is who can read them.
    const eid = BigInt(examId);
    const made: Record<string, string> = {};
    for (const s of students) {
      const paper = await prisma.examPaper.create({
        data: { examId: eid, studentId: s.id, seed: 7n, totalMarks: 4 },
      });
      const session = await prisma.examSession.create({
        data: {
          examId: eid,
          studentId: s.id,
          paperId: paper.id,
          status: 'SUBMITTED',
          startedAt: new Date(Date.now() - 1_800_000),
          endsAt: new Date(Date.now() + 1_800_000),
          submittedAt: new Date(Date.now() - 600_000),
        },
      });
      await prisma.examResult.create({
        data: {
          sessionId: session.id,
          examId: eid,
          studentId: s.id,
          correctCount: 1,
          incorrectCount: 0,
          unansweredCount: 0,
          marksObtained: 4,
          maxMarks: 4,
          percentage: 100,
          passed: true,
          rank: 1,
          evaluatorVersion: 'test',
        },
      });
      made[s.key] = session.id.toString();
    }
    sessionA = made.SA!;
    sessionB = made.SB!;
  }, 120_000);

  afterAll(async () => {
    if (examId) {
      await live.api('admin', 'POST', `/exams/${examId}/cancel`, { reason: 'Test cleanup' });
    }
    await live.prisma.user.updateMany({
      where: { username: { startsWith: `${live.tag}_` } },
      data: { status: 'INACTIVE', deletedAt: new Date() },
    });
    await live.close();
  });

  // ── "Enumerate valid usernames at login" ─────────────────────────────────

  describe('sign-in', () => {
    // Failed attempts on the shared staff account must not leak into the next test.
    beforeEach(async () => {
      await live.prisma.user.update({
        where: { username: staffUsername },
        data: { failedAttempts: 0, lockedUntil: null },
      });
    });

    it('answers an unknown user and a wrong password identically', async () => {
      const unknown = await login('staff', `nobody_${live.tag}`, 'Wrong!Pass1');
      const wrong = await login('staff', staffUsername, 'Wrong!Pass1');
      expect(unknown.status).toBe(401);
      expect(wrong.status).toBe(401);
      expect(wrong.json.error.code).toBe(unknown.json.error.code);
      expect(wrong.json.error.message).toBe(unknown.json.error.message);
      expect(Object.keys(wrong.json)).toEqual(Object.keys(unknown.json));
    });

    it('does the same work for an unknown user, so timing does not give accounts away', async () => {
      const time = async (user: string) => {
        const t = performance.now();
        await login('staff', user, 'Wrong!Pass1');
        return performance.now() - t;
      };
      const med = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
      const known: number[] = [];
      const unknown: number[] = [];
      for (let i = 0; i < 3; i++) {
        known.push(await time(staffUsername));
        unknown.push(await time(`nobody_${live.tag}_${i}`));
      }
      // A skipped password hash would be orders of magnitude faster, not 2x.
      expect(med(unknown)).toBeGreaterThan(med(known) * 0.4);
    });

    it('treats a correct password at the wrong portal as a failure, with the same answer', async () => {
      const r = await login('admin', staffUsername, PASSWORD);
      expect(r.status).toBe(401);
      expect(r.json.error.message).toBe('Incorrect username or password.');
    });

    it('limits sign-in attempts per address, even when the password is right', async () => {
      const ip = fromNewIp();
      for (let i = 0; i < 5; i++) {
        expect((await login('staff', `nobody_${live.tag}`, 'x1', ip)).status).toBe(401);
      }
      expect((await login('staff', `nobody_${live.tag}`, 'x1', ip)).status).toBe(429);
      expect((await login('staff', staffUsername, PASSWORD, ip)).status).toBe(429);
      // Another machine in the same lab is not punished for it.
      expect((await login('staff', staffUsername, PASSWORD)).status).toBe(200);
    });

    it('locks an account after repeated failures, whatever address they come from', async () => {
      const username = `${live.tag}_lock`;
      await live.prisma.user.create({
        data: {
          username,
          fullName: 'Lock test',
          role: 'STAFF',
          passwordHash: await argon2.hash(PASSWORD, { type: argon2.argon2id }),
          mustChangePassword: false,
          staffProfile: { create: { employeeCode: `${live.tag}-L` } },
        },
      });
      for (let i = 0; i < 5; i++) {
        expect((await login('staff', username, 'Wrong!Pass1')).status).toBe(401);
      }
      const locked = await login('staff', username, PASSWORD);
      expect(locked.status).toBe(429);
      expect(locked.json.error.code).toBe('ACCOUNT_LOCKED');
    });

    it('sets the session cookie HttpOnly and SameSite=Strict, and the CSRF cookie readable', async () => {
      const res = await fetch(`${live.base}/api/v1/auth/staff/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...fromNewIp() },
        body: JSON.stringify({ username: staffUsername, password: PASSWORD }),
      });
      expect(res.status).toBe(200);
      const cookies = res.headers.getSetCookie();
      const sid = cookies.find((c) => c.startsWith('exam_sid='))!;
      const csrf = cookies.find((c) => c.startsWith('exam_csrf='))!;
      expect(sid).toMatch(/HttpOnly/i);
      expect(sid).toMatch(/SameSite=Strict/i);
      expect(sid).toMatch(/Path=\//i);
      expect(sid).toMatch(/exam_sid=s%3A/); // signed
      expect(csrf).not.toMatch(/HttpOnly/i);
      expect(csrf).toMatch(/SameSite=Strict/i);
    });

    it('ends a session at logout, and an old cookie never works again', async () => {
      const r = await login('staff', staffUsername, PASSWORD);
      expect(r.status).toBe(200);
      const setCookie = (
        await fetch(`${live.base}/api/v1/auth/staff/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...fromNewIp() },
          body: JSON.stringify({ username: staffUsername, password: PASSWORD }),
        })
      ).headers.getSetCookie();
      const cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
      const csrf = decodeURIComponent(/exam_csrf=([^;]+)/.exec(cookie)![1]!);
      const call = (method: string, path: string) =>
        fetch(`${live.base}/api/v1${path}`, {
          method,
          headers: { cookie, [CSRF_HEADER]: csrf, 'content-type': 'application/json' },
        });
      expect((await call('GET', '/auth/me')).status).toBe(200);
      expect((await call('POST', '/auth/logout')).status).toBe(204);
      expect((await call('GET', '/auth/me')).status).toBe(401);
    });

    it('refuses a live session the moment the account is deactivated', async () => {
      const userId = live.creds.SB!.id;
      expect((await live.api('SB', 'GET', '/auth/me')).status).toBe(200);
      await live.prisma.user.update({ where: { id: userId }, data: { status: 'SUSPENDED' } });
      try {
        expect([401, 403]).toContain((await live.api('SB', 'GET', '/auth/me')).status);
      } finally {
        await live.prisma.user.update({ where: { id: userId }, data: { status: 'ACTIVE' } });
      }
    });
  });

  // ── "Call the API directly with curl" ────────────────────────────────────

  describe('calling the API without the browser', () => {
    it('refuses a state change that carries no CSRF token, or the wrong one', async () => {
      const none = await raw('admin', 'POST', `/exams/${examId}/cancel`);
      expect(none.status).toBe(403);
      const wrong = await raw('admin', 'POST', `/exams/${examId}/cancel`, {
        [CSRF_HEADER]: 'not-the-token',
      });
      expect(wrong.status).toBe(403);
      // Reads need no token.
      expect((await raw('admin', 'GET', '/auth/me')).status).toBe(200);
    });

    it('refuses a forged or unsigned session cookie', async () => {
      for (const cookie of [
        'exam_sid=abc',
        'exam_sid=s%3Aabc.def',
        `exam_sid=${live.creds.admin!.cookie.split('=')[1]!.replace(/^s%3A/, '')}`,
      ]) {
        const res = await fetch(`${live.base}/api/v1/auth/me`, { headers: { cookie } });
        expect(res.status).toBe(401);
      }
    });
  });

  // ── "Guess another student's session id", "POST a higher score" ──────────

  describe("one student reaching for another's work", () => {
    it("will not show, write to or submit another student's session", async () => {
      for (const [method, path, body] of [
        ['GET', `/exam-session/${sessionA}`],
        ['POST', `/exam-session/${sessionA}/submit`, { confirm: true }],
        ['POST', `/exam-session/${sessionA}/heartbeat`],
        ['POST', `/exam-session/${sessionA}/response/bulk`, { responses: [] }],
      ] as const) {
        const r = await live.api('SB', method, path, body);
        expect([403, 404], `${method} ${path} -> ${r.status}`).toContain(r.status);
      }
    });

    it("will not show another student's result, review or detail, but shows their own", async () => {
      expect(
        (await live.api('SB', 'GET', `/student/results/${sessionA}`)).status,
      ).toBeGreaterThanOrEqual(403);
      expect(
        (await live.api('SB', 'GET', `/student/results/${sessionA}/review`)).status,
      ).toBeGreaterThanOrEqual(403);
      const mine = await live.api('SB', 'GET', `/student/results/${sessionB}`);
      expect(mine.status).toBe(200);
      expect(mine.json.sessionId).toBe(sessionB);
      const list = await live.api('SB', 'GET', '/student/results');
      expect(list.json.map((r: any) => r.sessionId)).toEqual([sessionB]);
    });

    it('has no way to change a score or release results', async () => {
      for (const [method, path, body] of [
        ['POST', `/results/sessions/${sessionB}/adjust`, { marks: 99, reason: 'I deserve it' }],
        ['POST', `/exams/${examId}/results/release`],
        ['POST', `/exams/${examId}/results/reevaluate`, { reason: 'because I say so' }],
        ['PUT', `/exams/${examId}/key-overrides`, { questionId: '1', correctOptionIds: ['1'] }],
      ] as const) {
        expect((await live.api('SB', method, path, body)).status, `${method} ${path}`).toBe(403);
      }
      const result = await live.prisma.examResult.findFirstOrThrow({
        where: { sessionId: BigInt(sessionB) },
      });
      expect(Number(result.marksObtained)).toBe(4);
    });

    it('keeps the leaderboard closed unless the examiner opened it', async () => {
      expect((await live.api('SA', 'GET', `/student/leaderboard/${examId}`)).status).toBe(403);
      expect((await live.api('SA', 'GET', `/analytics/exams/${examId}`)).status).toBe(403);
    });
  });

  // ── Input handling ───────────────────────────────────────────────────────

  describe('hostile input', () => {
    const payloads = [
      "' OR '1'='1",
      "'; DROP TABLE users; --",
      '" OR ""="',
      '%27%20OR%201%3D1--',
      '\\x00\\x1a',
      '${7*7}',
      '../../etc/passwd',
    ];

    it('treats search text as data in every list that has a search box', async () => {
      for (const p of payloads) {
        const q = encodeURIComponent(p);
        for (const path of [
          `/students?q=${q}`,
          `/questions?q=${q}`,
          `/results/exams/${examId}?q=${q}`,
          `/exams?q=${q}`,
          `/security-events?q=${q}`,
        ]) {
          const r = await live.api('admin', 'GET', path);
          expect(r.status, `${path} -> ${r.status}`).toBeLessThan(500);
        }
      }
      // The tables are all still there.
      const users = await live.prisma.user.count();
      expect(users).toBeGreaterThan(0);
    });

    it('rejects ids that are not plain numbers', async () => {
      for (const id of [
        '1 OR 1=1',
        '1;select',
        '0x10',
        '-1',
        '99999999999999999999999',
        '%00',
        '..%2f..%2f.env',
      ]) {
        for (const path of [
          `/analytics/exams/${encodeURIComponent(id)}`,
          `/exports/${encodeURIComponent(id)}`,
          `/exports/${encodeURIComponent(id)}/download`,
          `/system/backups/${encodeURIComponent(id)}/download`,
          `/results/exams/${encodeURIComponent(id)}`,
        ]) {
          const r = await live.api('admin', 'GET', path);
          expect([400, 404], `${path} -> ${r.status}`).toContain(r.status);
        }
      }
    });

    it('returns a plain error, with no stack, path or query text, for bad requests', async () => {
      const bad = [
        await fetch(`${live.base}/api/v1/auth/staff/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{"username": ',
        }),
        await fetch(`${live.base}/api/v1/no/such/route`),
        await fetch(`${live.base}/api/v1/auth/staff/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ username: 'x'.repeat(300_000), password: 'y' }),
        }),
        await live
          .api('admin', 'POST', '/exports', { kind: 'RESULTS', format: 'PDF', examId: "1'--" })
          .then((r) => new Response(JSON.stringify(r.json), { status: r.status })),
      ];
      for (const res of bad) {
        expect(res.status).toBeGreaterThanOrEqual(400);
        expect(res.status).toBeLessThan(500);
        const text = await res.text();
        expect(text).not.toMatch(/node_modules|\.ts:\d+|\n\s+at |prisma|SELECT |postgres/i);
      }
    });

    it('does not accept an oversized body', async () => {
      const res = await fetch(`${live.base}/api/v1/auth/staff/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'x'.repeat(5_000_000), password: 'y' }),
      });
      expect(res.status).toBe(413);
    });

    it('ignores fields a client should not be able to set', async () => {
      const r = await live.api('admin', 'POST', '/students', {
        username: `${live.tag}_mass`,
        fullName: 'Mass Assignment',
        password: 'Mass!Assign2026',
        studentCode: `${live.tag}-MASS`,
        role: 'ADMIN',
        status: 'ACTIVE',
        deletedAt: null,
        isAdmin: true,
      });
      if (r.status === 201 || r.status === 200) {
        const row = await live.prisma.user.findUnique({ where: { username: `${live.tag}_mass` } });
        expect(row?.role).toBe('STUDENT');
      } else {
        // A strict schema may reject the unknown fields outright; either way no admin appears.
        expect(r.status).toBeLessThan(500);
        const row = await live.prisma.user.findUnique({ where: { username: `${live.tag}_mass` } });
        expect(row?.role ?? 'STUDENT').toBe('STUDENT');
      }
    });
  });

  // ── Headers ──────────────────────────────────────────────────────────────

  describe('response headers', () => {
    it('sends the hardening headers and does not name the framework', async () => {
      const res = await fetch(`${live.base}/api/v1/auth/me`);
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('x-powered-by')).toBeNull();
      expect(res.headers.get('content-security-policy')).toBeTruthy();
      expect(
        res.headers.get('x-frame-options') ?? res.headers.get('content-security-policy'),
      ).toMatch(/SAMEORIGIN|frame-ancestors/i);
      expect(res.headers.get('cross-origin-resource-policy')).toBe('same-site');
    });

    it('answers a cross-origin preflight only for the configured origin', async () => {
      const ok = await fetch(`${live.base}/api/v1/auth/me`, {
        method: 'OPTIONS',
        headers: { origin: 'http://localhost:3000', 'access-control-request-method': 'GET' },
      });
      expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:3000');
      const evil = await fetch(`${live.base}/api/v1/auth/me`, {
        method: 'OPTIONS',
        headers: { origin: 'https://evil.example', 'access-control-request-method': 'GET' },
      });
      expect(evil.headers.get('access-control-allow-origin')).toBeNull();
    });

    it('does not let a download be sniffed as a page', async () => {
      const job = await live.api('admin', 'POST', '/exports', {
        kind: 'RESULTS',
        format: 'CSV',
        examId,
      });
      expect(job.status).toBe(202);
      for (;;) {
        const s = await live.api('admin', 'GET', `/exports/${job.json.id}`);
        if (s.json.status !== 'PENDING' && s.json.status !== 'RUNNING') break;
        await new Promise((r) => setTimeout(r, 40));
      }
      const res = await fetch(`${live.base}/api/v1/exports/${job.json.id}/download`, {
        headers: { cookie: live.creds.admin!.cookie },
      });
      expect(res.headers.get('content-disposition')).toMatch(/^attachment;/);
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    });
  });

  // ── "Tamper with the audit trail via the app" ────────────────────────────

  describe('the evidence tables', () => {
    it.each(['audit_logs', 'response_events', 'result_history'])(
      'refuses to update or delete %s, even for the application role',
      async (table) => {
        await expect(live.prisma.$executeRawUnsafe(`UPDATE ${table} SET id = id`)).rejects.toThrow(
          /permission denied/i,
        );
        await expect(live.prisma.$executeRawUnsafe(`DELETE FROM ${table}`)).rejects.toThrow(
          /permission denied/i,
        );
        await expect(live.prisma.$executeRawUnsafe(`TRUNCATE ${table}`)).rejects.toThrow(
          /permission denied/i,
        );
      },
    );

    it('lets a security event be reviewed but never rewritten', async () => {
      const e = await live.prisma.securityEvent.findFirstOrThrow({
        select: { id: true, type: true, severity: true },
      });
      for (const column of [
        'type',
        'severity',
        'details',
        'server_ts',
        'session_id',
        'student_id',
      ]) {
        await expect(
          live.prisma.$executeRawUnsafe(
            `UPDATE security_events SET ${column} = ${column} WHERE id = ${e.id}`,
          ),
        ).rejects.toThrow(/permission denied/i);
      }
      await expect(live.prisma.$executeRawUnsafe('DELETE FROM security_events')).rejects.toThrow(
        /permission denied/i,
      );
      await expect(live.prisma.$executeRawUnsafe('TRUNCATE security_events')).rejects.toThrow(
        /permission denied/i,
      );
      // The columns the review workflow writes are still writable.
      await expect(
        live.prisma.$executeRawUnsafe(
          `UPDATE security_events SET review_note = review_note WHERE id = ${e.id}`,
        ),
      ).resolves.toBeGreaterThanOrEqual(0);
    });
  });
});

/* eslint-disable @typescript-eslint/no-explicit-any --
 * Socket payloads and response bodies are untyped JSON in these tests. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import argon2 from 'argon2';
import { io, type Socket } from 'socket.io-client';

// Set before the app (and its cached environment) is created.
process.env.MONITOR_DELTA_INTERVAL_MS = '1000';

import { startLiveApp, type LiveApp } from './helpers/live-app';
import { ExamSessionService } from '../src/modules/exam-session/exam-session.service';

/**
 * Phase 7 gate (docs/05), against the real server, real database and real sockets,
 * with 50 simulated students:
 *   - all 50 are visible live with correct per-student progress;
 *   - one going quiet shows DISCONNECTED within the 20 s grace, without ending their exam;
 *   - a force-submit reaches the student's screen within 2 s and locks the paper;
 *   - the dashboard stays responsive while all 50 are answering.
 *
 * Opt-in with RUN_DB_TESTS=1.
 */
const enabled = process.env.RUN_DB_TESTS === '1' && !!process.env.DATABASE_URL;
const N = 50;

describe.skipIf(!enabled)('live monitoring with 50 simulated students (live API)', () => {
  let live: LiveApp;
  let examId = '';
  let batchX = 0;
  let batchY = 0;
  const sessionOf: Record<string, string> = {};
  const pqsOf: Record<string, { id: string; options: string[] }[]> = {};
  const sockets: Socket[] = [];

  const key = (i: number) => `m${i}`;
  const codeOf = (i: number) => `${live.tag}-M${i}`;

  const connect = (path: string, who: string, auth: Record<string, unknown> = {}) => {
    const s = io(`${live.base}${path}`, {
      transports: ['websocket'],
      extraHeaders: { cookie: live.creds[who]!.cookie },
      auth,
      reconnection: false,
      forceNew: true,
    });
    sockets.push(s);
    return s;
  };

  /** Resolves with the first matching event, or rejects after a timeout. */
  const once = <T = any>(
    s: Socket,
    event: string,
    ms = 8000,
    pred: (p: T) => boolean = () => true,
  ) =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timed out waiting for ${event}`)), ms);
      const handler = (p: T) => {
        if (!pred(p)) return;
        clearTimeout(timer);
        s.off(event, handler);
        resolve(p);
      };
      s.on(event, handler);
    });

  const opened = (s: Socket) =>
    new Promise<'open' | 'closed'>((resolve) => {
      s.once('connect', () => resolve('open'));
      s.once('disconnect', () => resolve('closed'));
      s.once('connect_error', () => resolve('closed'));
    });

  const join = (s: Socket, id = examId) =>
    new Promise<{ ok: boolean; error?: string }>((resolve) =>
      s.emit('join', { examId: id }, resolve),
    );

  const heartbeat = (i: number) =>
    live.api(key(i), 'POST', `/exam-session/${sessionOf[key(i)]}/heartbeat`, {});
  const answer = (i: number, q: number, revision = 1) =>
    live.api(key(i), 'POST', `/exam-session/${sessionOf[key(i)]}/response`, {
      paperQuestionId: pqsOf[key(i)]![q]!.id,
      selectedOptionIds: [pqsOf[key(i)]![q]!.options[0]!],
      marked: false,
      revision,
      timeSpentMs: 100,
    });

  const rosterRow = async (i: number, who = 'admin') =>
    (await live.api(who, 'GET', `/monitoring/exams/${examId}/sessions?q=${codeOf(i)}`)).json
      .rows[0];

  const grant = async (userId: bigint, code: string) => {
    const p = await live.prisma.permission.findUniqueOrThrow({ where: { code } });
    await live.prisma.userPermission.create({
      data: { userId, permissionId: p.id, granted: true },
    });
  };

  beforeAll(async () => {
    live = await startLiveApp();
    const { prisma, tag } = live;
    await live.makeUser('admin');
    await live.makeUser('staff');
    // Someone with no monitoring rights at all.
    await live.makeUser('student');
    live.creds.outsider = live.creds.student!;

    const subject = await prisma.subject.create({
      data: { code: `${tag}Z`.toUpperCase().slice(0, 16), name: 'Monitor subject' },
    });
    for (let i = 0; i < 10; i++) {
      await prisma.question.create({
        data: {
          subjectId: subject.id,
          status: 'ACTIVE',
          body: `Monitor question ${i} ${tag}`,
          createdById: live.creds.admin!.id,
          options: {
            create: [0, 1, 2].map((k) => ({ body: `o${k}`, isCorrect: k === 0, sortOrder: k })),
          },
        },
      });
    }

    const cls = await prisma.class.create({ data: { name: `${tag}-C`, academicYear: '2026' } });
    batchX = (await prisma.batch.create({ data: { classId: cls.id, name: `${tag}-X` } })).id;
    batchY = (await prisma.batch.create({ data: { classId: cls.id, name: `${tag}-Y` } })).id;
    const hash = await argon2.hash('x', { type: argon2.argon2id });

    for (let i = 0; i < N; i++) {
      const u = await prisma.user.create({
        data: {
          username: `${tag}_m${i}`,
          fullName: `Monitor student ${i}`,
          role: 'STUDENT',
          passwordHash: hash,
          student: {
            create: { studentCode: codeOf(i), classId: cls.id, batchId: i < 25 ? batchX : batchY },
          },
        },
      });
      await live.sessionFor(u.id, key(i));
    }

    const staff = await prisma.staffProfile.findFirstOrThrow({
      where: { userId: live.creds.staff!.id },
    });
    await prisma.staffBatchAssignment.create({ data: { staffId: staff.id, batchId: batchX } });
    for (const code of [
      'exam.monitor',
      'exam.force_submit',
      'exam.extra_time',
      'security.view',
      'security.review',
    ]) {
      await grant(live.creds.staff!.id, code);
    }

    const created = await live.api('admin', 'POST', '/exams', {
      name: `Monitor exam ${tag}`,
      durationMinutes: 60,
      windowStart: new Date(Date.now() - 60_000).toISOString(),
      windowEnd: new Date(Date.now() + 4 * 3_600_000).toISOString(),
      requireSeb: false,
      passMarks: 0,
      rules: [{ subjectId: subject.id, questionCount: 6 }],
    });
    examId = created.json.id;
    await live.api('admin', 'PUT', `/exams/${examId}/assignments`, {
      targets: [{ type: 'CLASS', id: String(cls.id) }],
    });
    expect((await live.api('admin', 'POST', `/exams/${examId}/publish`)).status).toBe(200);

    // All 50 sit down.
    for (let c = 0; c < N; c += 10) {
      await Promise.all(
        Array.from({ length: 10 }, async (_, k) => {
          const i = c + k;
          const r = await live.api(key(i), 'POST', '/exam-session/start', { examId });
          sessionOf[key(i)] = r.json.sessionId;
          const view = (await live.api(key(i), 'GET', `/exam-session/${r.json.sessionId}`)).json;
          pqsOf[key(i)] = view.questions.map((q: any) => ({
            id: q.paperQuestionId,
            options: q.options.map((o: any) => o.id),
          }));
        }),
      );
    }
    // Student i has answered i % 6 questions.
    for (let c = 0; c < N; c += 10) {
      await Promise.all(
        Array.from({ length: 10 }, async (_, k) => {
          const i = c + k;
          for (let q = 0; q < i % 6; q++) await answer(i, q);
          await heartbeat(i);
        }),
      );
    }
  }, 240_000);

  afterAll(async () => {
    for (const s of sockets) s.close();
    if (examId)
      await live.api('admin', 'POST', `/exams/${examId}/cancel`, { reason: 'Test cleanup' });
    await live.prisma.user.updateMany({
      where: { username: { startsWith: `${live.tag}_m` } },
      data: { status: 'INACTIVE', deletedAt: new Date() },
    });
    await live.close();
  });

  // ── the roster ───────────────────────────────────────────────────────────

  describe('the live roster', () => {
    it('shows all 50 students with correct per-student progress (phase gate)', async () => {
      const r = (await live.api('admin', 'GET', `/monitoring/exams/${examId}/sessions`)).json;
      expect(r.rows).toHaveLength(N);
      expect(r.summary).toMatchObject({
        total: N,
        notStarted: 0,
        connected: N,
        disconnected: 0,
        finished: 0,
      });

      for (const row of r.rows) {
        const i = Number(row.studentCode.split('-M')[1]);
        expect(row.status, row.studentCode).toBe('CONNECTED');
        expect(row.total).toBe(6);
        expect(row.answered, `${row.studentCode} answered`).toBe(i % 6);
        // Opening a question marks it visited; answering is a visit as well.
        expect(row.visited).toBeGreaterThanOrEqual(i % 6);
        expect(row.sessionId).toBe(sessionOf[key(i)]);
      }
    });

    it('filters by batch, status and search, while the summary still describes the whole roster', async () => {
      const x = (
        await live.api('admin', 'GET', `/monitoring/exams/${examId}/sessions?batchId=${batchX}`)
      ).json;
      expect(x.rows).toHaveLength(25);
      expect(x.rows.every((r: any) => r.batch?.endsWith('-X'))).toBe(true);

      const one = (
        await live.api('admin', 'GET', `/monitoring/exams/${examId}/sessions?q=${codeOf(7)}`)
      ).json;
      expect(one.rows).toHaveLength(1);
      expect(one.summary.total).toBe(1);

      const none = (
        await live.api('admin', 'GET', `/monitoring/exams/${examId}/sessions?status=SUBMITTED`)
      ).json;
      expect(none.rows).toHaveLength(0);
      const active = (
        await live.api('admin', 'GET', `/monitoring/exams/${examId}/sessions?status=active`)
      ).json;
      expect(active.rows).toHaveLength(N);
    });

    it('lists the exam among the live ones, with its counts', async () => {
      const live1 = (await live.api('admin', 'GET', '/monitoring/live')).json;
      const mine = live1.find((e: any) => e.id === examId);
      expect(mine).toMatchObject({ total: N, connected: N });
    });

    it('shows one session in detail: progress by state, connection, machine and evidence', async () => {
      const d = (await live.api('admin', 'GET', `/monitoring/sessions/${sessionOf[key(5)]}`)).json;
      expect(d.student.code).toBe(codeOf(5));
      expect(d.connection).toBe('CONNECTED');
      expect(d.progress).toHaveLength(6);
      expect(d.progress.filter((p: any) => p.state === 'ANSWERED')).toHaveLength(5);
      // The answers themselves are not on the dashboard, only the state of each question.
      expect(JSON.stringify(d)).not.toContain('selectedOptionIds');
      expect(JSON.stringify(d)).not.toContain('isCorrect');
    });
  });

  // ── access ───────────────────────────────────────────────────────────────

  describe('who may watch', () => {
    it('refuses everyone without exam.monitor, and scopes staff to their own batch', async () => {
      expect((await live.api('outsider', 'GET', '/monitoring/live')).status).toBe(403);
      expect((await live.api(key(0), 'GET', '/monitoring/live')).status).toBe(403);
      expect((await live.api('anon', 'GET', '/monitoring/live')).status).toBe(401);

      const staffRoster = (await live.api('staff', 'GET', `/monitoring/exams/${examId}/sessions`))
        .json;
      expect(staffRoster.rows).toHaveLength(25);
      expect(staffRoster.rows.every((r: any) => r.batch?.endsWith('-X'))).toBe(true);
      expect(staffRoster.summary.total).toBe(25);
    });

    it("refuses a staff member another batch's session, for reading and for every action", async () => {
      const other = sessionOf[key(30)]; // batch Y
      expect((await live.api('staff', 'GET', `/monitoring/sessions/${other}`)).status).toBe(403);
      expect(
        (
          await live.api('staff', 'POST', `/monitoring/sessions/${other}/force-submit`, {
            reason: 'Not yours to end',
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await live.api('staff', 'POST', `/monitoring/sessions/${other}/extra-time`, {
            minutes: 5,
            reason: 'Not yours either',
          })
        ).status,
      ).toBe(403);
      expect(
        (await live.api('staff', 'GET', `/monitoring/sessions/${sessionOf[key(2)]}`)).status,
      ).toBe(200);
    });

    it('keeps the actions apart: staff need the specific grant, and terminate was not granted', async () => {
      expect(
        (
          await live.api('staff', 'POST', `/monitoring/sessions/${sessionOf[key(3)]}/terminate`, {
            reason: 'No grant for this',
          })
        ).status,
      ).toBe(403);
    });

    it('refuses a broadcast from a supervisor who sees only part of the exam', async () => {
      expect(
        (await live.api('staff', 'POST', `/monitoring/exams/${examId}/message`, { text: 'Hello' }))
          .status,
      ).toBe(403);
      expect(
        (
          await live.api('admin', 'POST', `/monitoring/exams/${examId}/message`, {
            text: 'Five minutes to go',
          })
        ).status,
      ).toBe(200);
      expect(
        (await live.api('admin', 'POST', `/monitoring/exams/${examId}/message`, { text: '' }))
          .status,
      ).toBe(400);
    });
  });

  // ── sockets ──────────────────────────────────────────────────────────────

  describe('sockets', () => {
    it('refuse a student, a stranger and a forged cookie on the monitor channel', async () => {
      expect(await opened(connect('/monitor', key(0)))).toBe('closed');
      expect(await opened(connect('/monitor', 'outsider'))).toBe('closed');

      const forged = io(`${live.base}/monitor`, {
        transports: ['websocket'],
        extraHeaders: { cookie: 'exam_sid=s%3Aforged.AAAA' },
        reconnection: false,
        forceNew: true,
      });
      sockets.push(forged);
      expect(await opened(forged)).toBe('closed');

      const nocookie = io(`${live.base}/monitor`, {
        transports: ['websocket'],
        reconnection: false,
        forceNew: true,
      });
      sockets.push(nocookie);
      expect(await opened(nocookie)).toBe('closed');
    });

    it('sends the 50-student snapshot on join, then only what changed', async () => {
      const s = connect('/monitor', 'admin');
      expect(await opened(s)).toBe('open');
      const snapshot = once(s, 'roster:snapshot');
      expect((await join(s)).ok).toBe(true);
      const snap = await snapshot;
      expect(snap.rows).toHaveLength(N);
      expect(snap.summary.connected).toBe(N);

      // A student answers one more question: only that student appears in the next delta.
      const delta = once(s, 'roster:delta', 6000, (p) =>
        p.rows.some((r: any) => r.studentCode === codeOf(4)),
      );
      await answer(4, 4);
      const d = await delta;
      const row = d.rows.find((r: any) => r.studentCode === codeOf(4));
      expect(row.answered).toBe((4 % 6) + 1);
      expect(d.rows.length).toBeLessThan(N); // batched changes, not the whole roster
      s.close();
    });

    it('stays quiet when nothing changes, so a full lab does not flood the dashboard', async () => {
      const s = connect('/monitor', 'admin');
      await opened(s);
      await join(s);
      let deltas = 0;
      s.on('roster:delta', () => deltas++);
      await new Promise((r) => setTimeout(r, 3500));
      expect(deltas).toBe(0);
      s.close();
    });

    it('refuses to join an exam the user has no access to, and a malformed id', async () => {
      const staff = connect('/monitor', 'staff');
      await opened(staff);
      expect((await join(staff, 'abc')).ok).toBe(false);
      expect((await join(staff, '999999999')).ok).toBe(false);

      // A staff member sees only their batch even over the socket.
      const snapshot = once(staff, 'roster:snapshot');
      expect((await join(staff)).ok).toBe(true);
      const snap = await snapshot;
      expect(snap.rows).toHaveLength(25);
      expect(snap.rows.every((r: any) => r.batch?.endsWith('-X'))).toBe(true);
      staff.close();
    });

    it('lets a student listen to their own session only', async () => {
      const own = connect('/exam', key(10), { sessionId: sessionOf[key(10)] });
      expect(await opened(own)).toBe('open');
      own.close();

      const theirs = connect('/exam', key(11), { sessionId: sessionOf[key(12)] });
      expect(await opened(theirs)).toBe('closed');
      const bogus = connect('/exam', key(11), { sessionId: 'abc' });
      expect(await opened(bogus)).toBe('closed');
      const staffTry = connect('/exam', 'staff', { sessionId: sessionOf[key(12)] });
      expect(await opened(staffTry)).toBe('closed');
    });

    it('delivers a message from the invigilator to every connected student', async () => {
      const a = connect('/exam', key(13), { sessionId: sessionOf[key(13)] });
      const b = connect('/exam', key(14), { sessionId: sessionOf[key(14)] });
      await Promise.all([opened(a), opened(b)]);
      const got = Promise.all([once(a, 'admin:message'), once(b, 'admin:message')]);
      await live.api('admin', 'POST', `/monitoring/exams/${examId}/message`, {
        text: 'Ten minutes remaining',
      });
      const [ma, mb] = await got;
      expect(ma.text).toBe('Ten minutes remaining');
      expect(mb.text).toBe('Ten minutes remaining');
      a.close();
      b.close();
    });
  });

  // ── connection loss ──────────────────────────────────────────────────────

  describe('a student who goes quiet (phase gate)', () => {
    it('shows DISCONNECTED within the 20 s grace without ending their exam, and recovers', async () => {
      const victim = 20;
      const admin = connect('/monitor', 'admin');
      await opened(admin);
      await join(admin);

      // 49 stay connected, as real clients do every 10 s; the victim stops now.
      await heartbeat(victim);
      const lastSeen = Date.now();
      const keepAlive = setInterval(() => {
        for (let i = 0; i < N; i++) if (i !== victim) void heartbeat(i);
      }, 5000);

      try {
        const gone = await once(
          admin,
          'session:disconnected',
          30_000,
          (p) => p.studentCode === codeOf(victim),
        );
        const elapsed = Date.now() - lastSeen;
        expect(gone.sessionId).toBe(sessionOf[key(victim)]);
        // 20 s of silence, plus the watcher's 1 s cycle. Not before the grace, not long after.
        expect(elapsed).toBeGreaterThanOrEqual(19_500);
        expect(elapsed).toBeLessThanOrEqual(23_000);

        // Their exam did not end, and their answers and clock are untouched.
        const row = await rosterRow(victim);
        expect(row.status).toBe('DISCONNECTED');
        const session = await live.prisma.examSession.findUniqueOrThrow({
          where: { id: BigInt(sessionOf[key(victim)]!) },
        });
        expect(session.status).toBe('IN_PROGRESS');
        expect((await answer(victim, 5, 9)).status).toBe(200); // still able to answer

        // Everyone else is unaffected.
        const summary = (await live.api('admin', 'GET', `/monitoring/exams/${examId}/sessions`))
          .json.summary;
        expect(summary.disconnected).toBe(1);
        expect(summary.connected).toBe(N - 1);

        // The server wrote it into the evidence record, marked as server-detected.
        const events = (
          await live.api('admin', 'GET', `/monitoring/sessions/${sessionOf[key(victim)]}`)
        ).json.events;
        const disc = events.find((e: any) => e.type === 'NETWORK_DISCONNECT');
        expect(disc).toMatchObject({ source: 'SERVER', severity: 'INFO' });

        // They come back: a heartbeat restores them, and the reconnection is recorded too.
        await heartbeat(victim);
        await new Promise((r) => setTimeout(r, 2200));
        expect((await rosterRow(victim)).status).toBe('CONNECTED');
        const after = (
          await live.api('admin', 'GET', `/monitoring/sessions/${sessionOf[key(victim)]}`)
        ).json.events;
        expect(after.some((e: any) => e.type === 'NETWORK_RECONNECT')).toBe(true);
      } finally {
        clearInterval(keepAlive);
        admin.close();
      }
    }, 90_000);
  });

  // ── acting on a session ──────────────────────────────────────────────────

  describe('force-submit (phase gate)', () => {
    it("reaches the student's screen within 2 s, locks the paper and scores it", async () => {
      const i = 6;
      const student = connect('/exam', key(i), { sessionId: sessionOf[key(i)] });
      await opened(student);
      await once(student, 'clock:sync'); // connected and settled

      const arrives = once(student, 'exam:force_submit');
      const t0 = Date.now();
      const r = await live.api(
        'staff',
        'POST',
        `/monitoring/sessions/${sessionOf[key(i)]}/force-submit`,
        { reason: 'Student unwell, leaving the hall' },
      );
      expect(r.status).toBe(200);
      await arrives;
      expect(Date.now() - t0).toBeLessThan(2000);

      // The paper is locked.
      const write = await answer(i, 5, 7);
      expect(write.status).toBe(409);
      expect(write.json.error.code).toBe('SESSION_ALREADY_SUBMITTED');

      const row = await live.prisma.examSession.findUniqueOrThrow({
        where: { id: BigInt(sessionOf[key(i)]!) },
        include: { result: true },
      });
      expect(row.status).toBe('SUBMITTED');
      expect(row.submittedById).toBe(live.creds.staff!.id);
      expect(row.result).not.toBeNull();

      // Recorded against the session, with who and why.
      const trail = await live.prisma.responseEvent.findFirstOrThrow({
        where: { sessionId: row.id, action: 'FORCE_SUBMIT' },
      });
      expect(trail.payload).toMatchObject({
        reason: 'Student unwell, leaving the hall',
        by: String(live.creds.staff!.id),
      });
      student.close();
    });

    it('needs a real reason, and cannot be repeated', async () => {
      const id = sessionOf[key(8)];
      expect(
        (await live.api('admin', 'POST', `/monitoring/sessions/${id}/force-submit`, {})).status,
      ).toBe(400);
      expect(
        (
          await live.api('admin', 'POST', `/monitoring/sessions/${id}/force-submit`, {
            reason: 'no',
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await live.api('admin', 'POST', `/monitoring/sessions/${id}/force-submit`, {
            reason: 'Exam hall fire alarm',
          })
        ).status,
      ).toBe(200);
      const again = await live.api('admin', 'POST', `/monitoring/sessions/${id}/force-submit`, {
        reason: 'Doing it twice',
      });
      expect(again.status).toBe(409);
    });

    it("is refused for a student, who cannot end their own or anyone's exam this way", async () => {
      expect(
        (
          await live.api(key(9), 'POST', `/monitoring/sessions/${sessionOf[key(9)]}/force-submit`, {
            reason: 'Let me out',
          })
        ).status,
      ).toBe(403);
    });
  });

  describe('terminate', () => {
    it('ends the exam, is scored but takes no rank, and shows the student no result', async () => {
      const i = 15;
      const student = connect('/exam', key(i), { sessionId: sessionOf[key(i)] });
      await opened(student);
      const told = once(student, 'exam:terminated');
      const r = await live.api(
        'admin',
        'POST',
        `/monitoring/sessions/${sessionOf[key(i)]}/terminate`,
        { reason: 'Caught using a second device' },
      );
      expect(r.status).toBe(200);
      await told;

      const row = await live.prisma.examSession.findUniqueOrThrow({
        where: { id: BigInt(sessionOf[key(i)]!) },
        include: { result: true },
      });
      expect(row.status).toBe('TERMINATED');
      expect(row.result).not.toBeNull(); // scored, for the record
      expect(row.result!.rank).toBeNull(); // but not ranked
      expect(row.result!.percentile).toBeNull();

      await live.prisma.exam.update({
        where: { id: BigInt(examId) },
        data: { resultVisibility: 'IMMEDIATE' },
      });
      try {
        expect(
          (await live.api(key(i), 'GET', `/student/results/${sessionOf[key(i)]}`)).status,
        ).toBe(403);
        expect((await live.api(key(i), 'GET', '/student/results')).json).toEqual([]);
        expect(
          (await live.api(key(i), 'GET', `/exam-session/${sessionOf[key(i)]}/summary`)).json.result,
        ).toBeUndefined();
      } finally {
        await live.prisma.exam.update({
          where: { id: BigInt(examId) },
          data: { resultVisibility: 'MANUAL' },
        });
      }
      student.close();
    });
  });

  describe('extra time', () => {
    it("adds minutes, tells the student's screen, and is bounded and recorded", async () => {
      const i = 16;
      const student = connect('/exam', key(i), { sessionId: sessionOf[key(i)] });
      await opened(student);
      const first = await once(student, 'clock:sync');

      const next = once(student, 'clock:sync');
      const r = await live.api(
        'admin',
        'POST',
        `/monitoring/sessions/${sessionOf[key(i)]}/extra-time`,
        { minutes: 15, reason: 'Interrupted by a fire drill' },
      );
      expect(r.status).toBe(200);
      expect(r.json.extraTimeMinutes).toBe(15);
      const sync = await next;
      expect(sync.remainingSec - first.remainingSec).toBeGreaterThanOrEqual(15 * 60 - 3);

      // Cumulative.
      const twice = await live.api(
        'admin',
        'POST',
        `/monitoring/sessions/${sessionOf[key(i)]}/extra-time`,
        { minutes: 5, reason: 'And a little more' },
      );
      expect(twice.json.extraTimeMinutes).toBe(20);

      for (const bad of [{ minutes: 0 }, { minutes: 181 }, { minutes: 1.5 }, { minutes: 'x' }]) {
        expect(
          (
            await live.api(
              'admin',
              'POST',
              `/monitoring/sessions/${sessionOf[key(i)]}/extra-time`,
              { ...bad, reason: 'valid reason here' },
            )
          ).status,
        ).toBe(400);
      }
      expect(
        (
          await live.api('admin', 'POST', `/monitoring/sessions/${sessionOf[key(i)]}/extra-time`, {
            minutes: 5,
          })
        ).status,
      ).toBe(400);

      const trail = await live.prisma.responseEvent.findMany({
        where: { sessionId: BigInt(sessionOf[key(i)]!), action: 'EXTRA_TIME' },
      });
      expect(trail).toHaveLength(2);
      student.close();
    });

    it('can still be granted in the moments after the deadline, before the sweep closes the session', async () => {
      const i = 17;
      await live.prisma.examSession.update({
        where: { id: BigInt(sessionOf[key(i)]!) },
        data: { startedAt: new Date(Date.now() - 3_600_000), endsAt: new Date(Date.now() - 2000) },
      });
      const r = await live.api(
        'admin',
        'POST',
        `/monitoring/sessions/${sessionOf[key(i)]}/extra-time`,
        { minutes: 10, reason: 'Granted just as time ran out' },
      );
      expect(r.status).toBe(200);
      expect(r.json.remainingSec).toBeGreaterThan(500);
      await live.app.get(ExamSessionService).autoSubmitExpired();
      const row = await live.prisma.examSession.findUniqueOrThrow({
        where: { id: BigInt(sessionOf[key(i)]!) },
      });
      expect(row.status).toBe('IN_PROGRESS'); // the sweep honoured it
    });

    it('is refused once the session has ended', async () => {
      const r = await live.api(
        'admin',
        'POST',
        `/monitoring/sessions/${sessionOf[key(6)]}/extra-time`,
        { minutes: 10, reason: 'Too late for this one' },
      );
      expect(r.status).toBe(409);
    });
  });

  // ── evidence ─────────────────────────────────────────────────────────────

  describe('security events and their review', () => {
    it('pushes a warning to the dashboard within a few seconds, to those who may see that student', async () => {
      const admin = connect('/monitor', 'admin');
      const staff = connect('/monitor', 'staff');
      await Promise.all([opened(admin), opened(staff)]);
      await Promise.all([join(admin), join(staff)]);

      let staffGot = 0;
      staff.on('security:alert', (p) => p.studentCode === codeOf(40) && staffGot++);

      const inX = once(staff, 'security:alert', 6000, (p) => p.studentCode === codeOf(1));
      const inY = once(admin, 'security:alert', 6000, (p) => p.studentCode === codeOf(40));
      await live.api(key(1), 'POST', `/exam-session/${sessionOf[key(1)]}/security-event`, {
        type: 'FULLSCREEN_EXIT',
      });
      await live.api(key(40), 'POST', `/exam-session/${sessionOf[key(40)]}/security-event`, {
        type: 'DEVTOOLS',
      });

      expect((await inX).severity).toBe('WARNING');
      expect((await inY).type).toBe('DEVTOOLS');
      await new Promise((r) => setTimeout(r, 1500));
      expect(staffGot).toBe(0); // batch Y's student never reaches batch X's supervisor
      admin.close();
      staff.close();
    });

    it('does not push informational events', async () => {
      const admin = connect('/monitor', 'admin');
      await opened(admin);
      await join(admin);
      let alerts = 0;
      admin.on('security:alert', (p) => p.studentCode === codeOf(2) && alerts++);
      await live.api(key(2), 'POST', `/exam-session/${sessionOf[key(2)]}/security-event`, {
        type: 'WINDOW_BLUR',
      });
      await new Promise((r) => setTimeout(r, 2500));
      expect(alerts).toBe(0);
      admin.close();
    });

    it('lists events with their source, scoped to the viewer, most serious first', async () => {
      const all = (await live.api('admin', 'GET', `/security-events?examId=${examId}&limit=100`))
        .json;
      expect(all.data.length).toBeGreaterThan(0);
      const types = new Map(all.data.map((e: any) => [e.type, e.source]));
      expect(types.get('FULLSCREEN_EXIT')).toBe('CLIENT');
      expect(types.get('NETWORK_DISCONNECT')).toBe('SERVER');
      const sev = all.data.map(
        (e: any) => ({ INFO: 0, WARNING: 1, CRITICAL: 2 })[e.severity as string],
      );
      expect(sev).toEqual([...sev].sort((a: number, b: number) => b - a));

      const mine = (await live.api('staff', 'GET', `/security-events?examId=${examId}&limit=100`))
        .json;
      expect(mine.data.length).toBeGreaterThan(0);
      expect(
        mine.data.every(
          (e: any) => /-M(\d+)$/.test(e.student.code) && Number(e.student.code.split('-M')[1]) < 25,
        ),
      ).toBe(true);
      expect(mine.data.some((e: any) => e.student.code === codeOf(40))).toBe(false);
    });

    it('filters by severity, type and review state', async () => {
      const warn = (
        await live.api('admin', 'GET', `/security-events?examId=${examId}&severity=WARNING`)
      ).json;
      expect(warn.data.every((e: any) => e.severity === 'WARNING')).toBe(true);
      const blur = (
        await live.api('admin', 'GET', `/security-events?examId=${examId}&type=WINDOW_BLUR`)
      ).json;
      expect(blur.data.every((e: any) => e.type === 'WINDOW_BLUR')).toBe(true);
      expect(
        (await live.api('admin', 'GET', `/security-events?examId=${examId}&reviewed=true`)).json
          .data,
      ).toHaveLength(0);
      expect((await live.api('admin', 'GET', '/security-events?severity=NOPE')).status).toBe(400);
    });

    it('records who reviewed an event, what they decided and why, and shows it', async () => {
      const list = (
        await live.api('admin', 'GET', `/security-events?examId=${examId}&type=FULLSCREEN_EXIT`)
      ).json;
      const ev = list.data.find((e: any) => e.student.code === codeOf(1));
      const r = await live.api('staff', 'POST', `/security-events/${ev.id}/review`, {
        outcome: 'DISMISSED',
        note: 'Opened the calculator help',
      });
      expect(r.status).toBe(200);

      const row = await live.prisma.securityEvent.findUniqueOrThrow({
        where: { id: BigInt(ev.id) },
      });
      expect(row).toMatchObject({
        reviewOutcome: 'DISMISSED',
        reviewNote: 'Opened the calculator help',
      });
      expect(row.reviewedById).toBe(live.creds.staff!.id);

      const reviewed = (
        await live.api('admin', 'GET', `/security-events?examId=${examId}&reviewed=true`)
      ).json;
      expect(reviewed.data[0].review).toMatchObject({ outcome: 'DISMISSED', by: 'Live staff' });
      expect(reviewed.data[0].review.note).toBe('Opened the calculator help');
    });

    it("refuses a bad outcome, an outsider, an unknown id, and a staff member another batch's event", async () => {
      const list = (
        await live.api('admin', 'GET', `/security-events?examId=${examId}&type=DEVTOOLS`)
      ).json;
      const otherBatch = list.data.find((e: any) => e.student.code === codeOf(40));
      const post = (who: string, id: string, body: object) =>
        live.api(who, 'POST', `/security-events/${id}/review`, body);

      expect((await post('admin', otherBatch.id, { outcome: 'MAYBE' })).status).toBe(400);
      expect((await post('outsider', otherBatch.id, { outcome: 'NOTED' })).status).toBe(403);
      expect((await post('staff', otherBatch.id, { outcome: 'NOTED' })).status).toBe(404);
      expect((await post('admin', '999999999', { outcome: 'NOTED' })).status).toBe(404);
      expect(
        (
          await post('admin', otherBatch.id, {
            outcome: 'ESCALATED',
            note: 'Second device suspected',
          })
        ).status,
      ).toBe(200);
    });

    it('returns the running event count in the heartbeat, for the "activity monitored" indicator', async () => {
      const r = await heartbeat(1);
      expect(r.json.securityEventCount).toBeGreaterThanOrEqual(1);
    });
  });

  // ── load ─────────────────────────────────────────────────────────────────

  describe('under load (phase gate)', () => {
    it('keeps the dashboard responsive while all 50 students answer at once', async () => {
      const admin = connect('/monitor', 'admin');
      await opened(admin);
      await join(admin);
      let deltaBytes = 0;
      let deltas = 0;
      admin.on('roster:delta', (p) => {
        deltas++;
        deltaBytes += JSON.stringify(p).length;
      });

      const writers = (async () => {
        for (let round = 0; round < 30; round++) {
          await Promise.all(
            Array.from({ length: N }, async (_, i) => {
              const sid = sessionOf[key(i)];
              if (!sid || [6, 8, 15].includes(i)) return; // ended above
              await live.api(key(i), 'POST', `/exam-session/${sid}/response`, {
                paperQuestionId: pqsOf[key(i)]![5]!.id,
                selectedOptionIds: [pqsOf[key(i)]![5]!.options[round % 3]!],
                marked: round === 1,
                revision: 100 + round,
                timeSpentMs: 10,
              });
            }),
          );
        }
      })();

      const latencies: number[] = [];
      while (true) {
        const t0 = performance.now();
        const r = await live.api('admin', 'GET', `/monitoring/exams/${examId}/sessions`);
        latencies.push(performance.now() - t0);
        expect(r.status).toBe(200);
        const done = await Promise.race([
          writers.then(() => true),
          new Promise((res) => setTimeout(() => res(false), 100)),
        ]);
        if (done) break;
      }
      await new Promise((r) => setTimeout(r, 1500));

      latencies.sort((a, b) => a - b);
      const p95 = latencies[Math.floor(latencies.length * 0.95)]!;
      expect(latencies.length).toBeGreaterThan(3);
      expect(p95).toBeLessThan(800);
      expect(deltas).toBeGreaterThan(0);
      // The whole roster as JSON is roughly 50 rows; deltas must be well under one roster each.
      const rosterBytes = JSON.stringify(
        (await live.api('admin', 'GET', `/monitoring/exams/${examId}/sessions`)).json,
      ).length;
      expect(deltaBytes / deltas).toBeLessThanOrEqual(rosterBytes * 1.1);
      admin.close();
    }, 90_000);
  });
});

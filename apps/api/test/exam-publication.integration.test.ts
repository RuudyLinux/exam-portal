/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import argon2 from 'argon2';

import { startLiveApp, type LiveApp } from './helpers/live-app';

/**
 * Exam publication handoff, against the live API and database:
 * staff prepare and submit; only Admin publishes the exact submitted version,
 * returns it with feedback, or rejects it with a reason.
 *
 * Runs only when RUN_DB_TESTS=1.
 */
const enabled = process.env.RUN_DB_TESTS === '1' && !!process.env.DATABASE_URL;

describe.skipIf(!enabled)('exam publication handoff (live API)', () => {
  let live: LiveApp;
  let tag = '';
  let subjectId = 0;
  let classId = 0;
  let batchId = 0;
  const questionIds: bigint[] = [];
  const studentUserIds: bigint[] = [];

  const draftBody = () => ({
    name: `Handoff ${Math.random().toString(36).slice(2, 7)}`,
    durationMinutes: 30,
    windowStart: new Date(Date.now() + 3_600_000).toISOString(),
    windowEnd: new Date(Date.now() + 7_200_000).toISOString(),
    passMarks: 4,
    rules: [{ subjectId, questionCount: 3 }],
  });

  /** A staff-made draft, assigned to the batch: ready to submit. */
  async function staffDraft(): Promise<string> {
    const created = await live.api('staff', 'POST', '/exams', draftBody());
    expect(created.status).toBe(201);
    const id = created.json.id as string;
    const assigned = await live.api('staff', 'PUT', `/exams/${id}/assignments`, {
      targets: [{ type: 'BATCH', id: String(batchId) }],
    });
    expect(assigned.status).toBe(200);
    return id;
  }

  async function addStudent(i: number | string) {
    const u = await live.prisma.user.create({
      data: {
        username: `${tag}_h${i}`,
        fullName: `Handoff student ${i}`,
        role: 'STUDENT',
        passwordHash: await argon2.hash('x', { type: argon2.argon2id }),
        student: { create: { studentCode: `${tag}-H${i}`, classId, batchId } },
      },
    });
    studentUserIds.push(u.id);
  }

  const roster = async (id: string) =>
    live.prisma.examEligibleStudent.count({ where: { examId: BigInt(id) } });
  const history = async (id: string) =>
    live.prisma.examSubmission.findMany({
      where: { examId: BigInt(id) },
      orderBy: { version: 'asc' },
    });

  beforeAll(async () => {
    live = await startLiveApp();
    tag = live.tag;
    await live.makeUser('admin');
    await live.makeUser('staff');
    const { prisma } = live;

    subjectId = (
      await prisma.subject.create({
        data: { code: `${tag}P`.toUpperCase().slice(0, 16), name: 'Handoff subject' },
      })
    ).id;
    for (let i = 0; i < 6; i++) {
      const q = await prisma.question.create({
        data: {
          subjectId,
          difficulty: 'MEDIUM',
          status: 'ACTIVE',
          body: `Handoff question ${i} ${Math.random()}`,
          createdById: live.creds.admin!.id,
          options: {
            create: [0, 1, 2, 3].map((k) => ({
              body: `opt ${k}`,
              isCorrect: k === 0,
              sortOrder: k,
            })),
          },
        },
      });
      questionIds.push(q.id);
    }
    classId = (await prisma.class.create({ data: { name: `${tag}-HC`, academicYear: '2026' } })).id;
    batchId = (await prisma.batch.create({ data: { classId, name: `${tag}-HB` } })).id;
    for (let i = 0; i < 2; i++) await addStudent(i);

    const staff = await prisma.staffProfile.findFirstOrThrow({
      where: { userId: live.creds.staff!.id },
    });
    await prisma.staffSubjectAssignment.create({ data: { staffId: staff.id, subjectId } });
    await prisma.staffBatchAssignment.create({ data: { staffId: staff.id, batchId } });
    for (const code of ['exam.create', 'exam.edit', 'exam.assign']) {
      const p = await prisma.permission.findUniqueOrThrow({ where: { code } });
      await prisma.userPermission.create({
        data: { userId: live.creds.staff!.id, permissionId: p.id, granted: true },
      });
    }
  }, 120_000);

  afterAll(async () => {
    // Submission history and exams are evidence and stay; the people are retired.
    await live.prisma.user
      .updateMany({
        where: {
          id: {
            in: [
              ...studentUserIds,
              live.creds.staff!.id,
              live.creds.admin!.id,
              ...(live.creds.admin2 ? [live.creds.admin2.id] : []),
            ],
          },
        },
        data: { status: 'INACTIVE' },
      })
      .catch(() => undefined);
    await live.close();
  });

  it('staff submit: READY_FOR_PUBLICATION, version 1, pending', async () => {
    const id = await staffDraft();
    const r = await live.api('staff', 'POST', `/exams/${id}/submit`);
    expect(r.status).toBe(200);
    expect(r.json.status).toBe('READY_FOR_PUBLICATION');
    const h = await history(id);
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ version: 1, outcome: 'PENDING' });
    expect(h[0]!.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(await roster(id)).toBe(0); // nothing frozen until Admin publishes
  });

  it('a submitted exam is locked for staff and admin alike', async () => {
    const id = await staffDraft();
    await live.api('staff', 'POST', `/exams/${id}/submit`);
    for (const who of ['staff', 'admin'] as const) {
      const patch = await live.api(who, 'PATCH', `/exams/${id}`, { name: 'Changed' });
      expect([403, 409]).toContain(patch.status);
      const blueprint = await live.api(who, 'PUT', `/exams/${id}/blueprint`, {
        rules: [{ subjectId, questionCount: 2 }],
      });
      expect(blueprint.status).toBe(409);
      const assign = await live.api(who, 'PUT', `/exams/${id}/assignments`, { targets: [] });
      expect(assign.status).toBe(409);
    }
    expect((await live.api('admin', 'DELETE', `/exams/${id}`)).status).toBe(409);
    expect((await live.api('staff', 'POST', `/exams/${id}/submit`)).status).toBe(409);
  });

  it('return needs real feedback, sends it back as an editable draft, and resubmission is version 2', async () => {
    const id = await staffDraft();
    await live.api('staff', 'POST', `/exams/${id}/submit`);

    expect((await live.api('admin', 'POST', `/exams/${id}/return`, {})).status).toBe(400);
    expect(
      (await live.api('admin', 'POST', `/exams/${id}/return`, { feedback: '          ' })).status,
    ).toBe(400);
    expect((await history(id))[0]!.outcome).toBe('PENDING'); // nothing changed

    const back = await live.api('admin', 'POST', `/exams/${id}/return`, {
      feedback: 'Move the window to the morning slot, please.',
    });
    expect(back.status).toBe(200);
    expect(back.json.status).toBe('DRAFT');

    const edited = await live.api('staff', 'PATCH', `/exams/${id}`, { durationMinutes: 45 });
    expect(edited.status).toBe(200);
    expect((await live.api('staff', 'POST', `/exams/${id}/submit`)).status).toBe(200);

    const h = await history(id);
    expect(h.map((s) => [s.version, s.outcome])).toEqual([
      [1, 'RETURNED'],
      [2, 'PENDING'],
    ]);
    expect(h[0]!.decisionNote).toBe('Move the window to the morning slot, please.');
    expect(h[0]!.fingerprint).not.toBe(h[1]!.fingerprint);

    const listed = await live.api('staff', 'GET', `/exams/${id}/submissions`);
    expect(listed.status).toBe(200);
    expect(listed.json.map((s: any) => s.version)).toEqual([2, 1]);
  });

  it('admin publishes the submitted version: roster frozen once, history PUBLISHED', async () => {
    const id = await staffDraft();
    await live.api('staff', 'POST', `/exams/${id}/submit`);
    const queue = await live.api('admin', 'GET', '/exams?status=READY_FOR_PUBLICATION&limit=100');
    const row = queue.json.data.find((e: any) => e.id === id);
    expect(row.pendingSubmission.version).toBe(1);
    expect(row.pendingSubmission.submittedBy.id).toBe(live.creds.staff!.id.toString());

    const published = await live.api('admin', 'POST', `/exams/${id}/publish`);
    expect(published.status).toBe(200);
    expect(published.json.status).toBe('PUBLISHED');
    expect(await roster(id)).toBe(studentUserIds.length);
    const h = await history(id);
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ outcome: 'PUBLISHED' });
    expect(h[0]!.decidedById).toBe(live.creds.admin!.id);

    // Publishing again changes nothing.
    expect((await live.api('admin', 'POST', `/exams/${id}/publish`)).status).toBe(409);
    expect(await roster(id)).toBe(studentUserIds.length);
  });

  it('two admins publishing at once: one wins, one roster', async () => {
    const id = await staffDraft();
    await live.api('staff', 'POST', `/exams/${id}/submit`);
    const results = await Promise.all([
      live.api('admin', 'POST', `/exams/${id}/publish`),
      live.api('admin', 'POST', `/exams/${id}/publish`),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await roster(id)).toBe(studentUserIds.length);
    expect((await history(id)).filter((s) => s.outcome === 'PUBLISHED')).toHaveLength(1);
  });

  it('a roster change after submission invalidates it instead of publishing', async () => {
    const id = await staffDraft();
    await live.api('staff', 'POST', `/exams/${id}/submit`);
    await addStudent(`late${Date.now() % 1000}`);

    const r = await live.api('admin', 'POST', `/exams/${id}/publish`);
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe('SUBMISSION_STALE');
    expect(r.json.error.details.changed).toEqual(['roster']);

    const exam = await live.prisma.exam.findUniqueOrThrow({ where: { id: BigInt(id) } });
    expect(exam.status).toBe('DRAFT');
    expect(await roster(id)).toBe(0);
    const h = await history(id);
    expect(h[0]).toMatchObject({ outcome: 'INVALIDATED' });
    expect(h[0]!.decisionNote).toContain('roster');

    // Resubmitting the current state publishes it.
    await live.api('staff', 'POST', `/exams/${id}/submit`);
    expect((await live.api('admin', 'POST', `/exams/${id}/publish`)).status).toBe(200);
    expect(await roster(id)).toBe(studentUserIds.length);
  });

  it('reject needs a reason and is final', async () => {
    const id = await staffDraft();
    await live.api('staff', 'POST', `/exams/${id}/submit`);
    expect((await live.api('admin', 'POST', `/exams/${id}/reject`, { reason: 'no' })).status).toBe(
      400,
    );
    const r = await live.api('admin', 'POST', `/exams/${id}/reject`, {
      reason: 'Duplicates the mid-term already scheduled.',
    });
    expect(r.status).toBe(200);
    expect(r.json.status).toBe('REJECTED');
    expect((await live.api('staff', 'POST', `/exams/${id}/submit`)).status).toBe(409);
    expect((await live.api('admin', 'POST', `/exams/${id}/publish`)).status).toBe(409);
    expect(
      (await live.api('staff', 'PATCH', `/exams/${id}`, { name: 'A valid new name' })).status,
    ).toBe(409);
    expect((await history(id))[0]).toMatchObject({ outcome: 'REJECTED' });
  });

  it('staff cannot publish, return or reject, even holding a leftover exam.publish grant', async () => {
    const id = await staffDraft();
    await live.api('staff', 'POST', `/exams/${id}/submit`);
    const p = await live.prisma.permission.findUniqueOrThrow({ where: { code: 'exam.publish' } });
    await live.prisma.userPermission.create({
      data: { userId: live.creds.staff!.id, permissionId: p.id, granted: true },
    });
    try {
      expect((await live.api('staff', 'POST', `/exams/${id}/publish`)).status).toBe(403);
      const note = { feedback: 'Please change it.', reason: 'Please change it.' };
      expect((await live.api('staff', 'POST', `/exams/${id}/return`, note)).status).toBe(403);
      expect((await live.api('staff', 'POST', `/exams/${id}/reject`, note)).status).toBe(403);
      const me = await live.api('staff', 'GET', '/auth/me');
      expect(me.json.user.permissions).not.toContain('exam.publish');
    } finally {
      await live.prisma.userPermission.deleteMany({
        where: { userId: live.creds.staff!.id, permissionId: p.id },
      });
    }
    expect((await history(id))[0]!.outcome).toBe('PENDING');
  });

  it('cancelling a submitted exam invalidates the pending version', async () => {
    const id = await staffDraft();
    await live.api('staff', 'POST', `/exams/${id}/submit`);
    const r = await live.api('admin', 'POST', `/exams/${id}/cancel`, { reason: 'Term moved.' });
    expect(r.status).toBe(200);
    expect(r.json.status).toBe('CANCELLED');
    expect((await history(id))[0]).toMatchObject({ outcome: 'INVALIDATED' });
  });

  it("admin's own one-step publish of a draft is recorded as a published version", async () => {
    const created = await live.api('admin', 'POST', '/exams', draftBody());
    const id = created.json.id as string;
    await live.api('admin', 'PUT', `/exams/${id}/assignments`, {
      targets: [{ type: 'BATCH', id: String(batchId) }],
    });
    expect((await live.api('admin', 'POST', `/exams/${id}/publish`)).status).toBe(200);
    const h = await history(id);
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ version: 1, outcome: 'PUBLISHED' });
    expect(h[0]!.submittedById).toBe(live.creds.admin!.id);
  });

  describe('second-admin approval setting', () => {
    const setting = (who: string, requireSecondAdmin: boolean) =>
      live.api(who, 'PUT', '/system/settings/publication', { requireSecondAdmin });

    beforeAll(async () => {
      const u = await live.prisma.user.create({
        data: {
          username: `${tag}_admin2`,
          fullName: 'Second Admin',
          role: 'ADMIN',
          passwordHash: await argon2.hash('x', { type: argon2.argon2id }),
          mustChangePassword: false,
        },
      });
      await live.sessionFor(u.id, 'admin2');
    });

    afterAll(async () => {
      // Global setting: always leave it off for the other suites.
      await setting('admin', false);
    });

    it('is off by default and only Admin can read or change it', async () => {
      const r = await live.api('admin', 'GET', '/system/settings/publication');
      expect(r.status).toBe(200);
      expect(r.json).toEqual({ requireSecondAdmin: false });
      expect((await live.api('staff', 'GET', '/system/settings/publication')).status).toBe(403);
      expect((await setting('staff', true)).status).toBe(403);
    });

    it('when on, an admin cannot publish their own exam; a second admin can', async () => {
      const on = await setting('admin', true);
      expect(on.status).toBe(200);
      expect(on.json).toEqual({ requireSecondAdmin: true });
      const audit = await live.prisma.auditLog.findFirst({
        where: { action: 'settings.publication', actorUserId: live.creds.admin!.id },
      });
      expect(audit).not.toBeNull();

      const created = await live.api('admin', 'POST', '/exams', draftBody());
      const id = created.json.id as string;
      await live.api('admin', 'PUT', `/exams/${id}/assignments`, {
        targets: [{ type: 'BATCH', id: String(batchId) }],
      });

      const direct = await live.api('admin', 'POST', `/exams/${id}/publish`);
      expect(direct.status).toBe(403);
      expect(direct.json.error.code).toBe('SECOND_APPROVER_REQUIRED');
      expect(await history(id)).toHaveLength(0);

      expect((await live.api('admin', 'POST', `/exams/${id}/submit`)).status).toBe(200);
      const own = await live.api('admin', 'POST', `/exams/${id}/publish`);
      expect(own.status).toBe(403);
      expect(own.json.error.code).toBe('SECOND_APPROVER_REQUIRED');
      expect((await history(id))[0]!.outcome).toBe('PENDING');

      const second = await live.api('admin2', 'POST', `/exams/${id}/publish`);
      expect(second.status).toBe(200);
      expect(second.json.status).toBe('PUBLISHED');
      expect((await history(id))[0]).toMatchObject({
        outcome: 'PUBLISHED',
        submittedById: live.creds.admin!.id,
        decidedById: live.creds.admin2!.id,
      });
    });

    it('when on, staff submissions still need only one admin', async () => {
      await setting('admin', true);
      const id = await staffDraft();
      await live.api('staff', 'POST', `/exams/${id}/submit`);
      expect((await live.api('admin', 'POST', `/exams/${id}/publish`)).status).toBe(200);
    });

    it('when off, the one-step admin publish works again', async () => {
      expect((await setting('admin', false)).json).toEqual({ requireSecondAdmin: false });
      const created = await live.api('admin', 'POST', '/exams', draftBody());
      const id = created.json.id as string;
      await live.api('admin', 'PUT', `/exams/${id}/assignments`, {
        targets: [{ type: 'BATCH', id: String(batchId) }],
      });
      expect((await live.api('admin', 'POST', `/exams/${id}/publish`)).status).toBe(200);
    });
  });

  it('the exam list carries the pending submission and the latest decision', async () => {
    const id = await staffDraft();
    await live.api('staff', 'POST', `/exams/${id}/submit`);
    const row = async () =>
      (await live.api('staff', 'GET', '/exams?limit=100')).json.data.find((e: any) => e.id === id);
    expect((await row()).pendingSubmission).toMatchObject({ version: 1 });
    expect((await row()).latestDecision).toBeNull();

    await live.api('admin', 'POST', `/exams/${id}/return`, {
      feedback: 'Shorten the window please.',
    });
    const after = await row();
    expect(after.pendingSubmission).toBeNull();
    expect(after.latestDecision).toMatchObject({
      version: 1,
      outcome: 'RETURNED',
      decidedBy: { id: String(live.creds.admin!.id) },
    });
  });

  it('history says what changed between consecutive versions', async () => {
    const id = await staffDraft();
    await live.api('staff', 'POST', `/exams/${id}/submit`);
    await live.api('admin', 'POST', `/exams/${id}/return`, {
      feedback: 'Make it 45 minutes long.',
    });
    expect((await live.api('staff', 'PATCH', `/exams/${id}`, { durationMinutes: 45 })).status).toBe(
      200,
    );
    await live.api('staff', 'POST', `/exams/${id}/submit`);

    const h = await live.api('staff', 'GET', `/exams/${id}/submissions`);
    expect(h.status).toBe(200);
    expect(h.json.map((v: any) => [v.version, v.changedFromPrevious])).toEqual([
      [2, ['schedule']],
      [1, null],
    ]);
    expect(h.json[0].snapshot).toBeUndefined();
  });

  it('an unpublishable draft cannot be submitted', async () => {
    const created = await live.api('staff', 'POST', '/exams', draftBody());
    const r = await live.api('staff', 'POST', `/exams/${created.json.id}/submit`);
    expect(r.status).toBe(400);
    expect(r.json.error.code).toBe('EXAM_NOT_PUBLISHABLE');
    expect(await history(created.json.id)).toHaveLength(0);
  });
});

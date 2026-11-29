/* eslint-disable @typescript-eslint/no-explicit-any, no-restricted-syntax --
 * Fixtures write answer keys (`isCorrect: true`) as test data, which the
 * restricted-syntax rule (a guard for student-facing reads) is not about.
 * Response bodies are untyped JSON. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import argon2 from 'argon2';
import type { Prisma } from '@prisma/client';
import { scoreQuestion } from '@exam/shared';

import { startLiveApp, type LiveApp } from './helpers/live-app';
import { PapersService, type QuestionSnapshot } from '../src/modules/exams/papers.service';

/**
 * Phase 3 gate (docs/05):
 *  - editing a question after generation does not change any existing paper;
 *  - publishing an infeasible blueprint fails at publish with a per-rule shortfall.
 * (The 1000-paper property test lives with the engine in @exam/shared.)
 *
 * Opt-in with RUN_DB_TESTS=1.
 */
const enabled = process.env.RUN_DB_TESTS === '1' && !!process.env.DATABASE_URL;

describe.skipIf(!enabled)('exams: blueprint, assignment, publish and papers (live API)', () => {
  let live: LiveApp;
  let subjectId = 0;
  let otherSubjectId = 0;
  let batchId = 0;
  let classId = 0;
  const studentIds: bigint[] = [];
  const questionIds: bigint[] = [];
  const examIds: string[] = [];
  let tag = '';

  const window = () => ({
    windowStart: new Date(Date.now() + 3_600_000).toISOString(),
    windowEnd: new Date(Date.now() + 7_200_000).toISOString(),
  });

  const body = (rules: object[], extra: object = {}) => ({
    name: `Exam ${Math.random().toString(36).slice(2, 7)}`,
    durationMinutes: 60,
    ...window(),
    passMarks: 10,
    rules,
    ...extra,
  });

  const rule = (extra: object = {}) => ({ subjectId, questionCount: 5, ...extra });

  async function createExam(rules: object[], extra: object = {}, who: 'admin' | 'staff' = 'admin') {
    const r = await live.api(who, 'POST', '/exams', body(rules, extra));
    if (r.status === 201) examIds.push(r.json.id);
    return r;
  }

  const grant = async (code: string) => {
    const p = await live.prisma.permission.findUniqueOrThrow({ where: { code } });
    await live.prisma.userPermission.create({
      data: { userId: live.creds.staff!.id, permissionId: p.id, granted: true },
    });
  };

  beforeAll(async () => {
    live = await startLiveApp();
    tag = live.tag;
    await live.makeUser('admin');
    await live.makeUser('staff');
    await live.makeUser('student');
    const { prisma } = live;
    const adminId = live.creds.admin!.id;

    subjectId = (
      await prisma.subject.create({
        data: { code: `${tag}A`.toUpperCase().slice(0, 16), name: 'Exam subject' },
      })
    ).id;
    otherSubjectId = (
      await prisma.subject.create({
        data: { code: `${tag}B`.toUpperCase().slice(0, 16), name: 'Other subject' },
      })
    ).id;
    const ch1 = await prisma.chapter.create({ data: { subjectId, name: 'Chapter 1' } });
    const ch2 = await prisma.chapter.create({ data: { subjectId, name: 'Chapter 2' } });

    // 40 ACTIVE questions: ch1 has 10 easy + 10 hard, ch2 has 20 medium.
    const make = async (n: number, chapterId: number, difficulty: 'EASY' | 'MEDIUM' | 'HARD') => {
      for (let i = 0; i < n; i++) {
        const q = await prisma.question.create({
          data: {
            subjectId,
            chapterId,
            difficulty,
            status: 'ACTIVE',
            body: `Pool question ${difficulty} ${chapterId}-${i} ${Math.random()}`,
            createdById: adminId,
            options: {
              create: [0, 1, 2, 3].map((k) => ({
                body: `opt ${k}`,
                isCorrect: k === 1,
                sortOrder: k,
              })),
            },
          },
        });
        questionIds.push(q.id);
      }
    };
    await make(10, ch1.id, 'EASY');
    await make(10, ch1.id, 'HARD');
    await make(20, ch2.id, 'MEDIUM');

    classId = (await prisma.class.create({ data: { name: `${tag}-C`, academicYear: '2026' } })).id;
    batchId = (await prisma.batch.create({ data: { classId, name: `${tag}-B` } })).id;
    for (let i = 0; i < 3; i++) {
      const u = await prisma.user.create({
        data: {
          username: `${tag}_s${i}`,
          fullName: `Roster student ${i}`,
          role: 'STUDENT',
          passwordHash: await argon2.hash('x', { type: argon2.argon2id }),
          student: { create: { studentCode: `${tag}-R${i}`, classId, batchId } },
        },
        include: { student: true },
      });
      studentIds.push(u.student!.id);
    }

    const staff = await prisma.staffProfile.findFirstOrThrow({
      where: { userId: live.creds.staff!.id },
    });
    await prisma.staffSubjectAssignment.create({ data: { staffId: staff.id, subjectId } });
    await prisma.staffBatchAssignment.create({ data: { staffId: staff.id, batchId } });
  }, 120_000);

  afterAll(async () => {
    const { prisma } = live;
    // Published exams keep their submission history for good, so their removal
    // is refused like other recorded evidence; drafts are cleaned up.
    for (const id of examIds) {
      await prisma.exam.delete({ where: { id: BigInt(id) } }).catch(() => undefined); // cascades papers
    }
    await prisma.question.deleteMany({ where: { id: { in: questionIds } } }).catch(() => undefined);
    await prisma.staffSubjectAssignment.deleteMany({
      where: { staff: { userId: live.creds.staff!.id } },
    });
    await prisma.staffBatchAssignment.deleteMany({
      where: { staff: { userId: live.creds.staff!.id } },
    });
    await prisma.user.updateMany({
      where: { username: { startsWith: `${tag}_s` } },
      data: { status: 'INACTIVE', deletedAt: new Date() },
    });
    // Recorded evidence pins a student (and so their batch and class) for good, so
    // these removals may legitimately be refused. The users are already retired.
    await prisma.student.deleteMany({ where: { id: { in: studentIds } } }).catch(() => undefined);
    await prisma.batch.deleteMany({ where: { id: batchId } }).catch(() => undefined);
    await prisma.class.deleteMany({ where: { id: classId } }).catch(() => undefined);
    await prisma.chapter
      .deleteMany({ where: { subjectId: { in: [subjectId, otherSubjectId] } } })
      .catch(() => undefined);
    await prisma.subject
      .deleteMany({ where: { id: { in: [subjectId, otherSubjectId] } } })
      .catch(() => undefined);
    await live.close();
  });

  describe('creating and checking a blueprint', () => {
    it('creates a draft and derives totals from the rules', async () => {
      const r = await createExam([
        rule({ questionCount: 6, difficulty: 'EASY' }),
        rule({ questionCount: 4, marksOverride: 2, negativeOverride: 0 }),
      ]);
      expect(r.status).toBe(201);
      expect(r.json.status).toBe('DRAFT');
      expect(r.json.totalQuestions).toBe(10);
      expect(Number(r.json.totalMarks)).toBe(6 * 4 + 4 * 2);
      expect(r.json.blueprintRules).toHaveLength(2);
    });

    it('rejects pass marks above the total, and a window that ends before it starts', async () => {
      expect((await createExam([rule({ questionCount: 1 })], { passMarks: 99 })).status).toBe(400);
      const w = window();
      expect(
        (await createExam([rule()], { windowStart: w.windowEnd, windowEnd: w.windowStart })).status,
      ).toBe(400);
    });

    it('rejects a chapter from another subject and an unknown subject', async () => {
      const foreign = await live.prisma.chapter.create({
        data: { subjectId: otherSubjectId, name: 'Foreign' },
      });
      expect((await createExam([rule({ chapterId: foreign.id })])).status).toBe(400);
      expect((await createExam([rule({ subjectId: 999999 })])).status).toBe(400);
    });

    it('live check reports per-rule shortfalls without saving anything', async () => {
      const r = await live.api('admin', 'POST', '/exams/blueprint/check', {
        rules: [rule({ questionCount: 8, difficulty: 'EASY' }), rule({ questionCount: 50 })],
      });
      expect(r.status).toBe(200);
      expect(r.json.feasible).toBe(false);
      expect(r.json.rules[0]).toMatchObject({ ok: true, requested: 8, available: 10 });
      expect(r.json.rules[1]).toMatchObject({ ok: false, requested: 50, available: 40 });
      expect(r.json.rules[1].message).toMatch(/only 40/);
    });

    it('detects two rules competing for the same questions', async () => {
      const r = await live.api('admin', 'POST', '/exams/blueprint/check', {
        rules: [
          rule({ questionCount: 15, difficulty: 'HARD' }),
          rule({ questionCount: 8, difficulty: 'HARD' }),
        ],
      });
      expect(r.json.feasible).toBe(false);
      expect(
        r.json.rules.some((x: any) => /also needed by other rules/.test(x.message ?? '')),
      ).toBe(true);
    });

    it('ignores draft and retired questions when counting the pool', async () => {
      const draft = await live.prisma.question.create({
        data: {
          subjectId,
          status: 'DRAFT',
          body: `draft ${Math.random()}`,
          createdById: live.creds.admin!.id,
          options: {
            create: [
              { body: 'a', isCorrect: true, sortOrder: 0 },
              { body: 'b', sortOrder: 1 },
            ],
          },
        },
      });
      questionIds.push(draft.id);
      const r = await live.api('admin', 'POST', '/exams/blueprint/check', {
        rules: [rule({ questionCount: 41 })],
      });
      expect(r.json.rules[0].available).toBe(40);
    });
  });

  describe('publishing', () => {
    it('fails an infeasible blueprint at publish with a per-rule shortfall (phase gate)', async () => {
      const created = await createExam([rule({ questionCount: 5 }), rule({ questionCount: 100 })]);
      await live.api('admin', 'PUT', `/exams/${created.json.id}/assignments`, {
        targets: [{ type: 'BATCH', id: String(batchId) }],
      });

      const r = await live.api('admin', 'POST', `/exams/${created.json.id}/publish`);
      expect(r.status).toBe(400);
      expect(r.json.error.code).toBe('EXAM_NOT_PUBLISHABLE');
      const shortfall = r.json.error.details.rules.find((x: any) => !x.ok);
      expect(shortfall).toMatchObject({ index: 1, requested: 100, available: 40 });
      expect(r.json.error.details.problems.join(' ')).toMatch(/Rule 2.*wants 100.*only 40/);

      const after = await live.api('admin', 'GET', `/exams/${created.json.id}`);
      expect(after.json.status).toBe('DRAFT');
    });

    it('refuses to publish with nobody assigned', async () => {
      const created = await createExam([rule()]);
      const r = await live.api('admin', 'POST', `/exams/${created.json.id}/publish`);
      expect(r.status).toBe(400);
      expect(r.json.error.details.problems.join(' ')).toMatch(/No eligible students/);
    });

    it('resolves the roster, freezes it, and locks the exam', async () => {
      const created = await createExam([rule({ questionCount: 10 })]);
      const id = created.json.id as string;

      const assigned = await live.api('admin', 'PUT', `/exams/${id}/assignments`, {
        targets: [{ type: 'BATCH', id: String(batchId) }],
      });
      expect(assigned.status).toBe(200);
      const draftRoster = await live.api('admin', 'GET', `/exams/${id}/eligible-students`);
      expect(draftRoster.json.meta.total).toBe(3);

      const published = await live.api('admin', 'POST', `/exams/${id}/publish`);
      expect(published.status).toBe(200);
      expect(published.json.status).toBe('PUBLISHED');
      expect(published.json._count.eligibleStudents).toBe(3);

      // Staff cannot edit a published exam; admin may change only the safe set.
      expect((await live.api('staff', 'PATCH', `/exams/${id}`, { name: 'Renamed' })).status).toBe(
        403,
      );
      const rename = await live.api('admin', 'PATCH', `/exams/${id}`, { name: 'Renamed by admin' });
      expect(rename.status).toBe(200);
      const duration = await live.api('admin', 'PATCH', `/exams/${id}`, { durationMinutes: 5 });
      expect(duration.status).toBe(409);
      expect(duration.json.error.code).toBe('EXAM_LOCKED');
      expect(
        (await live.api('admin', 'PUT', `/exams/${id}/blueprint`, { rules: [rule()] })).status,
      ).toBe(409);

      // Re-publishing and deleting a published exam are refused.
      expect((await live.api('admin', 'POST', `/exams/${id}/publish`)).status).toBe(409);
      expect((await live.api('admin', 'DELETE', `/exams/${id}`)).status).toBe(409);
    });

    it('ignores inactive students when resolving the roster', async () => {
      const victim = studentIds[2]!;
      const student = await live.prisma.student.findUniqueOrThrow({ where: { id: victim } });
      await live.prisma.user.update({
        where: { id: student.userId },
        data: { status: 'SUSPENDED' },
      });
      try {
        const created = await createExam([rule()]);
        await live.api('admin', 'PUT', `/exams/${created.json.id}/assignments`, {
          targets: [{ type: 'CLASS', id: String(classId) }],
        });
        const r = await live.api('admin', 'GET', `/exams/${created.json.id}/eligible-students`);
        expect(r.json.meta.total).toBe(2);
      } finally {
        await live.prisma.user.update({
          where: { id: student.userId },
          data: { status: 'ACTIVE' },
        });
      }
    });

    it('previews a throwaway paper without persisting anything', async () => {
      const created = await createExam([rule({ questionCount: 7 })]);
      const exam = BigInt(created.json.id);
      const before = await live.prisma.examPaper.count({ where: { examId: exam } });
      const r = await live.api('admin', 'POST', `/exams/${created.json.id}/preview`);
      expect(r.status).toBe(200);
      expect(r.json.questions).toHaveLength(7);
      expect(new Set(r.json.questions.map((q: any) => q.questionId)).size).toBe(7);
      expect(await live.prisma.examPaper.count({ where: { examId: exam } })).toBe(before);
    });
  });

  describe('papers are frozen at generation (phase gate)', () => {
    /**
     * Papers are immutable and referenced by append-only tables, so the app role
     * cannot delete one once written. These tests therefore run inside a
     * transaction that is always rolled back, leaving nothing behind.
     */
    class Rollback extends Error {}
    async function inRollback(fn: (tx: Prisma.TransactionClient) => Promise<void>): Promise<void> {
      try {
        await live.prisma.$transaction(
          async (tx) => {
            await fn(tx);
            throw new Rollback();
          },
          { timeout: 60_000, maxWait: 10_000 },
        );
      } catch (e) {
        if (!(e instanceof Rollback)) throw e;
      }
    }

    const examWithRules = async (id: string) =>
      live.prisma.exam.findUniqueOrThrow({
        where: { id: BigInt(id) },
        include: { blueprintRules: true },
      });
    const dump = (rows: unknown) =>
      JSON.stringify(rows, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));

    it('editing or retiring a question afterwards does not change an existing paper', async () => {
      const created = await createExam([rule({ questionCount: 10 })]);
      const exam = await examWithRules(created.json.id);
      const papers = live.app.get(PapersService);

      await inRollback(async (tx) => {
        const made = await papers.materialize(tx, exam, studentIds[0]!, 1, 12345n);
        expect(made.questionCount).toBe(10);

        const read = () =>
          tx.examPaperQuestion.findMany({
            where: { paperId: made.paperId },
            orderBy: { position: 'asc' },
          });
        const before = dump(await read());

        // Fix a typo, flip the answer key and retire another question: everything
        // a maintainer might do to the live bank.
        const rows = await read();
        const target = rows[0]!;
        const source = await tx.question.findUniqueOrThrow({
          where: { id: target.questionId },
          include: { options: { orderBy: { sortOrder: 'asc' } } },
        });
        await tx.question.update({
          where: { id: source.id },
          data: { body: 'EDITED AFTER GENERATION', version: { increment: 1 } },
        });
        await tx.questionOption.updateMany({
          where: { questionId: source.id },
          data: { isCorrect: false },
        });
        await tx.questionOption.update({
          where: { id: source.options[3]!.id },
          data: { isCorrect: true },
        });
        await tx.question.update({
          where: { id: rows[1]!.questionId },
          data: { status: 'RETIRED' },
        });

        expect(dump(await read())).toBe(before);

        const snap = target.snapshot as unknown as QuestionSnapshot;
        expect(snap.body).not.toBe('EDITED AFTER GENERATION');
        expect(snap.correctOptionIds).toEqual([source.options[1]!.id.toString()]);

        // Scoring reads the frozen key, so the original answer still scores as it did.
        expect(
          scoreQuestion({
            type: 'SINGLE_CORRECT',
            correctOptionIds: snap.correctOptionIds,
            selectedOptionIds: [source.options[1]!.id.toString()],
            marks: Number(target.marks),
            negativeMarks: Number(target.negativeMarks),
            policy: 'ALL_OR_NOTHING',
          }),
        ).toEqual({ outcome: 'CORRECT', score: 4 });
      });
    });

    it('stores the seed so a draw can be reproduced, and no question repeats within a paper', async () => {
      const created = await createExam([rule({ questionCount: 12 })]);
      const exam = await examWithRules(created.json.id);
      const papers = live.app.get(PapersService);
      const seed = 0xfedcba9876543210n; // above 2^63, to exercise the signed-storage path

      await inRollback(async (tx) => {
        const a = await papers.materialize(tx, exam, studentIds[0]!, 1, seed);
        const b = await papers.materialize(tx, exam, studentIds[1]!, 1, seed);

        const paper = await tx.examPaper.findUniqueOrThrow({ where: { id: a.paperId } });
        expect(BigInt.asUintN(64, paper.seed)).toBe(seed);

        const ids = (paperId: bigint) =>
          tx.examPaperQuestion
            .findMany({
              where: { paperId },
              orderBy: { position: 'asc' },
              select: { questionId: true, optionOrder: true },
            })
            .then((r) => r.map((x) => `${x.questionId}:${x.optionOrder.join(',')}`));
        const first = await ids(a.paperId);
        expect(await ids(b.paperId)).toEqual(first);
        expect(new Set(first.map((x) => x.split(':')[0])).size).toBe(12);
      });
    });

    it('refuses a second paper for the same student and attempt', async () => {
      const created = await createExam([rule({ questionCount: 3 })]);
      const exam = await examWithRules(created.json.id);
      const papers = live.app.get(PapersService);

      await inRollback(async (tx) => {
        await papers.materialize(tx, exam, studentIds[0]!, 1);
        // Last statement: a failed insert poisons the transaction.
        await expect(papers.materialize(tx, exam, studentIds[0]!, 1)).rejects.toThrow();
      });
    });

    it('aborts with a conflict when the bank can no longer satisfy the blueprint', async () => {
      const created = await createExam([rule({ questionCount: 40 })]);
      const exam = await examWithRules(created.json.id);
      const papers = live.app.get(PapersService);

      await inRollback(async (tx) => {
        await tx.question.update({ where: { id: questionIds[0]! }, data: { status: 'RETIRED' } });
        await expect(papers.materialize(tx, exam, studentIds[0]!, 1)).rejects.toMatchObject({
          code: 'BLUEPRINT_INFEASIBLE',
        });
        expect(await tx.examPaper.count({ where: { examId: exam.id } })).toBe(0); // nothing half-written
      });
    });
  });

  describe('cancel and delete', () => {
    it('cancels with a reason, admin only, once', async () => {
      const created = await createExam([rule()]);
      const id = created.json.id as string;
      expect(
        (await live.api('staff', 'POST', `/exams/${id}/cancel`, { reason: 'Because reasons' }))
          .status,
      ).toBe(403);
      expect((await live.api('admin', 'POST', `/exams/${id}/cancel`, {})).status).toBe(400);
      expect(
        (await live.api('admin', 'POST', `/exams/${id}/cancel`, { reason: 'hi' })).status,
      ).toBe(400);

      const ok = await live.api('admin', 'POST', `/exams/${id}/cancel`, {
        reason: 'Venue unavailable',
      });
      expect(ok.status).toBe(200);
      expect(ok.json).toMatchObject({ status: 'CANCELLED', cancelReason: 'Venue unavailable' });
      expect(
        (await live.api('admin', 'POST', `/exams/${id}/cancel`, { reason: 'Again please' })).status,
      ).toBe(409);
      expect(
        (await live.api('admin', 'PATCH', `/exams/${id}`, { name: 'Zombie exam' })).status,
      ).toBe(409);
    });

    it('deletes a draft but nothing else', async () => {
      const created = await createExam([rule()]);
      expect((await live.api('admin', 'DELETE', `/exams/${created.json.id}`)).status).toBe(204);
      expect((await live.api('admin', 'GET', `/exams/${created.json.id}`)).status).toBe(404);
    });
  });

  describe('staff scoping', () => {
    it('staff need the grant, and may only use their own subjects', async () => {
      expect((await createExam([rule()], {}, 'staff')).status).toBe(403);

      await grant('exam.create');
      await grant('exam.edit');
      await grant('exam.assign');

      expect((await createExam([rule({ subjectId: otherSubjectId })], {}, 'staff')).status).toBe(
        403,
      );
      const own = await createExam([rule({ questionCount: 4 })], {}, 'staff');
      expect(own.status).toBe(201);
    });

    it('staff cannot touch Safe Exam Browser settings', async () => {
      expect((await createExam([rule()], { requireSeb: false }, 'staff')).status).toBe(403);
      const own = await createExam([rule()], {}, 'staff');
      const r = await live.api('staff', 'PATCH', `/exams/${own.json.id}`, { requireSeb: false });
      expect(r.status).toBe(403);
      const admin = await live.api('admin', 'PATCH', `/exams/${own.json.id}`, {
        requireSeb: false,
      });
      expect(admin.status).toBe(200);
    });

    it('staff assign only to their own batches, never to whole classes', async () => {
      const own = await createExam([rule()], {}, 'staff');
      const id = own.json.id as string;
      expect(
        (
          await live.api('staff', 'PUT', `/exams/${id}/assignments`, {
            targets: [{ type: 'CLASS', id: String(classId) }],
          })
        ).status,
      ).toBe(403);

      const stranger = await live.prisma.batch.create({ data: { classId, name: `${tag}-X` } });
      try {
        expect(
          (
            await live.api('staff', 'PUT', `/exams/${id}/assignments`, {
              targets: [{ type: 'BATCH', id: String(stranger.id) }],
            })
          ).status,
        ).toBe(403);
      } finally {
        await live.prisma.batch.delete({ where: { id: stranger.id } });
      }
      expect(
        (
          await live.api('staff', 'PUT', `/exams/${id}/assignments`, {
            targets: [{ type: 'BATCH', id: String(batchId) }],
          })
        ).status,
      ).toBe(200);
    });

    it('staff see exams they created or that target their batches, not others', async () => {
      const adminsExam = await createExam([rule()]); // created by admin, never assigned
      const list = await live.api('staff', 'GET', '/exams?limit=200');
      const ids = new Set(list.json.data.map((e: any) => e.id));
      expect(ids.has(adminsExam.json.id)).toBe(false);
      expect((await live.api('staff', 'GET', `/exams/${adminsExam.json.id}`)).status).toBe(403);

      const ownList = list.json.data.filter(
        (e: any) => e.createdBy.id === String(live.creds.staff!.id),
      );
      expect(ownList.length).toBeGreaterThan(0);
    });

    it('a student can reach none of it', async () => {
      expect((await live.api('student', 'GET', '/exams')).status).toBe(403);
      expect(
        (await live.api('student', 'POST', '/exams/blueprint/check', { rules: [rule()] })).status,
      ).toBe(403);
    });
  });
});

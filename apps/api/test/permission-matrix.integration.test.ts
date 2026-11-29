/* eslint-disable @typescript-eslint/no-explicit-any, no-restricted-syntax --
 * Fixtures here write answer keys (`isCorrect: true`) as admin/staff test data;
 * the restricted-syntax rule guards student-facing reads, which this is not.
 * Response bodies are untyped JSON, so `any` is the honest type for them. */
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import argon2 from 'argon2';
import { createHmac } from 'node:crypto';
import { basePermissionsForRole } from '@exam/shared';

import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { SessionService, CSRF_HEADER, SESSION_COOKIE } from '../src/modules/auth/session.service';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';

/**
 * Phase 1 gate (docs/05): every ✘ cell of the permission matrix is a request
 * against the live API that must come back 403 — not a hidden menu item.
 *
 * Runs only when RUN_DB_TESTS=1 (needs the migrated, seeded Postgres from .env).
 * Guards run before body validation, so empty bodies are enough to prove a 403,
 * and the admin control requests use ids that cannot exist so nothing is written.
 */
const enabled = process.env.RUN_DB_TESTS === '1' && !!process.env.DATABASE_URL;

(BigInt.prototype as unknown as { toJSON(): string }).toJSON = function (this: bigint) {
  return this.toString();
};

interface Route {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string;
  /** Needs the ADMIN role regardless of permissions. */
  adminOnly: boolean;
  /** Permission the route requires, when not admin-only. */
  perm?: string;
}

const NOPE = '999999999';

const ROUTES: Route[] = [
  // academics
  { method: 'GET', path: '/classes', adminOnly: false, perm: 'academics.view' },
  { method: 'POST', path: '/classes', adminOnly: true },
  { method: 'PATCH', path: `/classes/${NOPE}`, adminOnly: true },
  { method: 'DELETE', path: `/classes/${NOPE}`, adminOnly: true },
  { method: 'GET', path: '/batches', adminOnly: false, perm: 'academics.view' },
  { method: 'POST', path: '/batches', adminOnly: true },
  { method: 'PATCH', path: `/batches/${NOPE}`, adminOnly: true },
  { method: 'DELETE', path: `/batches/${NOPE}`, adminOnly: true },
  { method: 'GET', path: '/subjects', adminOnly: false, perm: 'academics.view' },
  { method: 'POST', path: '/subjects', adminOnly: false, perm: 'academics.manage' },
  { method: 'PATCH', path: `/subjects/${NOPE}`, adminOnly: false, perm: 'academics.manage' },
  { method: 'DELETE', path: `/subjects/${NOPE}`, adminOnly: false, perm: 'academics.manage' },
  { method: 'GET', path: '/chapters', adminOnly: false, perm: 'academics.view' },
  { method: 'POST', path: '/chapters', adminOnly: false, perm: 'academics.manage' },
  { method: 'PATCH', path: `/chapters/${NOPE}`, adminOnly: false, perm: 'academics.manage' },
  { method: 'DELETE', path: `/chapters/${NOPE}`, adminOnly: false, perm: 'academics.manage' },
  { method: 'GET', path: '/topics', adminOnly: false, perm: 'academics.view' },
  { method: 'POST', path: '/topics', adminOnly: false, perm: 'academics.manage' },
  { method: 'PATCH', path: `/topics/${NOPE}`, adminOnly: false, perm: 'academics.manage' },
  { method: 'DELETE', path: `/topics/${NOPE}`, adminOnly: false, perm: 'academics.manage' },
  // rbac
  { method: 'GET', path: '/rbac/permissions', adminOnly: true },
  // staff
  { method: 'GET', path: '/staff', adminOnly: true },
  { method: 'GET', path: `/staff/${NOPE}`, adminOnly: true },
  { method: 'POST', path: '/staff', adminOnly: true },
  { method: 'PATCH', path: `/staff/${NOPE}`, adminOnly: true },
  { method: 'DELETE', path: `/staff/${NOPE}`, adminOnly: true },
  { method: 'POST', path: `/staff/${NOPE}/reset-password`, adminOnly: true },
  { method: 'PUT', path: `/staff/${NOPE}/assignments`, adminOnly: true },
  { method: 'GET', path: `/staff/${NOPE}/permissions`, adminOnly: true },
  { method: 'PUT', path: `/staff/${NOPE}/permissions`, adminOnly: true },
  // students
  { method: 'GET', path: '/students', adminOnly: false, perm: 'student.view' },
  { method: 'GET', path: '/students/import/template', adminOnly: false, perm: 'student.import' },
  { method: 'GET', path: `/students/${NOPE}`, adminOnly: false, perm: 'student.view' },
  { method: 'POST', path: '/students', adminOnly: false, perm: 'student.manage' },
  { method: 'PATCH', path: `/students/${NOPE}`, adminOnly: false, perm: 'student.manage' },
  { method: 'DELETE', path: `/students/${NOPE}`, adminOnly: false, perm: 'student.manage' },
  {
    method: 'POST',
    path: `/students/${NOPE}/reset-password`,
    adminOnly: false,
    perm: 'student.reset_password',
  },
  { method: 'POST', path: '/students/import', adminOnly: false, perm: 'student.import' },
  // question bank
  { method: 'GET', path: '/questions', adminOnly: false, perm: 'question.view' },
  { method: 'GET', path: '/questions/stats', adminOnly: false, perm: 'question.view' },
  { method: 'GET', path: `/questions/${NOPE}`, adminOnly: false, perm: 'question.view' },
  { method: 'POST', path: '/questions', adminOnly: false, perm: 'question.create' },
  {
    method: 'GET',
    path: '/questions/import/template',
    adminOnly: false,
    perm: 'question.import',
  },
  { method: 'POST', path: '/questions/import', adminOnly: false, perm: 'question.import' },
  { method: 'POST', path: '/questions/images', adminOnly: false, perm: 'question.create' },
  { method: 'PUT', path: `/questions/${NOPE}`, adminOnly: false, perm: 'question.edit' },
  { method: 'DELETE', path: `/questions/${NOPE}`, adminOnly: false, perm: 'question.delete' },
  {
    method: 'POST',
    path: `/questions/${NOPE}/duplicate`,
    adminOnly: false,
    perm: 'question.create',
  },
  {
    method: 'POST',
    path: `/questions/${NOPE}/approve`,
    adminOnly: false,
    perm: 'question.approve',
  },
  {
    method: 'POST',
    path: `/questions/${NOPE}/retire`,
    adminOnly: false,
    perm: 'question.approve',
  },
  // examinations
  { method: 'GET', path: '/exams', adminOnly: false, perm: 'exam.view' },
  { method: 'POST', path: '/exams', adminOnly: false, perm: 'exam.create' },
  { method: 'POST', path: '/exams/blueprint/check', adminOnly: false, perm: 'exam.create' },
  { method: 'GET', path: `/exams/${NOPE}`, adminOnly: false, perm: 'exam.view' },
  { method: 'PATCH', path: `/exams/${NOPE}`, adminOnly: false, perm: 'exam.edit' },
  { method: 'DELETE', path: `/exams/${NOPE}`, adminOnly: true },
  { method: 'PUT', path: `/exams/${NOPE}/blueprint`, adminOnly: false, perm: 'exam.create' },
  {
    method: 'POST',
    path: `/exams/${NOPE}/blueprint/validate`,
    adminOnly: false,
    perm: 'exam.view',
  },
  { method: 'PUT', path: `/exams/${NOPE}/assignments`, adminOnly: false, perm: 'exam.assign' },
  { method: 'GET', path: `/exams/${NOPE}/eligible-students`, adminOnly: false, perm: 'exam.view' },
  { method: 'POST', path: `/exams/${NOPE}/preview`, adminOnly: false, perm: 'exam.view' },
  { method: 'POST', path: `/exams/${NOPE}/submit`, adminOnly: false, perm: 'exam.edit' },
  { method: 'GET', path: `/exams/${NOPE}/submissions`, adminOnly: false, perm: 'exam.view' },
  // Publication authority is admin-only (exam publication handoff).
  { method: 'POST', path: `/exams/${NOPE}/publish`, adminOnly: true },
  { method: 'POST', path: `/exams/${NOPE}/return`, adminOnly: true },
  { method: 'POST', path: `/exams/${NOPE}/reject`, adminOnly: true },
  { method: 'POST', path: `/exams/${NOPE}/cancel`, adminOnly: true },
  // results
  { method: 'GET', path: `/results/exams/${NOPE}`, adminOnly: false, perm: 'result.view' },
  { method: 'GET', path: `/results/exams/${NOPE}/export`, adminOnly: false, perm: 'report.export' },
  { method: 'GET', path: `/results/sessions/${NOPE}`, adminOnly: false, perm: 'result.view' },
  {
    method: 'GET',
    path: `/results/sessions/${NOPE}/review`,
    adminOnly: false,
    perm: 'result.view',
  },
  { method: 'POST', path: `/results/sessions/${NOPE}/adjust`, adminOnly: true },
  {
    method: 'POST',
    path: `/exams/${NOPE}/results/release`,
    adminOnly: false,
    perm: 'result.release',
  },
  {
    method: 'POST',
    path: `/exams/${NOPE}/results/unrelease`,
    adminOnly: false,
    perm: 'result.release',
  },
  { method: 'POST', path: `/exams/${NOPE}/results/reevaluate`, adminOnly: true },
  { method: 'GET', path: `/exams/${NOPE}/key-overrides`, adminOnly: false, perm: 'result.view' },
  { method: 'PUT', path: `/exams/${NOPE}/key-overrides`, adminOnly: true },
  { method: 'DELETE', path: `/exams/${NOPE}/key-overrides/${NOPE}`, adminOnly: true },
  // safe exam browser
  { method: 'GET', path: `/exams/${NOPE}/seb`, adminOnly: true },
  { method: 'PUT', path: `/exams/${NOPE}/seb`, adminOnly: true },
  { method: 'POST', path: `/exams/${NOPE}/seb/config`, adminOnly: true },
  // system
  { method: 'GET', path: '/system/health', adminOnly: false, perm: 'system.health' },
  { method: 'GET', path: '/system/network', adminOnly: true },
  { method: 'GET', path: '/system/settings/publication', adminOnly: true },
  { method: 'PUT', path: '/system/settings/publication', adminOnly: true },
  { method: 'GET', path: '/system/backups', adminOnly: true },
  { method: 'GET', path: `/system/backups/${NOPE}/download`, adminOnly: true },
  { method: 'POST', path: `/system/backups/${NOPE}/restore`, adminOnly: true },
  // monitoring
  { method: 'GET', path: '/monitoring/live', adminOnly: false, perm: 'exam.monitor' },
  {
    method: 'GET',
    path: `/monitoring/exams/${NOPE}/sessions`,
    adminOnly: false,
    perm: 'exam.monitor',
  },
  { method: 'GET', path: `/monitoring/sessions/${NOPE}`, adminOnly: false, perm: 'exam.monitor' },
  {
    method: 'POST',
    path: `/monitoring/sessions/${NOPE}/force-submit`,
    adminOnly: false,
    perm: 'exam.force_submit',
  },
  {
    method: 'POST',
    path: `/monitoring/sessions/${NOPE}/terminate`,
    adminOnly: false,
    perm: 'exam.terminate',
  },
  {
    method: 'POST',
    path: `/monitoring/sessions/${NOPE}/extra-time`,
    adminOnly: false,
    perm: 'exam.extra_time',
  },
  {
    method: 'POST',
    path: `/monitoring/exams/${NOPE}/message`,
    adminOnly: false,
    perm: 'exam.monitor',
  },
  { method: 'GET', path: '/security-events', adminOnly: false, perm: 'security.view' },
  {
    method: 'POST',
    path: `/security-events/${NOPE}/review`,
    adminOnly: false,
    perm: 'security.review',
  },
  // exports
  { method: 'POST', path: '/exports', adminOnly: false, perm: 'report.export' },
  { method: 'GET', path: '/exports', adminOnly: false, perm: 'report.export' },
  { method: 'GET', path: `/exports/${NOPE}`, adminOnly: false, perm: 'report.export' },
  { method: 'GET', path: `/exports/${NOPE}/download`, adminOnly: false, perm: 'report.export' },
  // analytics (staff-facing)
  { method: 'GET', path: '/analytics/overview', adminOnly: false, perm: 'result.view' },
  { method: 'GET', path: `/analytics/exams/${NOPE}`, adminOnly: false, perm: 'result.view' },
  {
    method: 'GET',
    path: `/analytics/exams/${NOPE}/questions`,
    adminOnly: false,
    perm: 'result.view',
  },
  {
    method: 'GET',
    path: `/analytics/exams/${NOPE}/leaderboard`,
    adminOnly: false,
    perm: 'result.view',
  },
];

describe.skipIf(!enabled)('permission matrix against the live API', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let base = '';
  const tag = `pm${Date.now()}`;
  const creds: Record<string, { cookie: string; csrf: string; id: bigint }> = {};
  const userIds: bigint[] = [];

  /** Reproduces cookie-parser's signed-cookie format ("s:" + value + "." + HMAC). */
  function signedCookie(raw: string): string {
    const mac = createHmac('sha256', process.env.SESSION_SECRET!)
      .update(raw)
      .digest('base64')
      .replace(/=+$/, '');
    return `${SESSION_COOKIE}=${encodeURIComponent(`s:${raw}.${mac}`)}`;
  }

  async function makeUser(
    key: 'admin' | 'staff' | 'student',
    role: 'ADMIN' | 'STAFF' | 'STUDENT',
  ): Promise<void> {
    const user = await prisma.user.create({
      data: {
        username: `${tag}_${key}`,
        fullName: `Matrix ${key}`,
        role,
        passwordHash: await argon2.hash('Matrix!Pass2026', { type: argon2.argon2id }),
        mustChangePassword: false,
        ...(role === 'STAFF'
          ? { staffProfile: { create: { employeeCode: `${tag}-E` } } }
          : role === 'STUDENT'
            ? { student: { create: { studentCode: `${tag}-S` } } }
            : {}),
      },
    });
    userIds.push(user.id);
    const sessions = app.get(SessionService);
    const s = await sessions.create(user.id, { ip: '127.0.0.1', userAgent: 'matrix-test' });
    creds[key] = {
      cookie: signedCookie(s.rawToken),
      csrf: s.csrfToken,
      id: user.id,
    };
  }

  async function call(
    who: 'admin' | 'staff' | 'student' | 'anon',
    r: Pick<Route, 'method' | 'path'>,
    opts: { csrf?: boolean } = {},
  ): Promise<number> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (who !== 'anon') {
      headers.cookie = creds[who]!.cookie;
      if (opts.csrf !== false) headers[CSRF_HEADER] = creds[who]!.csrf;
    }
    const res = await fetch(`${base}/api/v1${r.path}`, {
      method: r.method,
      headers,
      body: r.method === 'GET' || r.method === 'DELETE' ? undefined : '{}',
    });
    await res.arrayBuffer();
    return res.status;
  }

  async function api(
    who: 'admin' | 'staff' | 'student',
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; json: any }> {
    const res = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        cookie: creds[who]!.cookie,
        [CSRF_HEADER]: creds[who]!.csrf,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.use(cookieParser(process.env.SESSION_SECRET));
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.listen(0, '127.0.0.1');
    base = (await app.getUrl()).replace('[::1]', 'localhost');
    prisma = app.get(PrismaService);

    await makeUser('admin', 'ADMIN');
    await makeUser('staff', 'STAFF');
    await makeUser('student', 'STUDENT');
  }, 60_000);

  afterAll(async () => {
    if (prisma && userIds.length) {
      await prisma.authSession.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.userPermission.deleteMany({ where: { userId: { in: userIds } } });
      // audit_logs is append-only by design, so its rows cannot be removed and the
      // users they reference are retired rather than deleted.
      await prisma.user.updateMany({
        where: { id: { in: userIds } },
        data: { status: 'INACTIVE', deletedAt: new Date() },
      });
    }
    await app?.close();
  });

  const staffBaseline = new Set(basePermissionsForRole('STAFF'));

  describe('unauthenticated', () => {
    it.each(ROUTES.map((r) => [r.method, r.path] as const))('%s %s → 401', async (method, path) => {
      expect(await call('anon', { method, path })).toBe(401);
    });
  });

  describe('student: every ✘ is a 403', () => {
    it.each(ROUTES.map((r) => [r.method, r.path] as const))('%s %s → 403', async (method, path) => {
      expect(await call('student', { method, path })).toBe(403);
    });
  });

  describe('staff with baseline permissions only', () => {
    it.each(ROUTES.map((r) => [r.method, r.path, r] as const))('%s %s', async (_m, _p, r) => {
      // Routes addressing one student are scoped (◐): with the permission but no
      // batch assignment, ScopeGuard still refuses them (hard invariant 4).
      const scoped =
        (/^\/(students|questions)\/\d+$/.test(r.path) && r.method === 'GET') ||
        /^\/exams\/\d+/.test(r.path) || // every exam sub-route is scoped to the exam
        /^\/results\/(exams|sessions)\/\d+/.test(r.path) ||
        /^\/monitoring\/(exams|sessions)\/\d+/.test(r.path) ||
        /^\/analytics\/exams\/\d+/.test(r.path);
      const allowed = !scoped && !r.adminOnly && r.perm !== undefined && staffBaseline.has(r.perm);
      const status = await call('staff', r);
      if (allowed) expect([401, 403]).not.toContain(status);
      else expect(status).toBe(403);
    });
  });

  describe('admin: no route is blocked by authorization', () => {
    it.each(ROUTES.map((r) => [r.method, r.path] as const))('%s %s', async (method, path) => {
      const status = await call('admin', { method, path });
      expect([401, 403]).not.toContain(status);
    });
  });

  describe('grants', () => {
    it('a granted permission opens exactly that route; revoking closes it again', async () => {
      const route = { method: 'POST', path: '/subjects' } as const;
      expect(await call('staff', route)).toBe(403);

      await prisma.userPermission.create({
        data: {
          userId: creds.staff!.id,
          permissionId: (
            await prisma.permission.findUniqueOrThrow({
              where: { code: 'academics.manage' },
            })
          ).id,
          granted: true,
        },
      });
      expect([401, 403]).not.toContain(await call('staff', route));
      // A different, ungranted permission stays closed.
      expect(await call('staff', { method: 'POST', path: '/students' })).toBe(403);

      await prisma.userPermission.deleteMany({ where: { userId: creds.staff!.id } });
      expect(await call('staff', route)).toBe(403);
    });

    it('an explicit denial removes a baseline permission', async () => {
      const route = { method: 'GET', path: '/classes' } as const;
      expect([401, 403]).not.toContain(await call('staff', route));

      await prisma.userPermission.create({
        data: {
          userId: creds.staff!.id,
          permissionId: (
            await prisma.permission.findUniqueOrThrow({
              where: { code: 'academics.view' },
            })
          ).id,
          granted: false,
        },
      });
      expect(await call('staff', route)).toBe(403);
      await prisma.userPermission.deleteMany({ where: { userId: creds.staff!.id } });
    });

    it('a staff grant of an admin-only permission never opens an admin-only route', async () => {
      await prisma.userPermission.create({
        data: {
          userId: creds.staff!.id,
          permissionId: (
            await prisma.permission.findUniqueOrThrow({
              where: { code: 'staff.manage' },
            })
          ).id,
          granted: true,
        },
      });
      expect(await call('staff', { method: 'GET', path: '/staff' })).toBe(403);
      await prisma.userPermission.deleteMany({ where: { userId: creds.staff!.id } });
    });
  });

  describe('scope', () => {
    it('staff reach a student only through an assigned batch', async () => {
      const cls = await prisma.class.create({ data: { name: `${tag}-C`, academicYear: '2026' } });
      const batch = await prisma.batch.create({ data: { classId: cls.id, name: `${tag}-B` } });
      const student = await prisma.student.findFirstOrThrow({
        where: { userId: creds.student!.id },
      });
      const staff = await prisma.staffProfile.findFirstOrThrow({
        where: { userId: creds.staff!.id },
      });
      await prisma.student.update({ where: { id: student.id }, data: { batchId: batch.id } });
      const route = { method: 'GET', path: `/students/${student.id}` } as const;

      try {
        expect(await call('staff', route)).toBe(403);
        await prisma.staffBatchAssignment.create({
          data: { staffId: staff.id, batchId: batch.id },
        });
        expect(await call('staff', route)).toBe(200);
      } finally {
        await prisma.staffBatchAssignment.deleteMany({ where: { staffId: staff.id } });
        await prisma.student.update({ where: { id: student.id }, data: { batchId: null } });
        await prisma.batch.delete({ where: { id: batch.id } });
        await prisma.class.delete({ where: { id: cls.id } });
      }
    });
  });

  describe('question bank workflow', () => {
    const goodOptions = [
      { body: 'Three', isCorrect: false },
      { body: 'Four', isCorrect: true },
    ];
    let mine = 0; // subject the staff member teaches
    let other = 0; // subject they do not
    let staffProfileId = 0n;
    const createdQuestionIds: bigint[] = [];

    async function grant(code: string): Promise<void> {
      const permission = await prisma.permission.findUniqueOrThrow({ where: { code } });
      await prisma.userPermission.create({
        data: { userId: creds.staff!.id, permissionId: permission.id, granted: true },
      });
    }

    beforeAll(async () => {
      mine = (await prisma.subject.create({ data: { code: `${tag}A`.slice(0, 16), name: 'Mine' } }))
        .id;
      other = (
        await prisma.subject.create({ data: { code: `${tag}B`.slice(0, 16), name: 'Other' } })
      ).id;
      staffProfileId = (
        await prisma.staffProfile.findFirstOrThrow({ where: { userId: creds.staff!.id } })
      ).id;
      await prisma.staffSubjectAssignment.create({
        data: { staffId: staffProfileId, subjectId: mine },
      });
      await grant('question.create');
      await grant('question.edit');
      await grant('question.delete');
    });

    afterAll(async () => {
      await prisma.question.deleteMany({ where: { id: { in: createdQuestionIds } } });
      await prisma.staffSubjectAssignment.deleteMany({ where: { staffId: staffProfileId } });
      await prisma.userPermission.deleteMany({ where: { userId: creds.staff!.id } });
      await prisma.subject.deleteMany({ where: { id: { in: [mine, other] } } });
    });

    const payload = (subjectId: number, extra: object = {}) => ({
      subjectId,
      body: 'What is 2 + 2?',
      difficulty: 'EASY',
      options: goodOptions,
      ...extra,
    });

    it('staff create a draft in an assigned subject', async () => {
      const r = await api('staff', 'POST', '/questions', payload(mine));
      expect(r.status).toBe(201);
      expect(r.json.status).toBe('DRAFT');
      expect(r.json.options).toHaveLength(2);
      createdQuestionIds.push(BigInt(r.json.id));
    });

    it('staff cannot create in a subject they are not assigned to', async () => {
      expect((await api('staff', 'POST', '/questions', payload(other))).status).toBe(403);
    });

    it('rejects options that break the integrity rule with a 400', async () => {
      const none = payload(mine, { options: goodOptions.map((o) => ({ ...o, isCorrect: false })) });
      expect((await api('admin', 'POST', '/questions', none)).status).toBe(400);
      const one = payload(mine, { options: [goodOptions[1]] });
      expect((await api('admin', 'POST', '/questions', one)).status).toBe(400);
    });

    it('rejects a chapter that belongs to another subject', async () => {
      const chapter = await prisma.chapter.create({
        data: { subjectId: other, name: `${tag}-ch` },
      });
      const r = await api('admin', 'POST', '/questions', payload(mine, { chapterId: chapter.id }));
      expect(r.status).toBe(400);
      await prisma.chapter.delete({ where: { id: chapter.id } });
    });

    it('only an approver can activate, and editing a live question needs re-approval', async () => {
      const created = await api('admin', 'POST', '/questions', payload(mine));
      const id = created.json.id as string;
      createdQuestionIds.push(BigInt(id));

      expect((await api('staff', 'POST', `/questions/${id}/approve`)).status).toBe(403);

      const approved = await api('admin', 'POST', `/questions/${id}/approve`);
      expect(approved.status).toBe(200);
      expect(approved.json.status).toBe('ACTIVE');

      // Staff hold question.edit but not question.approve.
      const edited = await api(
        'staff',
        'PUT',
        `/questions/${id}`,
        payload(mine, { body: 'Edited' }),
      );
      expect(edited.status).toBe(200);
      expect(edited.json.status).toBe('DRAFT');
      expect(edited.json.version).toBe(2);
    });

    it('lists only the subjects assigned to the staff member; admin sees both', async () => {
      const foreign = await prisma.question.create({
        data: {
          subjectId: other,
          body: 'Foreign question',
          createdById: creds.admin!.id,
          options: {
            create: [
              { body: 'a', isCorrect: true, sortOrder: 0 },
              { body: 'b', sortOrder: 1 },
            ],
          },
        },
      });
      createdQuestionIds.push(foreign.id);

      const staffList = await api('staff', 'GET', '/questions?limit=200');
      const staffSubjects = new Set(staffList.json.data.map((q: any) => q.subjectId));
      expect(staffSubjects.has(other)).toBe(false);
      expect(staffSubjects.has(mine)).toBe(true);

      const adminList = await api('admin', 'GET', '/questions?limit=200');
      expect(adminList.json.data.some((q: any) => q.subjectId === other)).toBe(true);

      // By id: invisible to staff even though they hold question.view.
      expect((await api('staff', 'GET', `/questions/${foreign.id}`)).status).toBe(403);
      // Filtering explicitly on the other subject returns nothing, not an error.
      const filtered = await api('staff', 'GET', `/questions?subjectId=${other}`);
      expect(filtered.json.data).toHaveLength(0);
    });

    it('searches question and option text', async () => {
      const r = await api('admin', 'GET', `/questions?subjectId=${mine}&q=Three`);
      expect(r.json.meta.total).toBeGreaterThan(0);
    });

    it('duplicates as a draft, soft-deletes, and hides the deleted question', async () => {
      const created = await api('admin', 'POST', '/questions', payload(mine));
      const id = created.json.id as string;
      createdQuestionIds.push(BigInt(id));
      await api('admin', 'POST', `/questions/${id}/approve`);

      const copy = await api('admin', 'POST', `/questions/${id}/duplicate`);
      expect(copy.status).toBe(201);
      expect(copy.json.status).toBe('DRAFT');
      createdQuestionIds.push(BigInt(copy.json.id));

      expect((await api('admin', 'DELETE', `/questions/${id}`)).status).toBe(204);
      expect((await api('admin', 'GET', `/questions/${id}`)).status).toBe(404);
      const row = await prisma.question.findUnique({ where: { id: BigInt(id) } });
      expect(row?.deletedAt).not.toBeNull();
    });

    it('reports statistics limited to what the caller may see', async () => {
      const staffStats = await api('staff', 'GET', '/questions/stats');
      expect(staffStats.status).toBe(200);
      expect(staffStats.json.bySubject.every((r: any) => r.subjectId === mine)).toBe(true);
      const adminStats = await api('admin', 'GET', '/questions/stats');
      expect(adminStats.json.total).toBeGreaterThanOrEqual(staffStats.json.total);
    });

    it('answers a malformed id with 404, not 500', async () => {
      expect((await api('admin', 'GET', '/questions/abc')).status).toBe(404);
    });
  });

  describe('CSRF and session', () => {
    it('rejects a state-changing request with no CSRF token (403)', async () => {
      expect(await call('admin', { method: 'POST', path: '/classes' }, { csrf: false })).toBe(403);
    });

    it('rejects a revoked session (401)', async () => {
      const sessions = app.get(SessionService);
      const user = await prisma.user.create({
        data: {
          username: `${tag}_gone`,
          fullName: 'Revoked',
          role: 'ADMIN',
          passwordHash: 'x',
        },
      });
      userIds.push(user.id);
      const s = await sessions.create(user.id, {});
      await prisma.authSession.deleteMany({ where: { userId: user.id } });
      const res = await fetch(`${base}/api/v1/classes`, {
        headers: { cookie: signedCookie(s.rawToken) },
      });
      expect(res.status).toBe(401);
    });
  });
});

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
      const scoped = /^\/students\/\d+$/.test(r.path) && r.method === 'GET';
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

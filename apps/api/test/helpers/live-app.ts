/* eslint-disable @typescript-eslint/no-explicit-any --
 * Response bodies are untyped JSON in these tests. */
import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import argon2 from 'argon2';
import { createHmac } from 'node:crypto';

import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/database/prisma.service';
import {
  CSRF_HEADER,
  SESSION_COOKIE,
  SessionService,
} from '../../src/modules/auth/session.service';
import { AllExceptionsFilter } from '../../src/common/filters/all-exceptions.filter';

(BigInt.prototype as unknown as { toJSON(): string }).toJSON = function (this: bigint) {
  return this.toString();
};

export type Who = 'admin' | 'staff' | 'student' | (string & {});

export interface LiveApp {
  app: INestApplication;
  prisma: PrismaService;
  base: string;
  tag: string;
  creds: Record<string, { cookie: string; csrf: string; id: bigint }>;
  makeUser(key: 'admin' | 'staff' | 'student'): Promise<bigint>;
  /** Mints a session for an existing user and registers it under `key`. */
  sessionFor(userId: bigint, key: string): Promise<void>;
  api(
    who: Who | 'anon',
    method: string,
    path: string,
    body?: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<{ status: number; json: any; headers: Headers }>;
  upload(
    who: Who | 'anon',
    path: string,
    file: { name: string; data: Uint8Array; type?: string },
  ): Promise<{ status: number; json: any }>;
  close(): Promise<void>;
}

/**
 * Boots the real application against the live database and returns helpers.
 * Sessions are minted directly through SessionService, so tests do not touch
 * the login rate limit.
 */
export async function startLiveApp(): Promise<LiveApp> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication();
  app.use(cookieParser(process.env.SESSION_SECRET));
  app.setGlobalPrefix('api/v1');
  app.useGlobalFilters(new AllExceptionsFilter());
  await app.listen(0, '127.0.0.1');

  const base = (await app.getUrl()).replace('[::1]', 'localhost');
  const prisma = app.get(PrismaService);
  const tag = `lt${Date.now().toString(36)}`;
  const creds: LiveApp['creds'] = {};
  const userIds: bigint[] = [];

  const signedCookie = (raw: string): string => {
    const mac = createHmac('sha256', process.env.SESSION_SECRET!)
      .update(raw)
      .digest('base64')
      .replace(/=+$/, '');
    return `${SESSION_COOKIE}=${encodeURIComponent(`s:${raw}.${mac}`)}`;
  };

  const headersFor = (who: Who | 'anon'): Record<string, string> =>
    who === 'anon' ? {} : { cookie: creds[who]!.cookie, [CSRF_HEADER]: creds[who]!.csrf };

  return {
    app,
    prisma,
    base,
    tag,
    creds,

    async makeUser(key) {
      const role = key.toUpperCase() as 'ADMIN' | 'STAFF' | 'STUDENT';
      const user = await prisma.user.create({
        data: {
          username: `${tag}_${key}`,
          fullName: `Live ${key}`,
          role,
          passwordHash: await argon2.hash('Live!Pass2026', { type: argon2.argon2id }),
          mustChangePassword: false,
          ...(role === 'STAFF'
            ? { staffProfile: { create: { employeeCode: `${tag}-E` } } }
            : role === 'STUDENT'
              ? { student: { create: { studentCode: `${tag}-S` } } }
              : {}),
        },
      });
      userIds.push(user.id);
      const s = await app.get(SessionService).create(user.id, { userAgent: 'live-test' });
      creds[key] = { cookie: signedCookie(s.rawToken), csrf: s.csrfToken, id: user.id };
      return user.id;
    },

    async sessionFor(userId, key) {
      const s = await app.get(SessionService).create(userId, { userAgent: 'live-test' });
      creds[key] = { cookie: signedCookie(s.rawToken), csrf: s.csrfToken, id: userId };
      userIds.push(userId);
    },

    async api(who, method, path, body, extraHeaders = {}) {
      const res = await fetch(`${base}/api/v1${path}`, {
        method,
        headers: { 'content-type': 'application/json', ...headersFor(who), ...extraHeaders },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      let json: any = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = text;
      }
      return { status: res.status, json, headers: res.headers };
    },

    async upload(who, path, file) {
      const form = new FormData();
      form.append('file', new Blob([file.data], { type: file.type }), file.name);
      const res = await fetch(`${base}/api/v1${path}`, {
        method: 'POST',
        headers: headersFor(who),
        body: form,
      });
      const text = await res.text();
      return { status: res.status, json: text ? JSON.parse(text) : null };
    },

    async close() {
      if (userIds.length) {
        await prisma.authSession.deleteMany({ where: { userId: { in: userIds } } });
        await prisma.userPermission.deleteMany({ where: { userId: { in: userIds } } });
        // audit_logs and import_jobs are append-only or reference users, so the
        // test users are retired rather than deleted.
        await prisma.user.updateMany({
          where: { id: { in: userIds } },
          data: { status: 'INACTIVE', deletedAt: new Date() },
        });
      }
      await app.close();
    },
  };
}

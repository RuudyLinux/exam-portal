/**
 * Prepares a k6 load run (scripts/load/exam-load.k6.js) against a deployed
 * server: creates N students, a published exam they are all assigned to, and
 * one signed session per student, written to scripts/load/sessions.json.
 *
 * Not a test, and nothing is cleaned up: the k6 run needs the data. Point it at
 * a dedicated load database (its name must contain "test", e.g. exam_loadtest)
 * that the server under test also uses, with the same SESSION_SECRET, and drop
 * that database afterwards. Never production.
 *
 *   RUN_DB_TESTS=1 PREPARE_K6=1 LOAD_STUDENTS=300 \
 *     pnpm --filter @exam/api exec vitest run test/k6-prepare.integration.test.ts
 *
 * See docs/06-hardening.md, "Load test setup".
 */
import argon2 from 'argon2';
import { createHmac } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { SESSION_COOKIE, SessionService } from '../src/modules/auth/session.service';
import { startLiveApp } from './helpers/live-app';

const enabled = process.env.RUN_DB_TESTS === '1' && process.env.PREPARE_K6 === '1';
const STUDENTS = Number(process.env.LOAD_STUDENTS ?? 300);
const QUESTIONS = 20;
const OUT = resolve(__dirname, '../../../scripts/load/sessions.json');

describe.skipIf(!enabled)(`prepare a k6 run for ${STUDENTS} students`, () => {
  it('writes sessions.json and prints the exam id', async () => {
    const live = await startLiveApp();
    try {
      const { prisma, tag } = live;
      await live.makeUser('admin');
      const adminId = live.creds.admin!.id;

      const subject = await prisma.subject.create({
        data: { code: `${tag}K`.toUpperCase().slice(0, 16), name: 'k6 load subject' },
      });
      for (let i = 0; i < QUESTIONS; i++) {
        await prisma.question.create({
          data: {
            subjectId: subject.id,
            type: 'SINGLE_CORRECT',
            difficulty: 'MEDIUM',
            status: 'ACTIVE',
            body: `k6 ${tag} question ${i}`,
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

      const cls = await prisma.class.create({ data: { name: `${tag}-K6`, academicYear: '2026' } });
      const hash = await argon2.hash(`unused-${tag}`, { type: argon2.argon2id });
      await prisma.user.createMany({
        data: Array.from({ length: STUDENTS }, (_, i) => ({
          username: `${tag}_k6_${i}`,
          fullName: `k6 Student ${i}`,
          role: 'STUDENT' as const,
          passwordHash: hash,
        })),
      });
      const users = await prisma.user.findMany({
        where: { username: { startsWith: `${tag}_k6_` } },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      await prisma.student.createMany({
        data: users.map((u, i) => ({ userId: u.id, studentCode: `${tag}-K${i}`, classId: cls.id })),
      });

      const exam = await live.api('admin', 'POST', '/exams', {
        name: `k6 load exam ${tag}`,
        durationMinutes: 90,
        windowStart: new Date(Date.now() - 600_000).toISOString(),
        windowEnd: new Date(Date.now() + 6 * 3_600_000).toISOString(),
        requireSeb: false,
        resultVisibility: 'IMMEDIATE',
        rules: [{ subjectId: subject.id, questionCount: QUESTIONS }],
      });
      expect(exam.status).toBe(201);
      const examId: string = exam.json.id;
      const assign = await live.api('admin', 'PUT', `/exams/${examId}/assignments`, {
        targets: [{ type: 'CLASS', id: String(cls.id) }],
      });
      expect(assign.status).toBe(200);
      expect((await live.api('admin', 'POST', `/exams/${examId}/publish`)).status).toBe(200);

      // Minted directly, as the integration tests do, so sign-in limits stay untouched.
      const sessions = live.app.get(SessionService);
      const secret = process.env.SESSION_SECRET!;
      const out: { cookie: string; csrf: string }[] = [];
      for (const u of users) {
        const s = await sessions.create(u.id, { userAgent: 'k6-load' });
        const mac = createHmac('sha256', secret)
          .update(s.rawToken)
          .digest('base64')
          .replace(/=+$/, '');
        out.push({
          cookie: `${SESSION_COOKIE}=${encodeURIComponent(`s:${s.rawToken}.${mac}`)}`,
          csrf: s.csrfToken,
        });
      }
      writeFileSync(OUT, JSON.stringify(out));
      console.warn(`\nk6 ready: ${out.length} sessions in ${OUT}\nEXAM_ID=${examId}\n`);
    } finally {
      // Not live.close(): that would revoke the sessions just written.
      await live.app.close();
    }
  }, 600_000);
});

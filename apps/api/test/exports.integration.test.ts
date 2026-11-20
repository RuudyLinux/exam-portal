/* eslint-disable @typescript-eslint/no-explicit-any --
 * Response bodies are untyped JSON in these tests. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import argon2 from 'argon2';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import ExcelJS from 'exceljs';

import { startLiveApp, type LiveApp } from './helpers/live-app';
import { CSRF_HEADER } from '../src/modules/auth/session.service';
import { ExportsService } from '../src/modules/exports/exports.service';

/**
 * Phase 8 gate (docs/05): a 300-student exam exports to PDF and Excel without
 * the API stalling, exports respect scope and ownership, and spreadsheet
 * formulas typed into a name cannot run.
 *
 * 300 students (100 in the batch the staff member supervises) get results
 * written directly, so the test measures the export, not 300 exam sittings.
 *
 * Opt-in with RUN_DB_TESTS=1.
 */
const enabled = process.env.RUN_DB_TESTS === '1' && !!process.env.DATABASE_URL;

const STUDENTS = 300;
const EVIL_NAME = '=HYPERLINK("http://evil.example","click")';

describe.skipIf(!enabled)('report exports (live API)', () => {
  let live: LiveApp;
  let examId = '';
  let questionId = 0n;
  const created: string[] = [];

  const post = async (who: string, kind: string, format: string, id = examId) => {
    const r = await live.api(who, 'POST', '/exports', { kind, format, examId: id });
    if (r.json?.id) created.push(r.json.id);
    return r;
  };

  async function finish(who: string, id: string, timeoutMs = 60_000) {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const r = await live.api(who, 'GET', `/exports/${id}`);
      if (r.json.status === 'DONE' || r.json.status === 'FAILED') return r.json;
      if (Date.now() > until) throw new Error(`export ${id} still ${r.json.status}`);
      await new Promise((res) => setTimeout(res, 40));
    }
  }

  async function download(who: string, id: string) {
    const res = await fetch(`${live.base}/api/v1/exports/${id}/download`, {
      headers: { cookie: live.creds[who]!.cookie, [CSRF_HEADER]: live.creds[who]!.csrf },
    });
    return {
      status: res.status,
      headers: res.headers,
      bytes: Buffer.from(await res.arrayBuffer()),
    };
  }

  beforeAll(async () => {
    live = await startLiveApp();
    const { prisma, tag } = live;
    await live.makeUser('admin');
    await live.makeUser('staff');
    await live.makeUser('student');
    const adminId = live.creds.admin!.id;

    const subject = await prisma.subject.create({
      data: { code: `${tag}X`.toUpperCase().slice(0, 16), name: 'Export subject' },
    });
    const q = await prisma.question.create({
      data: {
        subjectId: subject.id,
        type: 'SINGLE_CORRECT',
        difficulty: 'EASY',
        status: 'ACTIVE',
        body: `EX ${tag} question`,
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
    questionId = q.id;

    const cls = await prisma.class.create({ data: { name: `${tag}-C`, academicYear: '2026' } });
    const own = await prisma.batch.create({ data: { classId: cls.id, name: `${tag}-own` } });
    const other = await prisma.batch.create({ data: { classId: cls.id, name: `${tag}-other` } });

    const hash = await argon2.hash('x', { type: argon2.argon2id });
    await prisma.user.createMany({
      data: Array.from({ length: STUDENTS }, (_, i) => ({
        username: `${tag}_E${i}`,
        fullName: i === 0 ? EVIL_NAME : `Export Student ${String(i).padStart(3, '0')}`,
        role: 'STUDENT' as const,
        passwordHash: hash,
      })),
    });
    const users = await prisma.user.findMany({
      where: { username: { startsWith: `${tag}_E` } },
      select: { id: true, username: true },
      orderBy: { id: 'asc' },
    });
    await prisma.student.createMany({
      data: users.map((u, i) => ({
        userId: u.id,
        studentCode: `${tag}-E${i}`,
        classId: cls.id,
        batchId: i < 100 ? own.id : other.id,
      })),
    });
    const students = await prisma.student.findMany({
      where: { classId: cls.id },
      select: { id: true, studentCode: true },
      orderBy: { id: 'asc' },
    });

    const staff = await prisma.staffProfile.findFirstOrThrow({
      where: { userId: live.creds.staff!.id },
    });
    await prisma.staffBatchAssignment.create({ data: { staffId: staff.id, batchId: own.id } });
    const perm = await prisma.permission.findUniqueOrThrow({ where: { code: 'report.export' } });
    await prisma.userPermission.create({
      data: { userId: live.creds.staff!.id, permissionId: perm.id, granted: true },
    });

    const exam = await live.api('admin', 'POST', '/exams', {
      name: `Export exam ${tag}`,
      durationMinutes: 60,
      windowStart: new Date(Date.now() - 600_000).toISOString(),
      windowEnd: new Date(Date.now() + 4 * 3_600_000).toISOString(),
      requireSeb: false,
      passMarks: 40,
      rules: [{ subjectId: subject.id, questionCount: 1, marksOverride: 100, negativeOverride: 0 }],
    });
    expect(exam.status).toBe(201);
    examId = exam.json.id;
    await live.api('admin', 'PUT', `/exams/${examId}/assignments`, {
      targets: [{ type: 'CLASS', id: String(cls.id) }],
    });
    expect((await live.api('admin', 'POST', `/exams/${examId}/publish`)).status).toBe(200);

    const eid = BigInt(examId);
    await prisma.examPaper.createMany({
      data: students.map((s, i) => ({
        examId: eid,
        studentId: s.id,
        seed: BigInt(1000 + i),
        totalMarks: 100,
      })),
    });
    const papers = await prisma.examPaper.findMany({
      where: { examId: eid },
      select: { id: true, studentId: true },
    });
    const paperOf = new Map(papers.map((p) => [p.studentId, p.id]));
    await prisma.examSession.createMany({
      data: students.map((s) => ({
        examId: eid,
        studentId: s.id,
        paperId: paperOf.get(s.id)!,
        status: 'SUBMITTED' as const,
        startedAt: new Date(Date.now() - 1_800_000),
        endsAt: new Date(Date.now() + 1_800_000),
        submittedAt: new Date(Date.now() - 600_000),
      })),
    });
    const sessions = await prisma.examSession.findMany({
      where: { examId: eid },
      select: { id: true, studentId: true },
    });
    const sessionOf = new Map(sessions.map((s) => [s.studentId, s.id]));
    await prisma.examResult.createMany({
      data: students.map((s, i) => ({
        sessionId: sessionOf.get(s.id)!,
        examId: eid,
        studentId: s.id,
        correctCount: i % 2,
        incorrectCount: 0,
        unansweredCount: 1 - (i % 2),
        marksObtained: (i * 37) % 101,
        maxMarks: 100,
        percentage: (i * 37) % 101,
        passed: (i * 37) % 101 >= 40,
        rank: i + 1,
        percentile: 100 - i / 3,
        timeTakenSec: 600 + i,
        evaluatorVersion: 'test',
      })),
    });
  }, 240_000);

  afterAll(async () => {
    if (examId) {
      await live.api('admin', 'POST', `/exams/${examId}/cancel`, { reason: 'Test cleanup' });
    }
    await live.prisma.user.updateMany({
      where: { username: { startsWith: `${live.tag}_E` } },
      data: { status: 'INACTIVE', deletedAt: new Date() },
    });
    await live.close();
  });

  it('exports 300 results to PDF, Excel and CSV while the API keeps answering', async () => {
    // Ping a cheap authenticated endpoint all the way through; if an export held the
    // event loop, one of these would take as long as the export itself.
    const latencies: number[] = [];
    let measuring = true;
    const pinger = (async () => {
      while (measuring) {
        const t = performance.now();
        const r = await live.api('admin', 'GET', '/exports');
        expect(r.status).toBe(200);
        latencies.push(performance.now() - t);
        await new Promise((res) => setTimeout(res, 15));
      }
    })();

    const started = performance.now();
    const jobs = await Promise.all(
      (['PDF', 'XLSX', 'CSV'] as const).map(async (f) => {
        const r = await post('admin', 'RESULTS', f);
        expect(r.status).toBe(202);
        return { format: f, id: r.json.id as string };
      }),
    );
    const done = await Promise.all(jobs.map((j) => finish('admin', j.id)));
    const elapsed = performance.now() - started;
    measuring = false;
    await pinger;

    for (const d of done) expect(d.status, d.error).toBe('DONE');
    latencies.sort((a, b) => a - b);
    const p95 = latencies[Math.floor(latencies.length * 0.95)]!;
    const max = latencies[latencies.length - 1]!;
    // eslint-disable-next-line no-console
    console.log(
      `exports took ${elapsed.toFixed(0)} ms; ${latencies.length} concurrent requests, p95 ${p95.toFixed(0)} ms, max ${max.toFixed(0)} ms`,
    );
    expect(latencies.length).toBeGreaterThan(3);
    expect(p95).toBeLessThan(300);
    expect(max).toBeLessThan(1500);

    // PDF
    const pdf = await download('admin', jobs[0]!.id);
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    expect(pdf.headers.get('content-disposition')).toMatch(
      /^attachment; filename="results_.*\.pdf"$/,
    );
    expect(pdf.bytes.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.bytes.length).toBeGreaterThan(10_000);

    // Excel: 300 rows plus the header, and the formula is inert text.
    const xlsx = await download('admin', jobs[1]!.id);
    expect(xlsx.status).toBe(200);
    expect(xlsx.bytes.subarray(0, 2).toString()).toBe('PK');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx.bytes as any);
    const sheet = wb.getWorksheet('Results')!;
    expect(sheet.rowCount).toBe(STUDENTS + 1);
    const names = sheet.getColumn(4).values as unknown[];
    expect(names).toContain(`'${EVIL_NAME}`);
    expect(names).not.toContain(EVIL_NAME);

    // CSV
    const csv = (await download('admin', jobs[2]!.id)).bytes.toString('utf8');
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const rows = csv.split('\r\n').filter(Boolean);
    expect(rows.some((r) => r.startsWith('Rank,Pctile,Student ID,Name'))).toBe(true);
    expect(csv).toContain(`"'=HYPERLINK(""http://evil.example"",""click"")"`);
    expect(csv).not.toMatch(/,=HYPERLINK/);
    // title, subtitle, section heading, header, then one line per student
    expect(rows).toHaveLength(4 + STUDENTS);
  }, 120_000);

  it('exports analytics and the question analysis', async () => {
    const a = await post('admin', 'ANALYTICS', 'XLSX');
    const q = await post('admin', 'QUESTIONS', 'CSV');
    const [aj, qj] = await Promise.all([finish('admin', a.json.id), finish('admin', q.json.id)]);
    expect(aj.status, aj.error).toBe('DONE');
    expect(qj.status, qj.error).toBe('DONE');

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await download('admin', a.json.id)).bytes as any);
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      'Summary',
      'Score distribution',
      'Subjects',
      'Batches',
      'Difficulty',
    ]);
    const summary = wb.getWorksheet('Summary')!;
    const eligible = summary.getRow(2).values as unknown[];
    expect(eligible[1]).toBe('Eligible students');
    expect(eligible[2]).toBe(STUDENTS);

    const csv = (await download('admin', q.json.id)).bytes.toString('utf8');
    expect(csv).toContain('Question analysis');
    expect(csv).toContain('Options');
  }, 60_000);

  it('gives staff only their own students and refuses an exam they cannot reach', async () => {
    const r = await post('staff', 'RESULTS', 'CSV');
    expect(r.status).toBe(202);
    const job = await finish('staff', r.json.id);
    expect(job.status, job.error).toBe('DONE');
    const rows = (await download('staff', r.json.id)).bytes
      .toString('utf8')
      .split('\r\n')
      .filter(Boolean);
    expect(rows).toHaveLength(4 + 100); // only the 100 students in the supervised batch

    // An exam the staff member neither created nor shares a batch with.
    const other = await live.prisma.exam.create({
      data: {
        name: `Unreachable ${live.tag}`,
        durationMinutes: 30,
        windowStart: new Date(),
        windowEnd: new Date(Date.now() + 3_600_000),
        createdById: live.creds.admin!.id,
        totalMarks: 1,
        totalQuestions: 1,
      },
    });
    try {
      expect((await post('staff', 'RESULTS', 'CSV', other.id.toString())).status).toBe(403);
    } finally {
      await live.prisma.exam.delete({ where: { id: other.id } });
    }
  }, 60_000);

  it('keeps a job private to its owner, and refuses students outright', async () => {
    const r = await post('admin', 'RESULTS', 'CSV');
    await finish('admin', r.json.id);

    // Staff did not create it: indistinguishable from an export that does not exist.
    expect((await live.api('staff', 'GET', `/exports/${r.json.id}`)).status).toBe(404);
    expect((await download('staff', r.json.id)).status).toBe(404);
    expect((await live.api('staff', 'GET', '/exports')).json.map((j: any) => j.id)).not.toContain(
      r.json.id,
    );

    expect((await live.api('student', 'GET', `/exports/${r.json.id}`)).status).toBe(403);
    expect((await download('student', r.json.id)).status).toBe(403);
    expect((await post('student', 'RESULTS', 'CSV')).status).toBe(403);
    expect((await live.api('anon', 'GET', `/exports/${r.json.id}/download`)).status).toBe(401);
  }, 60_000);

  it('validates the request', async () => {
    expect((await post('admin', 'EVERYTHING', 'CSV')).status).toBe(400);
    expect((await post('admin', 'RESULTS', 'DOCX')).status).toBe(400);
    expect((await post('admin', 'RESULTS', 'CSV', 'abc')).status).toBe(400);
    expect((await post('admin', 'RESULTS', 'CSV', '999999999')).status).toBe(404);
    expect((await live.api('admin', 'GET', '/exports/not-a-number')).status).toBe(404);
  });

  it('limits how many exports one person can have in progress', async () => {
    const adminId = live.creds.admin!.id;
    const stuck = await Promise.all(
      [1, 2, 3].map(() =>
        live.prisma.exportJob.create({
          data: {
            kind: 'RESULTS',
            format: 'CSV',
            examId: BigInt(examId),
            createdById: adminId,
            status: 'RUNNING',
          },
        }),
      ),
    );
    try {
      expect((await post('admin', 'RESULTS', 'CSV')).status).toBe(429);
    } finally {
      await live.prisma.exportJob.deleteMany({ where: { id: { in: stuck.map((s) => s.id) } } });
    }
  });

  it('says a pending job is not ready, and expired files are gone and cleaned up', async () => {
    const pending = await live.prisma.exportJob.create({
      data: {
        kind: 'RESULTS',
        format: 'CSV',
        examId: BigInt(examId),
        createdById: live.creds.admin!.id,
        status: 'PENDING',
      },
    });
    expect((await download('admin', pending.id.toString())).status).toBe(409);
    await live.prisma.exportJob.delete({ where: { id: pending.id } });

    const r = await post('admin', 'RESULTS', 'CSV');
    await finish('admin', r.json.id);
    const row = await live.prisma.exportJob.findUniqueOrThrow({ where: { id: BigInt(r.json.id) } });
    const file = resolve(process.env.EXPORT_DIR ?? './exports', row.filePath!);
    expect(existsSync(file)).toBe(true);

    await live.prisma.exportJob.update({
      where: { id: row.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await download('admin', r.json.id)).status).toBe(410);

    expect(await live.app.get(ExportsService).cleanup()).toBeGreaterThanOrEqual(1);
    expect(existsSync(file)).toBe(false);
    expect(await live.prisma.exportJob.findUnique({ where: { id: row.id } })).toBeNull();
  }, 60_000);

  it('records who exported what in the audit log', async () => {
    const rows = await live.prisma.auditLog.findMany({
      where: {
        actorUserId: live.creds.admin!.id,
        action: { in: ['export.create', 'export.download'] },
      },
    });
    expect(rows.some((r) => r.action === 'export.create')).toBe(true);
    expect(rows.some((r) => r.action === 'export.download')).toBe(true);
    expect(questionId).toBeGreaterThan(0n);
  });
});

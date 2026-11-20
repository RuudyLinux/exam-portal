/**
 * Fixture and inspection helper for the browser (Playwright) tests.
 *
 *   tsx scripts/e2e-fixture.ts create            -> prints JSON describing a fresh exam + student
 *   tsx scripts/e2e-fixture.ts inspect <exam> <username>
 *   tsx scripts/e2e-fixture.ts expire <sessionId>   -> moves the deadline into the past
 *
 * It talks to the database directly, which is exactly what a real browser test
 * must not do for the behaviour under test, but is the only honest way to set up
 * an exam and to read back what the server actually stored.
 */
import { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';

const prisma = new PrismaClient();
const PASSWORD = 'E2e!Student2026';

async function create(): Promise<void> {
  const tag = `e2e${Date.now().toString(36)}`;
  const admin = await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' } });

  const subject = await prisma.subject.create({
    data: { code: tag.toUpperCase().slice(0, 16), name: 'E2E Physics' },
  });
  for (let i = 0; i < 12; i++) {
    await prisma.question.create({
      data: {
        subjectId: subject.id,
        difficulty: 'MEDIUM',
        status: 'ACTIVE',
        body: `Browser question ${i} of ${tag}`,
        createdById: admin.id,
        options: {
          create: [0, 1, 2, 3].map((k) => ({
            body: `choice ${k}`,
            isCorrect: k === 1,
            sortOrder: k,
          })),
        },
      },
    });
  }

  const cls = await prisma.class.create({ data: { name: `${tag}-C`, academicYear: '2026' } });
  const batch = await prisma.batch.create({ data: { classId: cls.id, name: `${tag}-B` } });
  const hash = await argon2.hash(PASSWORD, { type: argon2.argon2id });

  const usernames: string[] = [];
  const studentIds: bigint[] = [];
  for (let i = 0; i < 4; i++) {
    const username = `${tag}_s${i}`;
    usernames.push(username);
    const u = await prisma.user.create({
      data: {
        username,
        fullName: `Browser Student ${i}`,
        role: 'STUDENT',
        passwordHash: hash,
        mustChangePassword: false,
        student: { create: { studentCode: `${tag}-S${i}`, classId: cls.id, batchId: batch.id } },
      },
      include: { student: true },
    });
    studentIds.push(u.student!.id);
  }

  const now = Date.now();
  const exam = await prisma.exam.create({
    data: {
      name: `Browser exam ${tag}`,
      durationMinutes: 60,
      windowStart: new Date(now - 10 * 60_000),
      windowEnd: new Date(now + 4 * 3600_000),
      totalQuestions: 6,
      totalMarks: 24,
      passMarks: 0,
      status: 'PUBLISHED',
      createdById: admin.id,
      publishedById: admin.id,
      publishedAt: new Date(),
      requireSeb: false,
      blueprintRules: { create: [{ subjectId: subject.id, questionCount: 6, sortOrder: 0 }] },
      eligibleStudents: { create: studentIds.map((studentId) => ({ studentId })) },
    },
  });

  console.log(JSON.stringify({ examId: exam.id.toString(), usernames, password: PASSWORD }));
}

async function inspect(examId: string, username: string): Promise<void> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { username },
    include: { student: true },
  });
  const sessions = await prisma.examSession.findMany({
    where: { examId: BigInt(examId), studentId: user.student!.id },
    include: {
      result: true,
      paper: { include: { questions: { orderBy: { position: 'asc' } } } },
      responses: true,
    },
  });
  const events = await prisma.responseEvent.groupBy({
    by: ['paperQuestionId'],
    where: { sessionId: { in: sessions.map((s) => s.id) }, action: 'SAVE' },
    _count: { _all: true },
  });
  console.log(
    JSON.stringify({
      sessionCount: sessions.length,
      paperCount: await prisma.examPaper.count({
        where: { examId: BigInt(examId), studentId: user.student!.id },
      }),
      sessions: sessions.map((s) => ({
        id: s.id.toString(),
        status: s.status,
        scored: s.result !== null,
        marks: s.result ? Number(s.result.marksObtained) : null,
        paper: s.paper.questions.map((q) => ({
          pq: q.id.toString(),
          position: q.position,
          questionId: q.questionId.toString(),
          optionOrder: q.optionOrder.map((o) => o.toString()),
        })),
        responses: s.responses.map((r) => ({
          pq: r.paperQuestionId.toString(),
          selected: r.selectedOptionIds.map((o) => o.toString()),
          state: r.state,
          revision: r.revision,
        })),
      })),
      saveEventsPerQuestion: Object.fromEntries(
        events.map((e) => [String(e.paperQuestionId), e._count._all]),
      ),
    }),
  );
}

async function expire(sessionId: string): Promise<void> {
  await prisma.examSession.update({
    where: { id: BigInt(sessionId) },
    data: { startedAt: new Date(Date.now() - 3_600_000), endsAt: new Date(Date.now() - 2000) },
  });
  console.log(JSON.stringify({ expired: sessionId }));
}

async function main(): Promise<void> {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === 'create') await create();
  else if (cmd === 'inspect' && a && b) await inspect(a, b);
  else if (cmd === 'expire' && a) await expire(a);
  else throw new Error('usage: create | inspect <examId> <username> | expire <sessionId>');
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());

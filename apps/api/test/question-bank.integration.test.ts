/* eslint-disable @typescript-eslint/no-explicit-any --
 * Response bodies are untyped JSON in these tests. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import sharp from 'sharp';
import { QUESTION_IMPORT_COLUMNS } from '@exam/shared';

import { startLiveApp, type LiveApp } from './helpers/live-app';

/**
 * Phase 2 gate (docs/05): 500 questions import from a ZIP in one pass, and every
 * validation rule rejects its bad case with a row-level message.
 *
 * Opt-in with RUN_DB_TESTS=1 (needs the migrated Postgres from .env).
 */
const enabled = process.env.RUN_DB_TESTS === '1' && !!process.env.DATABASE_URL;

type Row = Partial<Record<(typeof QUESTION_IMPORT_COLUMNS)[number], string>>;

const csvCell = (v: string | undefined) => `"${(v ?? '').replace(/"/g, '""')}"`;
const toCsv = (rows: Row[]) =>
  [
    QUESTION_IMPORT_COLUMNS.join(','),
    ...rows.map((r) => QUESTION_IMPORT_COLUMNS.map((c) => csvCell(r[c])).join(',')),
  ].join('\n');

const png = (r: number, g: number, b: number) =>
  sharp({ create: { width: 48, height: 32, channels: 3, background: { r, g, b } } })
    .png()
    .toBuffer();

describe.skipIf(!enabled)('question bank: images, import and search (live API)', () => {
  let live: LiveApp;
  let subjectId = 0;
  let otherSubjectId = 0;
  let code = '';
  let otherCode = '';
  const images: Record<string, Uint8Array> = {};

  const base = (n: number, extra: Row = {}): Row => ({
    subject_code: code,
    chapter: 'Kinematics',
    topic: 'Motion',
    difficulty: 'MEDIUM',
    question: `Import question ${n}: what is $${n} + 1$?`,
    option_a: `${n}`,
    option_b: `${n + 1}`,
    option_c: `${n + 2}`,
    option_d: `${n + 3}`,
    correct: 'B',
    explanation: `Because ${n} + 1 = ${n + 1}.`,
    ...extra,
  });

  const zip = (rows: Row[], extraFiles: Record<string, Uint8Array> = {}) =>
    zipSync({
      'questions.csv': strToU8(toCsv(rows)),
      ...Object.fromEntries(Object.entries(images).map(([n, d]) => [`images/${n}`, d])),
      ...extraFiles,
    });

  const importZip = (who: 'admin' | 'staff', data: Uint8Array, commit: boolean) =>
    live.upload(who, `/questions/import${commit ? '?commit=true' : ''}`, {
      name: 'bank.zip',
      data,
      type: 'application/zip',
    });

  beforeAll(async () => {
    live = await startLiveApp();
    await live.makeUser('admin');
    await live.makeUser('staff');
    await live.makeUser('student');
    const { prisma, tag } = live;

    code = `${tag}`.toUpperCase().slice(0, 14) + 'A';
    otherCode = `${tag}`.toUpperCase().slice(0, 14) + 'B';
    subjectId = (await prisma.subject.create({ data: { code, name: 'Import subject' } })).id;
    otherSubjectId = (await prisma.subject.create({ data: { code: otherCode, name: 'Other' } })).id;
    const chapter = await prisma.chapter.create({ data: { subjectId, name: 'Kinematics' } });
    await prisma.topic.create({ data: { chapterId: chapter.id, name: 'Motion' } });

    const staff = await prisma.staffProfile.findFirstOrThrow({
      where: { userId: live.creds.staff!.id },
    });
    await prisma.staffSubjectAssignment.create({ data: { staffId: staff.id, subjectId } });
    for (const perm of ['question.import', 'question.create']) {
      const p = await prisma.permission.findUniqueOrThrow({ where: { code: perm } });
      await prisma.userPermission.create({
        data: { userId: live.creds.staff!.id, permissionId: p.id, granted: true },
      });
    }

    for (let i = 0; i < 5; i++) images[`fig${i}.png`] = await png(40 * i, 255 - 40 * i, 90);
  }, 60_000);

  afterAll(async () => {
    const { prisma } = live;
    await prisma.question.deleteMany({ where: { subjectId: { in: [subjectId, otherSubjectId] } } });
    await prisma.staffSubjectAssignment.deleteMany({
      where: { staff: { userId: live.creds.staff!.id } },
    });
    await prisma.subject.deleteMany({ where: { id: { in: [subjectId, otherSubjectId] } } });
    await live.close();
  });

  describe('bulk import', () => {
    it('imports 500 questions in one pass, with images, and nothing is written on a dry run', async () => {
      const rows = Array.from({ length: 500 }, (_, i) =>
        base(i + 1, i % 50 === 0 ? { image: `fig${(i / 50) % 5}.png` } : {}),
      );
      const archive = zip(rows);

      const dry = await importZip('admin', archive, false);
      expect(dry.status).toBe(200);
      expect(dry.json).toMatchObject({ totalRows: 500, validRows: 500, errors: [] });
      expect(await live.prisma.question.count({ where: { subjectId } })).toBe(0);

      const done = await importZip('admin', archive, true);
      expect(done.status).toBe(200);
      expect(done.json).toMatchObject({ created: 500, errors: [] });
      expect(await live.prisma.question.count({ where: { subjectId } })).toBe(500);

      const first = await live.prisma.question.findFirstOrThrow({
        where: { subjectId, body: { startsWith: 'Import question 1:' } },
        include: { options: true },
      });
      expect(first.status).toBe('DRAFT');
      expect(first.imagePath).toMatch(/^[a-f0-9]{32}\.webp$/);
      expect(first.chapterId).not.toBeNull();
      expect(first.topicId).not.toBeNull();
      expect(first.options).toHaveLength(4);
      expect(first.options.filter((o) => o.isCorrect)).toHaveLength(1);

      const job = await live.prisma.importJob.findFirstOrThrow({
        where: { type: 'QUESTIONS' },
        orderBy: { id: 'desc' },
      });
      expect(job).toMatchObject({ succeeded: 500, failed: 0, status: 'DONE' });
    }, 120_000);

    it('rejects every bad case with a row-level, column-level message and writes nothing', async () => {
      // Row numbers: header is row 1, so the first data row below is row 2.
      const cases: [string, Row, string][] = [
        ['unknown subject', base(9001, { subject_code: 'NOPE' }), 'subject_code'],
        ['missing subject', base(9002, { subject_code: '' }), 'subject_code'],
        ['no correct answer', base(9003, { correct: '' }), 'correct'],
        ['correct letter without an option', base(9004, { correct: 'F' }), 'correct'],
        [
          'two correct on a single-answer row',
          base(9005, { type: 'SINGLE', correct: 'A;B' }),
          'correct',
        ],
        [
          'one option only',
          base(9006, { option_b: '', option_c: '', option_d: '', correct: 'A' }),
          'option_b',
        ],
        ['gap in options', base(9007, { option_b: '' }), 'option_c'],
        ['unknown type', base(9008, { type: 'ESSAY' }), 'type'],
        ['unknown difficulty', base(9009, { difficulty: 'BRUTAL' }), 'difficulty'],
        ['zero marks', base(9010, { marks: '0' }), 'marks'],
        ['negative penalty', base(9011, { negative_marks: '-2' }), 'negative_marks'],
        ['empty question', base(9012, { question: '' }), 'question'],
        ['unknown chapter', base(9013, { chapter: 'Optics' }), 'chapter'],
        ['unknown topic', base(9014, { topic: 'Nothing' }), 'topic'],
        ['topic without chapter', base(9015, { chapter: '' }), 'topic'],
        ['image missing from archive', base(9016, { image: 'ghost.png' }), 'image'],
        ['image that is not an image', base(9017, { image: 'notes.png' }), 'image'],
        ['duplicate in file (first)', base(9018), ''],
        ['duplicate in file (second)', base(9018), 'question'],
      ];
      const rows = cases.map(([, r]) => r);
      const archive = zip(rows, { 'images/notes.png': strToU8('this is not a png') });

      const dry = await importZip('admin', archive, false);
      expect(dry.status).toBe(200);
      const found = new Set(dry.json.errors.map((e: any) => `${e.row}:${e.field}`));
      cases.forEach(([label, , field], i) => {
        if (field) expect(found.has(`${i + 2}:${field}`), `${label} (row ${i + 2})`).toBe(true);
      });
      for (const e of dry.json.errors) expect(e.message.length).toBeGreaterThan(5);

      const before = await live.prisma.question.count({ where: { subjectId } });
      const commit = await importZip('admin', archive, true);
      expect(commit.status).toBe(400);
      expect(commit.json.error.code).toBe('VALIDATION_FAILED');
      expect(await live.prisma.question.count({ where: { subjectId } })).toBe(before);
    }, 60_000);

    it('rejects a question that already exists in the bank', async () => {
      const dry = await importZip('admin', zip([base(1)]), false);
      expect(dry.json.errors[0]).toMatchObject({ row: 2, field: 'question' });
      expect(dry.json.errors[0].message).toMatch(/already exists/);
    });

    it('rejects archives that are not usable', async () => {
      const notZip = await importZip('admin', strToU8('plain text'), false);
      expect(notZip.status).toBe(400);

      const noCsv = await importZip('admin', zipSync({ 'readme.txt': strToU8('hi') }), false);
      expect(noCsv.status).toBe(400);
      expect(noCsv.json.error.message).toMatch(/questions\.csv/);

      const badHeader = await importZip(
        'admin',
        zipSync({ 'questions.csv': strToU8('foo,bar\n1,2\n') }),
        false,
      );
      expect(badHeader.status).toBe(400);
      expect(badHeader.json.error.message).toMatch(/missing required column/);
    });

    it('limits staff to their assigned subjects', async () => {
      const own = await importZip('staff', zip([base(7001)]), false);
      expect(own.json).toMatchObject({ validRows: 1, errors: [] });

      const foreign = await importZip(
        'staff',
        zip([base(7002, { subject_code: otherCode })]),
        false,
      );
      expect(foreign.json.errors[0]).toMatchObject({ row: 2, field: 'subject_code' });
      expect(foreign.json.errors[0].message).toMatch(/not assigned/);
    });
  });

  describe('images', () => {
    it('re-encodes an upload to WebP under a content-hash name', async () => {
      const wide = await sharp({
        create: { width: 3000, height: 1000, channels: 3, background: '#336699' },
      })
        .jpeg()
        .toBuffer();
      const r = await live.upload('admin', '/questions/images', {
        name: 'diagram.exe', // the declared name is irrelevant: only the decoded bytes count
        data: wide,
        type: 'application/x-msdownload',
      });
      expect(r.status).toBe(201);
      expect(r.json.path).toMatch(/^[a-f0-9]{32}\.webp$/);

      const served = await fetch(`${live.base}/api/v1/media/questions/${r.json.path}`, {
        headers: { cookie: live.creds.student!.cookie },
      });
      expect(served.status).toBe(200);
      expect(served.headers.get('content-type')).toBe('image/webp');
      expect(served.headers.get('x-content-type-options')).toBe('nosniff');
      const meta = await sharp(Buffer.from(await served.arrayBuffer())).metadata();
      expect(meta.format).toBe('webp');
      expect(meta.width).toBeLessThanOrEqual(1600);
    });

    it('rejects a file that is not an image, whatever it claims to be', async () => {
      const r = await live.upload('admin', '/questions/images', {
        name: 'photo.png',
        data: strToU8('<script>alert(1)</script>'),
        type: 'image/png',
      });
      expect(r.status).toBe(400);
    });

    it('serves only signed-in users, and only names it could have produced', async () => {
      const anon = await fetch(`${live.base}/api/v1/media/questions/${'a'.repeat(32)}.webp`);
      expect(anon.status).toBe(401);
      for (const bad of [
        '..%2F..%2F.env',
        'x.png',
        `${'a'.repeat(32)}.webp.exe`,
        'a'.repeat(32) + '.webp',
      ]) {
        const r = await fetch(`${live.base}/api/v1/media/questions/${bad}`, {
          headers: { cookie: live.creds.admin!.cookie },
        });
        expect(r.status).toBe(404);
      }
    });

    it('a student cannot upload images', async () => {
      const r = await live.upload('student', '/questions/images', {
        name: 'a.png',
        data: images['fig0.png']!,
      });
      expect(r.status).toBe(403);
    });
  });

  describe('search', () => {
    it('finds questions by a word in the stem, explanation or an option', async () => {
      const stem = await live.api('admin', 'GET', `/questions?subjectId=${subjectId}&q=Import`);
      expect(stem.json.meta.total).toBeGreaterThan(400);

      const explanation = await live.api(
        'admin',
        'GET',
        `/questions?subjectId=${subjectId}&q=Because`,
      );
      expect(explanation.json.meta.total).toBeGreaterThan(400);

      const narrow = await live.api(
        'admin',
        'GET',
        `/questions?subjectId=${subjectId}&q="question 250:"`,
      );
      expect(narrow.json.data.map((q: any) => q.body).join()).toMatch(/question 250:/);
    });

    it('never raises on awkward user input', async () => {
      for (const q of ['"', '& | !', "'; DROP TABLE questions; --", '((', '-', ':*']) {
        const r = await live.api('admin', 'GET', `/questions?q=${encodeURIComponent(q)}`);
        expect(r.status).toBe(200);
      }
    });

    it('combines facets with search and paginates', async () => {
      const r = await live.api(
        'admin',
        'GET',
        `/questions?subjectId=${subjectId}&difficulty=MEDIUM&status=DRAFT&limit=10&page=2`,
      );
      expect(r.json.data).toHaveLength(10);
      expect(r.json.meta).toMatchObject({ page: 2, limit: 10 });
    });
  });
});

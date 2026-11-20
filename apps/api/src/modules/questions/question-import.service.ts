import { Injectable } from '@nestjs/common';
import { parse } from 'csv-parse/sync';
import { unzipSync, type UnzipFileInfo } from 'fflate';
import {
  ERROR_CODES,
  QUESTION_IMPORT_COLUMNS,
  parseQuestionRow,
  type AuthenticatedUser,
  type ImportPreview,
  type ImportRowError,
  type QuestionRowDraft,
} from '@exam/shared';

import { PrismaService } from '../../database/prisma.service';
import { AppException } from '../../common/errors/app-exception';
import { ScopeService } from '../rbac/scope.service';
import { ImageService, type ProcessedImage } from './image.service';

const MAX_ROWS = 2000;
const MAX_ENTRIES = 3000;
const MAX_ENTRY_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES = 250 * 1024 * 1024;
const REQUIRED_COLUMNS = ['subject_code', 'question', 'option_a', 'option_b', 'correct'] as const;

interface ValidRow {
  rowNumber: number;
  draft: QuestionRowDraft;
  subjectId: number;
  chapterId: number | null;
  topicId: number | null;
  image: ProcessedImage | null;
}

const normalizeBody = (s: string): string => s.trim().replace(/\s+/g, ' ').toLowerCase();

@Injectable()
export class QuestionImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly images: ImageService,
    private readonly scope: ScopeService,
  ) {}

  static template(): string {
    return (
      `${QUESTION_IMPORT_COLUMNS.join(',')}\n` +
      'PHY,Kinematics,Motion in 1D,SINGLE,EASY,"A body moves at $v = 5\\,\\text{m/s}$ for 4 s. Distance covered?",10 m,20 m,30 m,40 m,,,B,Distance = speed x time.,4,1,\n'
    );
  }

  /**
   * Opens the archive defensively. A ZIP is attacker-shaped input: entry count,
   * per-entry size and total expanded size are all capped before anything is
   * inflated, and entry names are only ever used as map keys, never as paths.
   */
  private static unpack(zip: Buffer): { csv: Buffer; images: Map<string, Buffer> } {
    let total = 0;
    let entries = 0;
    const filter = (file: UnzipFileInfo): boolean => {
      if (file.name.endsWith('/')) return false;
      entries += 1;
      total += file.originalSize;
      if (entries > MAX_ENTRIES) throw new Error(`The archive has more than ${MAX_ENTRIES} files.`);
      if (file.originalSize > MAX_ENTRY_BYTES) {
        throw new Error(`"${file.name}" is larger than ${MAX_ENTRY_BYTES / 1024 / 1024} MB.`);
      }
      if (total > MAX_TOTAL_BYTES) throw new Error('The archive expands to too much data.');
      const base = file.name.split('/').pop()!.toLowerCase();
      return base === 'questions.csv' || file.name.toLowerCase().includes('images/');
    };

    let files: Record<string, Uint8Array>;
    try {
      files = unzipSync(new Uint8Array(zip), { filter });
    } catch (err) {
      throw AppException.badRequest(
        ERROR_CODES.VALIDATION_FAILED,
        err instanceof Error && /larger|more than|too much/.test(err.message)
          ? err.message
          : 'That file is not a readable ZIP archive.',
      );
    }

    // Header sizes can lie; measure what actually came out.
    const actual = Object.values(files).reduce((n, f) => n + f.length, 0);
    if (actual > MAX_TOTAL_BYTES) {
      throw AppException.badRequest(
        ERROR_CODES.VALIDATION_FAILED,
        'The archive expands to too much data.',
      );
    }

    let csv: Buffer | null = null;
    const images = new Map<string, Buffer>();
    for (const [name, data] of Object.entries(files)) {
      const base = name.split('/').pop()!.toLowerCase();
      if (base === 'questions.csv') csv = Buffer.from(data);
      else if (name.toLowerCase().includes('images/')) images.set(base, Buffer.from(data));
    }

    if (!csv) {
      throw AppException.badRequest(
        ERROR_CODES.VALIDATION_FAILED,
        'The ZIP must contain questions.csv at its top level.',
      );
    }
    return { csv, images };
  }

  private static parseCsv(csv: Buffer): Record<string, string>[] {
    try {
      return parse(csv, {
        columns: (header: string[]) => header.map((h) => h.trim().toLowerCase()),
        bom: true,
        skip_empty_lines: true,
        relax_column_count: true,
        trim: true,
      }) as Record<string, string>[];
    } catch {
      throw AppException.badRequest(
        ERROR_CODES.VALIDATION_FAILED,
        'questions.csv could not be read. Check quoting and that it is a UTF-8 CSV.',
      );
    }
  }

  /**
   * Validates the whole archive before writing anything. `commit: false` is the
   * dry run. A bank with half its questions loaded is harder to repair than a
   * rejected file, so commit refuses if there is any error at all.
   */
  async process(
    zip: Buffer,
    fileName: string,
    user: AuthenticatedUser,
    commit: boolean,
  ): Promise<ImportPreview> {
    const { csv, images } = QuestionImportService.unpack(zip);
    const rows = QuestionImportService.parseCsv(csv);

    if (rows.length === 0) {
      throw AppException.badRequest(
        ERROR_CODES.VALIDATION_FAILED,
        'questions.csv has no data rows.',
      );
    }
    if (rows.length > MAX_ROWS) {
      throw AppException.badRequest(
        ERROR_CODES.VALIDATION_FAILED,
        `questions.csv has ${rows.length} rows; the limit is ${MAX_ROWS}.`,
      );
    }
    const present = new Set(Object.keys(rows[0]!));
    const missing = REQUIRED_COLUMNS.filter((c) => !present.has(c));
    if (missing.length > 0) {
      throw AppException.badRequest(
        ERROR_CODES.VALIDATION_FAILED,
        `questions.csv is missing required column(s): ${missing.join(', ')}.`,
      );
    }

    const errors: ImportRowError[] = [];
    const valid: ValidRow[] = [];

    const subjects = new Map(
      (await this.prisma.subject.findMany({ select: { id: true, code: true } })).map((s) => [
        s.code.toUpperCase(),
        s.id,
      ]),
    );
    const allowedSubjects =
      user.role === 'ADMIN' ? null : new Set(await this.scope.assignedSubjectIds(BigInt(user.id)));

    const chapters = await this.prisma.chapter.findMany({
      select: {
        id: true,
        subjectId: true,
        name: true,
        topics: { select: { id: true, name: true } },
      },
    });
    const chapterKey = (subjectId: number, name: string) => `${subjectId}:${name.toLowerCase()}`;
    const chapterByKey = new Map(chapters.map((c) => [chapterKey(c.subjectId, c.name), c]));

    const processedImages = new Map<string, ProcessedImage | Error>();
    const seen = new Map<string, number>(); // subject + body -> first row

    for (const [index, raw] of rows.entries()) {
      const rowNumber = index + 2; // header is row 1
      const result = parseQuestionRow(raw);

      if (!result.ok) {
        for (const p of result.problems) {
          errors.push({ row: rowNumber, field: p.field, message: p.message });
        }
        continue;
      }
      const { draft } = result;
      const before = errors.length;
      const fail = (field: string, message: string) =>
        errors.push({ row: rowNumber, field, message });

      const subjectId = subjects.get(draft.subjectCode);
      if (subjectId === undefined) {
        fail('subject_code', `No subject with code "${draft.subjectCode}".`);
        continue;
      }
      if (allowedSubjects && !allowedSubjects.has(subjectId)) {
        fail('subject_code', `You are not assigned to subject "${draft.subjectCode}".`);
        continue;
      }

      let chapterId: number | null = null;
      let topicId: number | null = null;
      if (draft.topic && !draft.chapter) {
        fail('topic', 'A topic needs its chapter in the chapter column.');
      } else if (draft.chapter) {
        const chapter = chapterByKey.get(chapterKey(subjectId, draft.chapter));
        if (!chapter) {
          fail(
            'chapter',
            `No chapter "${draft.chapter}" in ${draft.subjectCode}. Create it first.`,
          );
        } else {
          chapterId = chapter.id;
          if (draft.topic) {
            const topic = chapter.topics.find(
              (t) => t.name.toLowerCase() === draft.topic!.toLowerCase(),
            );
            if (!topic) fail('topic', `No topic "${draft.topic}" in chapter "${draft.chapter}".`);
            else topicId = topic.id;
          }
        }
      }

      let image: ProcessedImage | null = null;
      if (draft.image) {
        const key = draft.image.toLowerCase();
        const buffer = images.get(key);
        if (!buffer) {
          fail('image', `images/${draft.image} is not in the archive.`);
        } else {
          if (!processedImages.has(key)) {
            processedImages.set(key, await this.images.process(buffer).catch((e: Error) => e));
          }
          const got = processedImages.get(key)!;
          if (got instanceof Error) fail('image', `${draft.image}: not a valid image.`);
          else image = got;
        }
      }

      const dupKey = `${subjectId}:${normalizeBody(draft.question.body)}`;
      const firstRow = seen.get(dupKey);
      if (firstRow !== undefined) fail('question', `Duplicate of row ${firstRow} in this file.`);
      else seen.set(dupKey, rowNumber);

      if (errors.length === before) {
        valid.push({ rowNumber, draft, subjectId, chapterId, topicId, image });
      }
    }

    // Questions already in the bank, matched on subject + normalized text.
    if (valid.length > 0) {
      const existing = await this.prisma.question.findMany({
        where: {
          deletedAt: null,
          subjectId: { in: [...new Set(valid.map((v) => v.subjectId))] },
          body: { in: valid.map((v) => v.draft.question.body), mode: 'insensitive' },
        },
        select: { subjectId: true, body: true },
      });
      const existingKeys = new Set(existing.map((q) => `${q.subjectId}:${normalizeBody(q.body)}`));
      for (let i = valid.length - 1; i >= 0; i--) {
        const v = valid[i]!;
        if (existingKeys.has(`${v.subjectId}:${normalizeBody(v.draft.question.body)}`)) {
          errors.push({
            row: v.rowNumber,
            field: 'question',
            message: 'This question already exists in the bank for that subject.',
          });
          valid.splice(i, 1);
        }
      }
    }

    const preview: ImportPreview = {
      totalRows: rows.length,
      validRows: valid.length,
      errors: errors.sort((a, b) => a.row - b.row),
    };
    if (!commit) return preview;

    if (errors.length > 0) {
      throw AppException.badRequest(
        ERROR_CODES.VALIDATION_FAILED,
        `The file has ${errors.length} problem${errors.length === 1 ? '' : 's'}. Fix them and upload again.`,
        { errors: preview.errors.slice(0, 50) },
      );
    }

    // Images first: they are content-addressed, so a failure later leaves only
    // harmless, reusable files behind, never a question pointing at nothing.
    const stored = new Map<string, string>();
    for (const v of valid) {
      if (v.image && !stored.has(v.image.name)) {
        stored.set(v.image.name, await this.images.store(v.image));
      }
    }

    const createdById = BigInt(user.id);
    // One transaction: either every question lands or none does.
    await this.prisma.$transaction(
      async (tx) => {
        for (const v of valid) {
          const q = v.draft.question;
          await tx.question.create({
            data: {
              subjectId: v.subjectId,
              chapterId: v.chapterId,
              topicId: v.topicId,
              type: q.type,
              difficulty: q.difficulty,
              body: q.body,
              imagePath: v.image?.name ?? null,
              explanation: q.explanation ?? null,
              defaultMarks: q.defaultMarks,
              defaultNegativeMarks: q.defaultNegativeMarks,
              status: 'DRAFT',
              createdById,
              options: {
                create: q.options.map((o, i) => ({
                  body: o.body,
                  isCorrect: o.isCorrect,
                  sortOrder: i,
                })),
              },
            },
          });
        }
      },
      { timeout: 120_000, maxWait: 10_000 },
    );

    const job = await this.prisma.importJob.create({
      data: {
        type: 'QUESTIONS',
        fileName,
        status: 'DONE',
        totalRows: rows.length,
        succeeded: valid.length,
        failed: 0,
        createdById,
      },
    });

    return { ...preview, jobId: job.id.toString(), created: valid.length };
  }
}

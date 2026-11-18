import { Injectable } from '@nestjs/common';
import { parse } from 'csv-parse/sync';
import {
  ERROR_CODES,
  STUDENT_IMPORT_COLUMNS,
  studentImportRowSchema,
  type ImportPreview,
  type ImportRowError,
  type StudentImportRow,
} from '@exam/shared';

import { PrismaService } from '../../database/prisma.service';
import { AppException } from '../../common/errors/app-exception';
import { StudentsService } from './students.service';

interface ValidatedRow {
  /** 1-based row number as the user sees it in a spreadsheet (header is row 1). */
  rowNumber: number;
  data: StudentImportRow;
  classId: number | null;
  batchId: number | null;
}

const MAX_ROWS = 5000;

@Injectable()
export class StudentImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly students: StudentsService,
  ) {}

  static template(): string {
    return `${STUDENT_IMPORT_COLUMNS.join(',')}\nAsha Menon,12,asha@example.local,9876543210,Class 12,Batch A,2026\n`;
  }

  /**
   * Validates the whole file before writing anything.
   *
   * `commit: false` is the dry run the admin screen shows first. Partial
   * imports are the thing to avoid: discovering on row 400 that the batch name
   * was misspelled, with 399 students already created, is worse than failing.
   */
  async process(
    csv: Buffer,
    fileName: string,
    actorUserId: bigint,
    commit: boolean,
  ): Promise<ImportPreview> {
    const rows = StudentImportService.parseCsv(csv);

    if (rows.length === 0) {
      throw AppException.badRequest(ERROR_CODES.VALIDATION_FAILED, 'The file has no data rows.');
    }
    if (rows.length > MAX_ROWS) {
      throw AppException.badRequest(
        ERROR_CODES.VALIDATION_FAILED,
        `The file has ${rows.length} rows; the limit is ${MAX_ROWS}.`,
      );
    }

    const errors: ImportRowError[] = [];
    const valid: ValidatedRow[] = [];

    const [classes, batches] = await Promise.all([
      this.prisma.class.findMany({ select: { id: true, name: true } }),
      this.prisma.batch.findMany({ select: { id: true, name: true, classId: true } }),
    ]);
    const classByName = new Map(classes.map((c) => [c.name.toLowerCase(), c]));
    const batchByName = new Map(batches.map((b) => [b.name.toLowerCase(), b]));

    const seenEmails = new Set<string>();

    rows.forEach((raw, index) => {
      const rowNumber = index + 2; // +1 for zero-index, +1 for the header row
      const parsed = studentImportRowSchema.safeParse(StudentImportService.blankToUndefined(raw));

      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          errors.push({
            row: rowNumber,
            field: issue.path.join('.') || undefined,
            message: issue.message,
          });
        }
        return;
      }

      const data = parsed.data;
      let classId: number | null = null;
      let batchId: number | null = null;

      if (data.className) {
        const found = classByName.get(data.className.toLowerCase());
        if (!found) {
          errors.push({
            row: rowNumber,
            field: 'className',
            message: `No class named "${data.className}". Create it first.`,
          });
          return;
        }
        classId = found.id;
      }

      if (data.batchName) {
        const found = batchByName.get(data.batchName.toLowerCase());
        if (!found) {
          errors.push({
            row: rowNumber,
            field: 'batchName',
            message: `No batch named "${data.batchName}". Create it first.`,
          });
          return;
        }
        // A batch belonging to a different class silently misfiles the student,
        // and nobody notices until an exam is assigned to the wrong group.
        if (classId !== null && found.classId !== classId) {
          errors.push({
            row: rowNumber,
            field: 'batchName',
            message: `Batch "${data.batchName}" does not belong to class "${data.className}".`,
          });
          return;
        }
        batchId = found.id;
        classId ??= found.classId;
      }

      if (data.email) {
        const key = data.email.toLowerCase();
        if (seenEmails.has(key)) {
          errors.push({
            row: rowNumber,
            field: 'email',
            message: `Duplicate email "${data.email}" within this file.`,
          });
          return;
        }
        seenEmails.add(key);
      }

      valid.push({ rowNumber, data, classId, batchId });
    });

    // Emails already held by existing accounts.
    const emails = valid.map((v) => v.data.email).filter((e): e is string => Boolean(e));
    if (emails.length > 0) {
      const taken = await this.prisma.user.findMany({
        where: { email: { in: emails } },
        select: { email: true },
      });
      const takenSet = new Set(taken.map((t) => t.email?.toLowerCase()));

      for (let i = valid.length - 1; i >= 0; i--) {
        const row = valid[i]!;
        if (row.data.email && takenSet.has(row.data.email.toLowerCase())) {
          errors.push({
            row: row.rowNumber,
            field: 'email',
            message: `"${row.data.email}" already belongs to an existing account.`,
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

    // Refuse to import a file that has any error at all. A half-loaded roster
    // is harder to repair than a rejected file.
    if (errors.length > 0) {
      throw AppException.badRequest(
        ERROR_CODES.VALIDATION_FAILED,
        `The file has ${errors.length} problem${errors.length === 1 ? '' : 's'}. Fix them and upload again.`,
        { errors: preview.errors.slice(0, 50) },
      );
    }

    const job = await this.prisma.importJob.create({
      data: {
        type: 'STUDENTS',
        fileName,
        status: 'VALIDATING',
        totalRows: rows.length,
        createdById: actorUserId,
      },
    });

    let created = 0;
    const failures: ImportRowError[] = [];

    for (const row of valid) {
      try {
        await this.students.create(
          {
            fullName: row.data.fullName,
            email: row.data.email,
            phone: row.data.phone,
            rollNo: row.data.rollNo,
            classId: row.classId ?? undefined,
            batchId: row.batchId ?? undefined,
            admissionYear: row.data.admissionYear,
          },
          actorUserId,
        );
        created++;
      } catch (err) {
        failures.push({
          row: row.rowNumber,
          message: err instanceof Error ? err.message : 'Could not create this student.',
        });
      }
    }

    await this.prisma.importJob.update({
      where: { id: job.id },
      data: {
        status: failures.length > 0 ? 'FAILED' : 'DONE',
        succeeded: created,
        failed: failures.length,
        errors: failures.length > 0 ? (failures as object) : undefined,
      },
    });

    return {
      ...preview,
      errors: failures,
      jobId: job.id.toString(),
      created,
    };
  }

  static parseCsv(buffer: Buffer): Record<string, string>[] {
    try {
      return parse(buffer, {
        columns: (header: string[]) => header.map((h) => h.trim()),
        skip_empty_lines: true,
        trim: true,
        bom: true,
        relax_column_count: true,
      }) as Record<string, string>[];
    } catch (err) {
      throw AppException.badRequest(
        ERROR_CODES.VALIDATION_FAILED,
        `The file could not be read as CSV: ${err instanceof Error ? err.message : 'unknown error'}`,
      );
    }
  }

  /** An empty cell means "not provided", not "empty string". */
  static blankToUndefined(row: Record<string, string>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      const trimmed = typeof v === 'string' ? v.trim() : v;
      out[k] = trimmed === '' ? undefined : trimmed;
    }
    return out;
  }
}

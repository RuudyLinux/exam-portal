import { HttpStatus, Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { mkdir, rm, stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import {
  ERROR_CODES,
  type AuthenticatedUser,
  type CreateExportInput,
  type ExportFormat,
  type ExportJobView,
  type ExportKind,
} from '@exam/shared';

import { AppException } from '../../common/errors/app-exception';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { PrismaService } from '../../database/prisma.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { ResultsService } from '../results/results.service';
import { ScopeService } from '../rbac/scope.service';
import { analyticsReport, questionsReport, resultsReport } from './report-builders';
import { writeCsv, writePdf, writeXlsx } from './report-writers';
import type { Report } from './report';

const EXT: Record<ExportFormat, string> = { PDF: 'pdf', XLSX: 'xlsx', CSV: 'csv' };
export const MIME: Record<ExportFormat, string> = {
  PDF: 'application/pdf',
  XLSX: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  CSV: 'text/csv; charset=utf-8',
};
const KIND_SLUG: Record<ExportKind, string> = {
  RESULTS: 'results',
  ANALYTICS: 'analytics',
  QUESTIONS: 'questions',
};

/** Jobs running at once, and jobs one person may have waiting or running. */
const MAX_RUNNING = 2;
const MAX_ACTIVE_PER_USER = 3;

/**
 * Report exports run as background jobs, so a 300-student PDF never holds a
 * request open and never starves the API of the event loop: every writer hands
 * control back every few dozen rows, and only MAX_RUNNING jobs run at once.
 *
 * A job is a database row (export_jobs). The file name on disk is derived from
 * the row id, never from user text; the name the user sees is built separately.
 * Only the owner (or an Admin) can fetch a file, and files expire.
 */
@Injectable()
export class ExportsService implements OnModuleInit {
  private readonly logger = new Logger(ExportsService.name);
  private running = 0;
  private readonly queue: (() => void)[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly analytics: AnalyticsService,
    private readonly results: ResultsService,
    private readonly scope: ScopeService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private get dir(): string {
    return resolve(this.env.EXPORT_DIR);
  }

  /** Jobs cut off by a restart can never finish; say so rather than leave them spinning. */
  async onModuleInit(): Promise<void> {
    try {
      await this.prisma.exportJob.updateMany({
        where: { status: { in: ['PENDING', 'RUNNING'] } },
        data: {
          status: 'FAILED',
          error: 'The server restarted before this export finished. Request it again.',
          completedAt: new Date(),
        },
      });
    } catch (err) {
      this.logger.warn(`Could not reset interrupted exports: ${(err as Error).message}`);
    }
  }

  // ── requests ─────────────────────────────────────────────────────────────

  async create(user: AuthenticatedUser, input: CreateExportInput): Promise<ExportJobView> {
    const examId = BigInt(input.examId);
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      select: { id: true, name: true },
    });
    if (!exam) throw AppException.notFound('Exam not found.');
    if (user.role !== 'ADMIN' && !(await this.scope.staffCanAccessExam(BigInt(user.id), examId))) {
      throw AppException.forbidden();
    }

    const active = await this.prisma.exportJob.count({
      where: { createdById: BigInt(user.id), status: { in: ['PENDING', 'RUNNING'] } },
    });
    if (active >= MAX_ACTIVE_PER_USER) {
      throw new AppException(
        ERROR_CODES.RATE_LIMITED,
        'You already have exports in progress. Wait for one to finish.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const row = await this.prisma.exportJob.create({
      data: {
        kind: input.kind,
        format: input.format,
        examId,
        createdById: BigInt(user.id),
      },
    });
    this.enqueue(row.id, user);
    return this.view({ ...row, exam });
  }

  async list(user: AuthenticatedUser): Promise<ExportJobView[]> {
    const rows = await this.prisma.exportJob.findMany({
      where: { createdById: BigInt(user.id) },
      orderBy: { createdAt: 'desc' },
      take: 20,
      include: { exam: { select: { name: true } } },
    });
    return rows.map((r) => this.view(r));
  }

  async get(user: AuthenticatedUser, id: bigint): Promise<ExportJobView> {
    return this.view(await this.owned(user, id));
  }

  /** A job belongs to its creator. Others get "not found", which reveals nothing. */
  private async owned(user: AuthenticatedUser, id: bigint) {
    const row = await this.prisma.exportJob.findUnique({
      where: { id },
      include: { exam: { select: { name: true } } },
    });
    if (!row || (row.createdById !== BigInt(user.id) && user.role !== 'ADMIN')) {
      throw AppException.notFound('Export not found.');
    }
    return row;
  }

  async locate(user: AuthenticatedUser, id: bigint) {
    const row = await this.owned(user, id);
    if (row.status !== 'DONE' || !row.filePath || !row.fileName) {
      throw new AppException(
        ERROR_CODES.CONFLICT,
        'This export is not ready.',
        HttpStatus.CONFLICT,
      );
    }
    const gone = new AppException(
      ERROR_CODES.NOT_FOUND,
      'This export has expired. Request it again.',
      HttpStatus.GONE,
    );
    if (row.expiresAt && row.expiresAt < new Date()) throw gone;
    const path = resolve(this.dir, row.filePath);
    if (!path.startsWith(this.dir + sep)) throw AppException.notFound('Export not found.');
    try {
      await stat(path);
    } catch {
      throw gone;
    }
    return { row, path, format: row.format as ExportFormat };
  }

  // ── running ──────────────────────────────────────────────────────────────

  private enqueue(id: bigint, user: AuthenticatedUser): void {
    const start = (): void => {
      this.running++;
      void this.run(id, user).finally(() => {
        this.running--;
        this.queue.shift()?.();
      });
    };
    if (this.running < MAX_RUNNING) start();
    else this.queue.push(start);
  }

  private async build(
    user: AuthenticatedUser,
    kind: ExportKind,
    examId: bigint,
    examName: string,
  ): Promise<Report> {
    if (kind === 'RESULTS') {
      return resultsReport(examName, await this.results.exportRows(user, examId));
    }
    const restrict = await this.analytics.restrictFor(user, examId);
    if (kind === 'ANALYTICS') return analyticsReport(await this.analytics.exam(examId, restrict));
    return questionsReport(examName, await this.analytics.questions(examId, restrict));
  }

  private async run(id: bigint, user: AuthenticatedUser): Promise<void> {
    try {
      const job = await this.prisma.exportJob.update({
        where: { id },
        data: { status: 'RUNNING', startedAt: new Date() },
        include: { exam: { select: { name: true } } },
      });
      const kind = job.kind as ExportKind;
      const format = job.format as ExportFormat;
      const examName = job.exam?.name ?? 'Exam';

      const report = await this.build(user, kind, job.examId!, examName);
      await mkdir(this.dir, { recursive: true });
      const stored = `export-${id}.${EXT[format]}`;
      const path = join(this.dir, stored);
      if (format === 'PDF') await writePdf(report, path);
      else if (format === 'XLSX') await writeXlsx(report, path);
      else await writeCsv(report, path);

      const size = (await stat(path)).size;
      await this.prisma.exportJob.update({
        where: { id },
        data: {
          status: 'DONE',
          fileName: this.downloadName(kind, examName, format),
          filePath: stored,
          sizeBytes: BigInt(size),
          completedAt: new Date(),
          expiresAt: new Date(Date.now() + this.env.EXPORT_TTL_HOURS * 3_600_000),
        },
      });
    } catch (err) {
      this.logger.error(`Export ${id} failed: ${(err as Error).stack ?? err}`);
      for (const ext of Object.values(EXT)) {
        await rm(join(this.dir, `export-${id}.${ext}`), { force: true }).catch(() => undefined);
      }
      await this.prisma.exportJob
        .update({
          where: { id },
          // The person sees a plain message; the detail is in the server log.
          data: {
            status: 'FAILED',
            error: 'The export could not be built. Try again, or ask an administrator.',
            completedAt: new Date(),
          },
        })
        .catch(() => undefined);
    }
  }

  /** What the browser saves the file as: readable, and safe in a header. */
  private downloadName(kind: ExportKind, examName: string, format: ExportFormat): string {
    const safe =
      examName
        .normalize('NFKD')
        .replace(/[^A-Za-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60) || 'exam';
    const day = new Date().toISOString().slice(0, 10);
    return `${KIND_SLUG[kind]}_${safe}_${day}.${EXT[format]}`;
  }

  /** Expired files are deleted every hour, along with their rows. */
  @Cron('0 * * * *')
  async cleanup(): Promise<number> {
    const expired = await this.prisma.exportJob.findMany({
      where: { expiresAt: { lt: new Date() } },
      select: { id: true, filePath: true },
    });
    for (const e of expired) {
      if (e.filePath) {
        await rm(resolve(this.dir, e.filePath), { force: true }).catch(() => undefined);
      }
    }
    if (expired.length) {
      await this.prisma.exportJob.deleteMany({ where: { id: { in: expired.map((e) => e.id) } } });
    }
    return expired.length;
  }

  private view(r: {
    id: bigint;
    kind: string;
    format: string;
    examId: bigint | null;
    status: string;
    fileName: string | null;
    sizeBytes: bigint | null;
    error: string | null;
    createdAt: Date;
    completedAt: Date | null;
    expiresAt: Date | null;
    exam?: { name: string } | null;
  }): ExportJobView {
    return {
      id: r.id.toString(),
      kind: r.kind as ExportKind,
      format: r.format as ExportFormat,
      examId: r.examId?.toString() ?? null,
      examName: r.exam?.name ?? null,
      status: r.status as ExportJobView['status'],
      fileName: r.fileName,
      sizeBytes: r.sizeBytes === null ? null : Number(r.sizeBytes),
      error: r.error,
      createdAt: r.createdAt.toISOString(),
      completedAt: r.completedAt?.toISOString() ?? null,
      expiresAt: r.expiresAt?.toISOString() ?? null,
    };
  }
}

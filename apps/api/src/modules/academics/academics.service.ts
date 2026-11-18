import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  CreateBatchInput,
  CreateChapterInput,
  CreateClassInput,
  CreateSubjectInput,
  CreateTopicInput,
  UpdateBatchInput,
  UpdateChapterInput,
  UpdateClassInput,
  UpdateSubjectInput,
  UpdateTopicInput,
} from '@exam/shared';
import { ERROR_CODES } from '@exam/shared';

import { PrismaService } from '../../database/prisma.service';
import { AppException } from '../../common/errors/app-exception';

/** Prisma's unique-constraint code. */
const UNIQUE_VIOLATION = 'P2002';
/** Prisma's foreign-key-violation code. */
const FK_VIOLATION = 'P2003';

@Injectable()
export class AcademicsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Turns Prisma's constraint errors into the documented error contract.
   * Without this a duplicate class name surfaces as a 500 with raw SQL in the log.
   */
  private static async guard<T>(label: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError) {
        if (err.code === UNIQUE_VIOLATION) {
          throw AppException.conflict(ERROR_CODES.CONFLICT, `This ${label} already exists.`);
        }
        if (err.code === FK_VIOLATION) {
          throw AppException.badRequest(
            ERROR_CODES.VALIDATION_FAILED,
            `The selected parent record for this ${label} does not exist.`,
          );
        }
      }
      throw err;
    }
  }

  // ── Classes ───────────────────────────────────────────────────────────────

  listClasses() {
    return this.prisma.class.findMany({
      orderBy: [{ academicYear: 'desc' }, { name: 'asc' }],
      include: { _count: { select: { students: true, batches: true } } },
    });
  }

  createClass(input: CreateClassInput) {
    return AcademicsService.guard('class', () => this.prisma.class.create({ data: input }));
  }

  updateClass(id: number, input: UpdateClassInput) {
    return AcademicsService.guard('class', () =>
      this.prisma.class.update({ where: { id }, data: input }),
    );
  }

  /**
   * Deleting a class with students attached would orphan them, so it is
   * refused rather than cascaded. The FK is RESTRICT; this is the readable
   * message in front of it.
   */
  async deleteClass(id: number): Promise<void> {
    const counts = await this.prisma.class.findUnique({
      where: { id },
      select: { _count: { select: { students: true, batches: true } } },
    });
    if (!counts) throw AppException.notFound('Class not found.');

    if (counts._count.students > 0 || counts._count.batches > 0) {
      throw AppException.conflict(
        ERROR_CODES.CONFLICT,
        'This class still has batches or students. Move them first.',
      );
    }
    await this.prisma.class.delete({ where: { id } });
  }

  // ── Batches ───────────────────────────────────────────────────────────────

  listBatches(classId?: number) {
    return this.prisma.batch.findMany({
      where: classId ? { classId } : undefined,
      orderBy: [{ classId: 'asc' }, { name: 'asc' }],
      include: {
        class: { select: { id: true, name: true, academicYear: true } },
        _count: { select: { students: true } },
      },
    });
  }

  createBatch(input: CreateBatchInput) {
    return AcademicsService.guard('batch', () => this.prisma.batch.create({ data: input }));
  }

  updateBatch(id: number, input: UpdateBatchInput) {
    return AcademicsService.guard('batch', () =>
      this.prisma.batch.update({ where: { id }, data: input }),
    );
  }

  async deleteBatch(id: number): Promise<void> {
    const counts = await this.prisma.batch.findUnique({
      where: { id },
      select: { _count: { select: { students: true } } },
    });
    if (!counts) throw AppException.notFound('Batch not found.');

    if (counts._count.students > 0) {
      throw AppException.conflict(
        ERROR_CODES.CONFLICT,
        'This batch still has students. Move them first.',
      );
    }
    await this.prisma.batch.delete({ where: { id } });
  }

  // ── Subjects ──────────────────────────────────────────────────────────────

  listSubjects(onlyIds?: number[]) {
    return this.prisma.subject.findMany({
      where: onlyIds ? { id: { in: onlyIds } } : undefined,
      orderBy: { name: 'asc' },
      include: { _count: { select: { chapters: true, questions: true } } },
    });
  }

  createSubject(input: CreateSubjectInput) {
    return AcademicsService.guard('subject', () => this.prisma.subject.create({ data: input }));
  }

  updateSubject(id: number, input: UpdateSubjectInput) {
    return AcademicsService.guard('subject', () =>
      this.prisma.subject.update({ where: { id }, data: input }),
    );
  }

  /**
   * A subject with questions is deactivated, never deleted: deleting it would
   * cascade into chapters and orphan every question written against them.
   */
  async deleteSubject(id: number): Promise<void> {
    const counts = await this.prisma.subject.findUnique({
      where: { id },
      select: { _count: { select: { questions: true } } },
    });
    if (!counts) throw AppException.notFound('Subject not found.');

    if (counts._count.questions > 0) {
      throw AppException.conflict(
        ERROR_CODES.CONFLICT,
        'This subject has questions in the bank. Deactivate it instead of deleting it.',
      );
    }
    await this.prisma.subject.delete({ where: { id } });
  }

  // ── Chapters ──────────────────────────────────────────────────────────────

  listChapters(subjectId?: number) {
    return this.prisma.chapter.findMany({
      where: subjectId ? { subjectId } : undefined,
      orderBy: [{ subjectId: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { topics: true, questions: true } } },
    });
  }

  createChapter(input: CreateChapterInput) {
    return AcademicsService.guard('chapter', () => this.prisma.chapter.create({ data: input }));
  }

  updateChapter(id: number, input: UpdateChapterInput) {
    return AcademicsService.guard('chapter', () =>
      this.prisma.chapter.update({ where: { id }, data: input }),
    );
  }

  async deleteChapter(id: number): Promise<void> {
    const counts = await this.prisma.chapter.findUnique({
      where: { id },
      select: { _count: { select: { questions: true } } },
    });
    if (!counts) throw AppException.notFound('Chapter not found.');

    if (counts._count.questions > 0) {
      throw AppException.conflict(ERROR_CODES.CONFLICT, 'This chapter has questions in the bank.');
    }
    await this.prisma.chapter.delete({ where: { id } });
  }

  // ── Topics ────────────────────────────────────────────────────────────────

  listTopics(chapterId?: number) {
    return this.prisma.topic.findMany({
      where: chapterId ? { chapterId } : undefined,
      orderBy: { name: 'asc' },
    });
  }

  createTopic(input: CreateTopicInput) {
    return AcademicsService.guard('topic', () => this.prisma.topic.create({ data: input }));
  }

  updateTopic(id: number, input: UpdateTopicInput) {
    return AcademicsService.guard('topic', () =>
      this.prisma.topic.update({ where: { id }, data: input }),
    );
  }

  async deleteTopic(id: number): Promise<void> {
    await this.prisma.topic.delete({ where: { id } }).catch(() => {
      throw AppException.notFound('Topic not found.');
    });
  }

  /** The subject a chapter belongs to, used by ScopeGuard-adjacent checks. */
  async subjectIdOfChapter(chapterId: number): Promise<number | null> {
    const row = await this.prisma.chapter.findUnique({
      where: { id: chapterId },
      select: { subjectId: true },
    });
    return row?.subjectId ?? null;
  }
}

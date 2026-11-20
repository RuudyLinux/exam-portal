import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ERROR_CODES,
  optionProblems,
  type AuthenticatedUser,
  type CreateQuestionInput,
  type ListQuestionsInput,
  type QuestionType,
  type UpdateQuestionInput,
} from '@exam/shared';

import { PrismaService } from '../../database/prisma.service';
import { AppException } from '../../common/errors/app-exception';
import { paginate, skipTake } from '../../common/pagination';
import { ScopeService } from '../rbac/scope.service';

const LIST_SELECT = {
  id: true,
  subjectId: true,
  chapterId: true,
  topicId: true,
  type: true,
  difficulty: true,
  body: true,
  defaultMarks: true,
  defaultNegativeMarks: true,
  status: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  subject: { select: { id: true, code: true, name: true } },
  chapter: { select: { id: true, name: true } },
  topic: { select: { id: true, name: true } },
  _count: { select: { options: true } },
} satisfies Prisma.QuestionSelect;

const DETAIL_INCLUDE = {
  subject: { select: { id: true, code: true, name: true } },
  chapter: { select: { id: true, name: true } },
  topic: { select: { id: true, name: true } },
  options: { orderBy: { sortOrder: 'asc' } },
} satisfies Prisma.QuestionInclude;

@Injectable()
export class QuestionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
  ) {}

  /** Staff see only their assigned subjects; Admin sees every subject. */
  private async subjectFilter(user: AuthenticatedUser): Promise<Prisma.QuestionWhereInput> {
    if (user.role === 'ADMIN') return {};
    // No assignments means no questions, not all questions.
    return { subjectId: { in: await this.scope.assignedSubjectIds(BigInt(user.id)) } };
  }

  /**
   * Ids whose text matches the full-text query. websearch_to_tsquery accepts
   * plain user input (quotes, minus, "or") and never raises a syntax error,
   * which a raw to_tsquery on typed text would.
   */
  private async fullTextIds(q: string): Promise<bigint[]> {
    const rows = await this.prisma.$queryRaw<{ id: bigint }[]>`
      SELECT id FROM questions
      WHERE deleted_at IS NULL
        AND search_tsv @@ websearch_to_tsquery('simple', ${q})
      ORDER BY ts_rank(search_tsv, websearch_to_tsquery('simple', ${q})) DESC
      LIMIT 5000`;
    return rows.map((r) => r.id);
  }

  async list(user: AuthenticatedUser, query: ListQuestionsInput) {
    const matchedIds = query.q ? await this.fullTextIds(query.q) : [];
    const where: Prisma.QuestionWhereInput = {
      AND: [
        await this.subjectFilter(user),
        { deletedAt: null },
        {
          ...(query.subjectId ? { subjectId: query.subjectId } : {}),
          ...(query.chapterId ? { chapterId: query.chapterId } : {}),
          ...(query.topicId ? { topicId: query.topicId } : {}),
          ...(query.difficulty ? { difficulty: query.difficulty } : {}),
          ...(query.status ? { status: query.status } : {}),
          ...(query.type ? { type: query.type } : {}),
        },
        query.q
          ? {
              OR: [
                { id: { in: matchedIds } },
                { body: { contains: query.q, mode: 'insensitive' } },
                { explanation: { contains: query.q, mode: 'insensitive' } },
                { options: { some: { body: { contains: query.q, mode: 'insensitive' } } } },
              ],
            }
          : {},
      ],
    };

    const [data, total] = await Promise.all([
      this.prisma.question.findMany({
        where,
        select: LIST_SELECT,
        orderBy: { id: 'desc' },
        ...skipTake(query),
      }),
      this.prisma.question.count({ where }),
    ]);
    return paginate(data, total, query);
  }

  async findOne(id: bigint) {
    const q = await this.prisma.question.findFirst({
      where: { id, deletedAt: null },
      include: DETAIL_INCLUDE,
    });
    if (!q) throw AppException.notFound('Question not found.');
    return q;
  }

  /** Chapter must belong to the subject and topic to the chapter. */
  private async assertTaxonomy(input: {
    subjectId: number;
    chapterId?: number | null;
    topicId?: number | null;
  }): Promise<void> {
    const subject = await this.prisma.subject.findUnique({ where: { id: input.subjectId } });
    if (!subject) throw AppException.badRequest(ERROR_CODES.VALIDATION_FAILED, 'Unknown subject.');

    if (input.topicId && !input.chapterId) {
      throw AppException.badRequest(
        ERROR_CODES.VALIDATION_FAILED,
        'A topic can only be set together with its chapter.',
      );
    }
    if (input.chapterId) {
      const chapter = await this.prisma.chapter.findUnique({ where: { id: input.chapterId } });
      if (!chapter || chapter.subjectId !== input.subjectId) {
        throw AppException.badRequest(
          ERROR_CODES.VALIDATION_FAILED,
          'That chapter does not belong to the chosen subject.',
        );
      }
    }
    if (input.topicId) {
      const topic = await this.prisma.topic.findUnique({ where: { id: input.topicId } });
      if (!topic || topic.chapterId !== input.chapterId) {
        throw AppException.badRequest(
          ERROR_CODES.VALIDATION_FAILED,
          'That topic does not belong to the chosen chapter.',
        );
      }
    }
  }

  /**
   * Staff may only write into subjects they are assigned to. ScopeGuard cannot
   * see this: on create the subject arrives in the body, not the URL.
   */
  private async assertWritableSubject(user: AuthenticatedUser, subjectId: number): Promise<void> {
    if (user.role === 'ADMIN') return;
    if (!(await this.scope.staffCanAccessSubject(BigInt(user.id), subjectId))) {
      throw AppException.forbidden();
    }
  }

  async create(user: AuthenticatedUser, input: CreateQuestionInput) {
    await this.assertWritableSubject(user, input.subjectId);
    await this.assertTaxonomy(input);

    return this.prisma.question.create({
      data: {
        subjectId: input.subjectId,
        chapterId: input.chapterId ?? null,
        topicId: input.topicId ?? null,
        type: input.type,
        difficulty: input.difficulty,
        body: input.body,
        imagePath: input.imagePath ?? null,
        explanation: input.explanation ?? null,
        defaultMarks: input.defaultMarks,
        defaultNegativeMarks: input.defaultNegativeMarks,
        // Always starts as a draft. Going live is a separate, permissioned act.
        status: 'DRAFT',
        createdById: BigInt(user.id),
        options: {
          create: input.options.map((o, i) => ({
            body: o.body,
            imagePath: o.imagePath ?? null,
            isCorrect: o.isCorrect,
            sortOrder: i,
          })),
        },
      },
      include: DETAIL_INCLUDE,
    });
  }

  async update(user: AuthenticatedUser, id: bigint, input: UpdateQuestionInput) {
    const existing = await this.findOne(id);
    // The route's scope check covered the current subject; moving a question
    // into another subject needs access to the destination as well.
    await this.assertWritableSubject(user, input.subjectId);
    await this.assertTaxonomy(input);

    // Editing a live question without approval rights sends it back to review,
    // so an unreviewed change can never reach students through a stale status.
    const canApprove = user.permissions.includes('question.approve');
    const status = existing.status === 'ACTIVE' && !canApprove ? 'DRAFT' : existing.status;

    return this.prisma.$transaction(async (tx) => {
      await tx.questionOption.deleteMany({ where: { questionId: id } });
      return tx.question.update({
        where: { id },
        data: {
          subjectId: input.subjectId,
          chapterId: input.chapterId ?? null,
          topicId: input.topicId ?? null,
          type: input.type,
          difficulty: input.difficulty,
          body: input.body,
          imagePath: input.imagePath ?? null,
          explanation: input.explanation ?? null,
          defaultMarks: input.defaultMarks,
          defaultNegativeMarks: input.defaultNegativeMarks,
          status,
          version: { increment: 1 },
          options: {
            create: input.options.map((o, i) => ({
              body: o.body,
              imagePath: o.imagePath ?? null,
              isCorrect: o.isCorrect,
              sortOrder: i,
            })),
          },
        },
        include: DETAIL_INCLUDE,
      });
    });
  }

  async remove(id: bigint): Promise<void> {
    await this.findOne(id);
    await this.prisma.question.update({ where: { id }, data: { deletedAt: new Date() } });
  }

  async duplicate(user: AuthenticatedUser, id: bigint) {
    const src = await this.findOne(id);
    return this.prisma.question.create({
      data: {
        subjectId: src.subjectId,
        chapterId: src.chapterId,
        topicId: src.topicId,
        type: src.type,
        difficulty: src.difficulty,
        body: src.body,
        imagePath: src.imagePath,
        explanation: src.explanation,
        defaultMarks: src.defaultMarks,
        defaultNegativeMarks: src.defaultNegativeMarks,
        status: 'DRAFT',
        createdById: BigInt(user.id),
        options: {
          create: src.options.map((o) => ({
            body: o.body,
            imagePath: o.imagePath,
            isCorrect: o.isCorrect,
            sortOrder: o.sortOrder,
          })),
        },
      },
      include: DETAIL_INCLUDE,
    });
  }

  /** DRAFT to ACTIVE, re-validating from the stored rows rather than trusting history. */
  async approve(user: AuthenticatedUser, id: bigint) {
    const q = await this.findOne(id);
    if (q.status === 'ACTIVE') return q;

    const problems = optionProblems(q.type as QuestionType, q.options);
    if (problems.length > 0) {
      throw AppException.badRequest(ERROR_CODES.VALIDATION_FAILED, problems.join(' '), {
        problems,
      });
    }

    return this.prisma.question.update({
      where: { id },
      data: { status: 'ACTIVE', reviewedById: BigInt(user.id) },
      include: DETAIL_INCLUDE,
    });
  }

  /** ACTIVE to RETIRED: out of new papers, but existing papers keep their snapshot. */
  async retire(user: AuthenticatedUser, id: bigint) {
    await this.findOne(id);
    return this.prisma.question.update({
      where: { id },
      data: { status: 'RETIRED', reviewedById: BigInt(user.id) },
      include: DETAIL_INCLUDE,
    });
  }

  /** Counts by subject, difficulty and status, limited to what the caller may see. */
  async stats(user: AuthenticatedUser) {
    const where: Prisma.QuestionWhereInput = {
      AND: [await this.subjectFilter(user), { deletedAt: null }],
    };

    const [bySubject, byDifficulty, byStatus, total] = await Promise.all([
      this.prisma.question.groupBy({ by: ['subjectId', 'status'], where, _count: { _all: true } }),
      this.prisma.question.groupBy({ by: ['difficulty'], where, _count: { _all: true } }),
      this.prisma.question.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.prisma.question.count({ where }),
    ]);

    return {
      total,
      byStatus: byStatus.map((r) => ({ status: r.status, count: r._count._all })),
      byDifficulty: byDifficulty.map((r) => ({ difficulty: r.difficulty, count: r._count._all })),
      bySubject: bySubject.map((r) => ({
        subjectId: r.subjectId,
        status: r.status,
        count: r._count._all,
      })),
    };
  }
}

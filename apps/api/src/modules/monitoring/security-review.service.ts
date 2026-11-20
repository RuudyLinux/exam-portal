import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  eventSource,
  type AuthenticatedUser,
  type ListEventsInput,
  type ReviewEventInput,
} from '@exam/shared';

import { AppException } from '../../common/errors/app-exception';
import { paginate, skipTake } from '../../common/pagination';
import { PrismaService } from '../../database/prisma.service';
import { ScopeService } from '../rbac/scope.service';

const SELECT = {
  id: true,
  type: true,
  severity: true,
  details: true,
  clientTs: true,
  serverTs: true,
  reviewedAt: true,
  reviewNote: true,
  reviewOutcome: true,
  sessionId: true,
  exam: { select: { id: true, name: true } },
  student: {
    select: {
      studentCode: true,
      batch: { select: { name: true } },
      user: { select: { fullName: true } },
    },
  },
  reviewedBy: { select: { fullName: true } },
} satisfies Prisma.SecurityEventSelect;

/**
 * The invigilator's review queue. An event is evidence, not a verdict: a review
 * records what a person decided about it (nothing to see, worth noting, or
 * escalated) and who decided it. Nothing here ends an exam or marks a student.
 */
@Injectable()
export class SecurityReviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
  ) {}

  /**
   * Staff see events for exams they created, and for students in batches they
   * supervise. A permission to view events never widens that (invariant 4).
   */
  private async visibility(user: AuthenticatedUser): Promise<Prisma.SecurityEventWhereInput> {
    if (user.role === 'ADMIN') return {};
    const batchIds = await this.scope.assignedBatchIds(BigInt(user.id));
    return {
      OR: [{ exam: { createdById: BigInt(user.id) } }, { student: { batchId: { in: batchIds } } }],
    };
  }

  async list(user: AuthenticatedUser, query: ListEventsInput) {
    const where: Prisma.SecurityEventWhereInput = {
      AND: [
        await this.visibility(user),
        query.examId ? { examId: BigInt(query.examId) } : {},
        query.severity ? { severity: query.severity } : {},
        query.type ? { type: query.type } : {},
        query.reviewed === 'true' ? { reviewedAt: { not: null } } : {},
        query.reviewed === 'false' ? { reviewedAt: null } : {},
        query.q
          ? {
              OR: [
                { student: { studentCode: { contains: query.q, mode: 'insensitive' } } },
                { student: { user: { fullName: { contains: query.q, mode: 'insensitive' } } } },
              ],
            }
          : {},
      ],
    };

    const [rows, total] = await Promise.all([
      this.prisma.securityEvent.findMany({
        where,
        select: SELECT,
        // Most serious and unreviewed first, then newest.
        orderBy: [{ severity: 'desc' }, { id: 'desc' }],
        ...skipTake(query),
      }),
      this.prisma.securityEvent.count({ where }),
    ]);

    return paginate(
      rows.map((r) => ({
        id: r.id.toString(),
        type: r.type,
        severity: r.severity,
        source: eventSource(r.type),
        details: r.details,
        clientTs: r.clientTs,
        serverTs: r.serverTs,
        sessionId: r.sessionId?.toString() ?? null,
        exam: r.exam ? { id: r.exam.id.toString(), name: r.exam.name } : null,
        student: r.student
          ? {
              code: r.student.studentCode,
              name: r.student.user.fullName,
              batch: r.student.batch?.name ?? null,
            }
          : null,
        review: r.reviewedAt
          ? {
              outcome: r.reviewOutcome,
              note: r.reviewNote,
              by: r.reviewedBy?.fullName ?? null,
              at: r.reviewedAt,
            }
          : null,
      })),
      total,
      query,
    );
  }

  async review(user: AuthenticatedUser, id: bigint, input: ReviewEventInput) {
    const visible = await this.prisma.securityEvent.findFirst({
      where: { AND: [{ id }, await this.visibility(user)] },
      select: { id: true },
    });
    // Not found and not yours look the same, so event ids cannot be probed.
    if (!visible) throw AppException.notFound('Event not found.');

    const updated = await this.prisma.securityEvent.update({
      where: { id },
      data: {
        reviewedById: BigInt(user.id),
        reviewedAt: new Date(),
        reviewOutcome: input.outcome,
        reviewNote: input.note,
      },
      select: { id: true, reviewOutcome: true, reviewNote: true, reviewedAt: true },
    });
    return {
      id: updated.id.toString(),
      outcome: updated.reviewOutcome,
      note: updated.reviewNote,
      at: updated.reviewedAt,
    };
  }
}

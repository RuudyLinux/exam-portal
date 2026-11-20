import { Injectable } from '@nestjs/common';
import type { ScopeKind } from '../../common/decorators';
import { PrismaService } from '../../database/prisma.service';

/**
 * Assignment and ownership scoping — the second half of authorization.
 *
 * Permissions say *what* a user may do; scope says *to which rows*. Both always
 * apply: a staff member granted `exam.monitor` still cannot see a batch they
 * are not assigned to (docs/03 §1).
 *
 * Admin is unscoped. Students are scoped to themselves, never by assignment.
 */
@Injectable()
export class ScopeService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Batch ids a staff member supervises. Public because list endpoints need it
   * to build a WHERE clause — ScopeGuard only covers routes with an id param,
   * and an unscoped list query would leak rows the guard never sees.
   */
  async assignedBatchIds(userId: bigint): Promise<number[]> {
    const rows = await this.prisma.staffBatchAssignment.findMany({
      where: { staff: { userId } },
      select: { batchId: true },
    });
    return rows.map((r) => r.batchId);
  }

  /** Subject ids a staff member teaches. */
  async assignedSubjectIds(userId: bigint): Promise<number[]> {
    const rows = await this.prisma.staffSubjectAssignment.findMany({
      where: { staff: { userId } },
      select: { subjectId: true },
    });
    return rows.map((r) => r.subjectId);
  }

  async staffCanAccessSubject(userId: bigint, subjectId: number): Promise<boolean> {
    return (await this.assignedSubjectIds(userId)).includes(subjectId);
  }

  async staffCanAccessBatch(userId: bigint, batchId: number): Promise<boolean> {
    return (await this.assignedBatchIds(userId)).includes(batchId);
  }

  /** A staff member reaches a student only through an assigned batch. */
  async staffCanAccessStudent(userId: bigint, studentId: bigint): Promise<boolean> {
    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
      select: { batchId: true },
    });
    if (!student?.batchId) return false;
    return this.staffCanAccessBatch(userId, student.batchId);
  }

  async staffCanAccessQuestion(userId: bigint, questionId: bigint): Promise<boolean> {
    const question = await this.prisma.question.findUnique({
      where: { id: questionId },
      select: { subjectId: true },
    });
    if (!question) return false;
    return this.staffCanAccessSubject(userId, question.subjectId);
  }

  /**
   * A staff member reaches an exam if they created it, or if it targets any
   * batch they supervise.
   */
  async staffCanAccessExam(userId: bigint, examId: bigint): Promise<boolean> {
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      select: { createdBy: { select: { id: true } } },
    });
    if (!exam) return false;
    if (exam.createdBy.id === userId) return true;

    const batchIds = await this.assignedBatchIds(userId);
    if (batchIds.length === 0) return false;

    const overlap = await this.prisma.examEligibleStudent.findFirst({
      where: { examId, student: { batchId: { in: batchIds } } },
      select: { studentId: true },
    });
    return overlap !== null;
  }

  /** Students own their sessions; staff reach one through its exam. */
  async canAccessSession(
    userId: bigint,
    role: 'ADMIN' | 'STAFF' | 'STUDENT',
    sessionId: bigint,
  ): Promise<boolean> {
    if (role === 'ADMIN') return true;

    const session = await this.prisma.examSession.findUnique({
      where: { id: sessionId },
      select: { examId: true, student: { select: { userId: true } } },
    });
    if (!session) return false;

    if (role === 'STUDENT') return session.student.userId === userId;
    return this.staffCanAccessExam(userId, session.examId);
  }

  /** Dispatch used by ScopeGuard. */
  async check(
    kind: ScopeKind,
    role: 'ADMIN' | 'STAFF' | 'STUDENT',
    userId: bigint,
    resourceId: string,
  ): Promise<boolean> {
    if (role === 'ADMIN') return true;

    switch (kind) {
      case 'session':
        return this.canAccessSession(userId, role, BigInt(resourceId));

      case 'student':
        if (role === 'STUDENT') {
          const self = await this.prisma.student.findUnique({
            where: { id: BigInt(resourceId) },
            select: { userId: true },
          });
          return self?.userId === userId;
        }
        return this.staffCanAccessStudent(userId, BigInt(resourceId));

      case 'subject':
        return role === 'STAFF' && this.staffCanAccessSubject(userId, Number(resourceId));

      case 'question':
        return role === 'STAFF' && this.staffCanAccessQuestion(userId, BigInt(resourceId));

      case 'batch':
        return role === 'STAFF' && this.staffCanAccessBatch(userId, Number(resourceId));

      case 'exam':
        return role === 'STAFF' && this.staffCanAccessExam(userId, BigInt(resourceId));
    }
  }
}

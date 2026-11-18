import { Injectable } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@prisma/client';
import {
  ERROR_CODES,
  type AuthenticatedUser,
  type CreateStudentInput,
  type ListStudentsInput,
  type UpdateStudentInput,
} from '@exam/shared';

import { PrismaService } from '../../database/prisma.service';
import { AppException } from '../../common/errors/app-exception';
import { PasswordService } from '../auth/password.service';
import { ScopeService } from '../rbac/scope.service';
import { paginate, skipTake } from '../../common/pagination';

type Tx = Prisma.TransactionClient | PrismaClient;

const STUDENT_SELECT = {
  id: true,
  studentCode: true,
  rollNo: true,
  admissionYear: true,
  class: { select: { id: true, name: true, academicYear: true } },
  batch: { select: { id: true, name: true } },
  user: {
    select: {
      id: true,
      username: true,
      email: true,
      fullName: true,
      phone: true,
      status: true,
      lastLoginAt: true,
      mustChangePassword: true,
    },
  },
} satisfies Prisma.StudentSelect;

@Injectable()
export class StudentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly scope: ScopeService,
  ) {}

  /**
   * Generates STU-<year>-<sequence>. The sequence is derived inside the same
   * transaction as the insert, and the caller retries on a unique violation —
   * two admins importing at once would otherwise mint the same code.
   */
  static async nextStudentCode(tx: Tx, year: number): Promise<string> {
    const prefix = `STU-${year}-`;
    const last = await tx.student.findFirst({
      where: { studentCode: { startsWith: prefix } },
      orderBy: { studentCode: 'desc' },
      select: { studentCode: true },
    });

    const lastSeq = last ? Number.parseInt(last.studentCode.slice(prefix.length), 10) : 0;
    const next = (Number.isNaN(lastSeq) ? 0 : lastSeq) + 1;
    return `${prefix}${String(next).padStart(4, '0')}`;
  }

  /** Username defaults to the generated student code, lowercased. */
  private static defaultUsername(studentCode: string): string {
    return studentCode.toLowerCase();
  }

  /** Staff see only their assigned batches; Admin sees everything. */
  private async batchFilter(user: AuthenticatedUser): Promise<Prisma.StudentWhereInput> {
    if (user.role === 'ADMIN') return {};
    const batchIds = await this.scope.assignedBatchIds(BigInt(user.id));
    // No assignments means no students, not all students.
    return { batchId: { in: batchIds } };
  }

  async list(user: AuthenticatedUser, query: ListStudentsInput) {
    const where: Prisma.StudentWhereInput = {
      ...(await this.batchFilter(user)),
      user: { deletedAt: null, ...(query.status ? { status: query.status } : {}) },
      ...(query.classId ? { classId: query.classId } : {}),
      ...(query.batchId ? { batchId: query.batchId } : {}),
      ...(query.q
        ? {
            OR: [
              { studentCode: { contains: query.q, mode: 'insensitive' } },
              { rollNo: { contains: query.q, mode: 'insensitive' } },
              { user: { fullName: { contains: query.q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    const [data, total] = await Promise.all([
      this.prisma.student.findMany({
        where,
        select: STUDENT_SELECT,
        orderBy: { studentCode: 'asc' },
        ...skipTake(query),
      }),
      this.prisma.student.count({ where }),
    ]);

    return paginate(data, total, query);
  }

  async findOne(id: bigint) {
    const student = await this.prisma.student.findUnique({
      where: { id },
      select: STUDENT_SELECT,
    });
    if (!student) throw AppException.notFound('Student not found.');
    return student;
  }

  /**
   * Creates the User and Student rows together. A User without its Student
   * profile would be able to log in with no examinations and no identity.
   */
  async create(
    input: CreateStudentInput,
    createdBy: bigint,
  ): Promise<{ student: unknown; temporaryPassword?: string }> {
    const year = input.admissionYear ?? new Date().getFullYear();
    const generated = input.password ? undefined : this.passwords.generateTemporary();
    const passwordHash = await this.passwords.hash(input.password ?? generated!);

    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const student = await this.prisma.$transaction(async (tx) => {
          const studentCode = await StudentsService.nextStudentCode(tx, year);
          const user = await tx.user.create({
            data: {
              username: input.username ?? StudentsService.defaultUsername(studentCode),
              email: input.email ?? null,
              phone: input.phone ?? null,
              fullName: input.fullName,
              role: 'STUDENT',
              passwordHash,
              // A password the admin can read must be changed before use.
              mustChangePassword: !input.password,
              createdById: createdBy,
            },
          });

          return tx.student.create({
            data: {
              userId: user.id,
              studentCode,
              rollNo: input.rollNo ?? null,
              classId: input.classId ?? null,
              batchId: input.batchId ?? null,
              admissionYear: year,
            },
            select: STUDENT_SELECT,
          });
        });

        return { student, temporaryPassword: generated };
      } catch (err) {
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2002' &&
          String(err.meta?.target ?? '').includes('student_code')
        ) {
          // Lost a race for the sequence; take the next one.
          continue;
        }
        throw StudentsService.translate(err);
      }
    }

    throw AppException.conflict(
      ERROR_CODES.CONFLICT,
      'Could not allocate a student ID. Please try again.',
    );
  }

  async update(id: bigint, input: UpdateStudentInput) {
    const student = await this.prisma.student.findUnique({
      where: { id },
      select: { userId: true },
    });
    if (!student) throw AppException.notFound('Student not found.');

    const { fullName, email, phone, status, ...profile } = input;

    try {
      // Two updates rather than a nested one: Prisma refuses scalar foreign
      // keys (classId, batchId) in the same payload as a nested relation write.
      return await this.prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: student.userId },
          data: {
            ...(fullName !== undefined ? { fullName } : {}),
            ...(email !== undefined ? { email } : {}),
            ...(phone !== undefined ? { phone } : {}),
            ...(status !== undefined ? { status } : {}),
          },
        });

        return tx.student.update({
          where: { id },
          data: {
            ...(profile.rollNo !== undefined ? { rollNo: profile.rollNo } : {}),
            ...(profile.classId !== undefined ? { classId: profile.classId } : {}),
            ...(profile.batchId !== undefined ? { batchId: profile.batchId } : {}),
            ...(profile.admissionYear !== undefined
              ? { admissionYear: profile.admissionYear }
              : {}),
          },
          select: STUDENT_SELECT,
        });
      });
    } catch (err) {
      throw StudentsService.translate(err);
    }
  }

  /**
   * Soft delete. A student with submitted examinations must remain resolvable:
   * results, papers and audit rows all point back at them.
   */
  async deactivate(id: bigint): Promise<void> {
    const student = await this.prisma.student.findUnique({
      where: { id },
      select: { userId: true },
    });
    if (!student) throw AppException.notFound('Student not found.');

    await this.prisma.user.update({
      where: { id: student.userId },
      data: { status: 'INACTIVE', deletedAt: new Date() },
    });
  }

  async resetPassword(id: bigint): Promise<{ temporaryPassword: string }> {
    const student = await this.prisma.student.findUnique({
      where: { id },
      select: { userId: true },
    });
    if (!student) throw AppException.notFound('Student not found.');

    const temporaryPassword = this.passwords.generateTemporary();
    await this.prisma.user.update({
      where: { id: student.userId },
      data: {
        passwordHash: await this.passwords.hash(temporaryPassword),
        mustChangePassword: true,
        failedAttempts: 0,
        lockedUntil: null,
      },
    });

    // Offline deployment: there is no reset email. The admin reads the password
    // out and the student must change it at first login (docs/01 §6, item 8).
    return { temporaryPassword };
  }

  private static translate(err: unknown): unknown {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const target = String(err.meta?.target ?? '');
      if (target.includes('username')) {
        return AppException.conflict(ERROR_CODES.CONFLICT, 'That username is already taken.');
      }
      if (target.includes('email')) {
        return AppException.conflict(ERROR_CODES.CONFLICT, 'That email is already registered.');
      }
      return AppException.conflict(ERROR_CODES.CONFLICT, 'That record already exists.');
    }
    return err;
  }
}

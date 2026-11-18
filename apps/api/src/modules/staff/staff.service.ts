import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ERROR_CODES,
  PERMISSION_BY_CODE,
  type CreateStaffInput,
  type PaginationInput,
  type StaffAssignmentsInput,
  type UpdateStaffInput,
} from '@exam/shared';

import { PrismaService } from '../../database/prisma.service';
import { AppException } from '../../common/errors/app-exception';
import { PasswordService } from '../auth/password.service';
import { paginate, skipTake } from '../../common/pagination';

const STAFF_SELECT = {
  id: true,
  employeeCode: true,
  department: true,
  designation: true,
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
  subjectAssignments: { select: { subject: { select: { id: true, name: true, code: true } } } },
  batchAssignments: {
    select: { batch: { select: { id: true, name: true, classId: true } } },
  },
} satisfies Prisma.StaffProfileSelect;

@Injectable()
export class StaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
  ) {}

  async list(query: PaginationInput) {
    const where: Prisma.StaffProfileWhereInput = {
      user: {
        deletedAt: null,
        ...(query.q ? { fullName: { contains: query.q, mode: 'insensitive' } } : {}),
      },
    };

    const [data, total] = await Promise.all([
      this.prisma.staffProfile.findMany({
        where,
        select: STAFF_SELECT,
        orderBy: { employeeCode: 'asc' },
        ...skipTake(query),
      }),
      this.prisma.staffProfile.count({ where }),
    ]);

    return paginate(data, total, query);
  }

  async findOne(id: bigint) {
    const staff = await this.prisma.staffProfile.findUnique({
      where: { id },
      select: STAFF_SELECT,
    });
    if (!staff) throw AppException.notFound('Staff member not found.');
    return staff;
  }

  async create(
    input: CreateStaffInput,
    createdBy: bigint,
  ): Promise<{ staff: unknown; temporaryPassword?: string }> {
    const generated = input.password ? undefined : this.passwords.generateTemporary();
    const passwordHash = await this.passwords.hash(input.password ?? generated!);

    try {
      const staff = await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            username: input.username,
            email: input.email ?? null,
            phone: input.phone ?? null,
            fullName: input.fullName,
            role: 'STAFF',
            passwordHash,
            mustChangePassword: !input.password,
            createdById: createdBy,
          },
        });

        return tx.staffProfile.create({
          data: {
            userId: user.id,
            employeeCode: input.employeeCode,
            department: input.department ?? null,
            designation: input.designation ?? null,
          },
          select: STAFF_SELECT,
        });
      });

      return { staff, temporaryPassword: generated };
    } catch (err) {
      throw StaffService.translate(err);
    }
  }

  async update(id: bigint, input: UpdateStaffInput) {
    const staff = await this.prisma.staffProfile.findUnique({
      where: { id },
      select: { userId: true },
    });
    if (!staff) throw AppException.notFound('Staff member not found.');

    const { fullName, email, phone, status, department, designation } = input;

    try {
      return await this.prisma.staffProfile.update({
        where: { id },
        data: {
          ...(department !== undefined ? { department } : {}),
          ...(designation !== undefined ? { designation } : {}),
          user: {
            update: {
              ...(fullName !== undefined ? { fullName } : {}),
              ...(email !== undefined ? { email } : {}),
              ...(phone !== undefined ? { phone } : {}),
              ...(status !== undefined ? { status } : {}),
            },
          },
        },
        select: STAFF_SELECT,
      });
    } catch (err) {
      throw StaffService.translate(err);
    }
  }

  async deactivate(id: bigint): Promise<void> {
    const staff = await this.prisma.staffProfile.findUnique({
      where: { id },
      select: { userId: true },
    });
    if (!staff) throw AppException.notFound('Staff member not found.');

    await this.prisma.user.update({
      where: { id: staff.userId },
      data: { status: 'INACTIVE', deletedAt: new Date() },
    });
  }

  async resetPassword(id: bigint): Promise<{ temporaryPassword: string }> {
    const staff = await this.prisma.staffProfile.findUnique({
      where: { id },
      select: { userId: true },
    });
    if (!staff) throw AppException.notFound('Staff member not found.');

    const temporaryPassword = this.passwords.generateTemporary();
    await this.prisma.user.update({
      where: { id: staff.userId },
      data: {
        passwordHash: await this.passwords.hash(temporaryPassword),
        mustChangePassword: true,
        failedAttempts: 0,
        lockedUntil: null,
      },
    });
    return { temporaryPassword };
  }

  /** Replaces the assignment sets wholesale — the UI sends the full picture. */
  async setAssignments(id: bigint, input: StaffAssignmentsInput) {
    const staff = await this.prisma.staffProfile.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!staff) throw AppException.notFound('Staff member not found.');

    await this.prisma.$transaction(async (tx) => {
      await tx.staffSubjectAssignment.deleteMany({ where: { staffId: id } });
      await tx.staffBatchAssignment.deleteMany({ where: { staffId: id } });

      if (input.subjectIds.length > 0) {
        await tx.staffSubjectAssignment.createMany({
          data: input.subjectIds.map((subjectId) => ({ staffId: id, subjectId })),
          skipDuplicates: true,
        });
      }
      if (input.batchIds.length > 0) {
        await tx.staffBatchAssignment.createMany({
          data: input.batchIds.map((batchId) => ({ staffId: id, batchId })),
          skipDuplicates: true,
        });
      }
    });

    return this.findOne(id);
  }

  async getPermissions(id: bigint): Promise<{ granted: string[] }> {
    const staff = await this.prisma.staffProfile.findUnique({
      where: { id },
      select: { userId: true },
    });
    if (!staff) throw AppException.notFound('Staff member not found.');

    const rows = await this.prisma.userPermission.findMany({
      where: { userId: staff.userId, granted: true },
      select: { permission: { select: { code: true } } },
    });

    return { granted: rows.map((r) => r.permission.code).sort() };
  }

  /**
   * Replaces the grant set. Codes that are not grantable to staff are rejected
   * rather than ignored, so an Admin cannot quietly fail to delegate something
   * and believe they succeeded.
   */
  async setPermissions(
    id: bigint,
    codes: string[],
    grantedBy: bigint,
  ): Promise<{ granted: string[] }> {
    const staff = await this.prisma.staffProfile.findUnique({
      where: { id },
      select: { userId: true },
    });
    if (!staff) throw AppException.notFound('Staff member not found.');

    const requested = [...new Set(codes)];
    const invalid = requested.filter((c) => {
      const def = PERMISSION_BY_CODE.get(c);
      return !def || !def.grantableToStaff || def.staffBaseline;
    });

    if (invalid.length > 0) {
      throw AppException.badRequest(
        ERROR_CODES.VALIDATION_FAILED,
        'Some permissions cannot be granted to staff.',
        { invalid },
      );
    }

    const permissions = await this.prisma.permission.findMany({
      where: { code: { in: requested } },
      select: { id: true, code: true },
    });

    await this.prisma.$transaction(async (tx) => {
      await tx.userPermission.deleteMany({ where: { userId: staff.userId } });
      if (permissions.length > 0) {
        await tx.userPermission.createMany({
          data: permissions.map((p) => ({
            userId: staff.userId,
            permissionId: p.id,
            granted: true,
            grantedById: grantedBy,
          })),
        });
      }
    });

    return { granted: permissions.map((p) => p.code).sort() };
  }

  private static translate(err: unknown): unknown {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const target = String(err.meta?.target ?? '');
      if (target.includes('username')) {
        return AppException.conflict(ERROR_CODES.CONFLICT, 'That username is already taken.');
      }
      if (target.includes('employee_code')) {
        return AppException.conflict(ERROR_CODES.CONFLICT, 'That employee code is already in use.');
      }
      if (target.includes('email')) {
        return AppException.conflict(ERROR_CODES.CONFLICT, 'That email is already registered.');
      }
    }
    return err;
  }
}

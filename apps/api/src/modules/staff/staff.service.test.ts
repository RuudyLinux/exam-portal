import { describe, it, expect } from 'vitest';
import type { PrismaService } from '../../database/prisma.service';
import type { PasswordService } from '../auth/password.service';
import { StaffService } from './staff.service';

/** Enough of Prisma to reach the grant validation. */
const prisma = {
  staffProfile: { findUnique: () => Promise.resolve({ userId: 1n }) },
  permission: { findMany: () => Promise.resolve([]) },
  $transaction: (fn: (tx: unknown) => unknown) =>
    Promise.resolve(
      fn({
        userPermission: {
          deleteMany: () => Promise.resolve({}),
          createMany: () => Promise.resolve({}),
        },
      }),
    ),
} as unknown as PrismaService;

const service = new StaffService(prisma, {} as PasswordService);

describe('staff permission grants', () => {
  it('rejects permissions that are admin-only', async () => {
    // Privilege escalation: an Admin must not be able to hand a staff member
    // the ability to create other staff or read audit logs (docs/03 §1).
    for (const code of [
      'staff.manage',
      'rbac.manage',
      'classes.manage',
      'exam.cancel',
      'exam.seb_config',
      'result.reevaluate',
      'result.adjust',
      'system.settings',
      'system.network',
      'system.backup',
      'audit.view',
    ]) {
      await expect(service.setPermissions(1n, [code], 9n)).rejects.toThrow(
        /cannot be granted to staff/,
      );
    }
  });

  it('rejects an unknown permission code rather than silently dropping it', async () => {
    await expect(service.setPermissions(1n, ['made.up'], 9n)).rejects.toThrow(
      /cannot be granted to staff/,
    );
  });

  it('rejects a baseline permission, which every staff member already holds', async () => {
    await expect(service.setPermissions(1n, ['question.view'], 9n)).rejects.toThrow();
  });

  it('accepts a grantable permission', async () => {
    await expect(service.setPermissions(1n, ['exam.create'], 9n)).resolves.toEqual({
      granted: [],
    });
  });

  it('rejects the whole request if any one code is invalid', async () => {
    // Partial application would leave the Admin believing a delegation
    // succeeded when half of it was discarded.
    await expect(service.setPermissions(1n, ['exam.create', 'audit.view'], 9n)).rejects.toThrow();
  });
});

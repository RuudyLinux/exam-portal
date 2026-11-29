import { Injectable } from '@nestjs/common';
import { PERMISSION_BY_CODE, type UserRole } from '@exam/shared';
import { PrismaService } from '../../database/prisma.service';

/**
 * Resolves a user's effective permission codes:
 *
 *     role baseline  ∪  explicit grants  −  explicit revokes
 *
 * Resolved per request rather than cached into the session, so that an Admin
 * revoking a staff permission takes effect on the staff member's very next
 * request instead of whenever their session happens to expire. It is one
 * indexed query; at lab scale the cost is irrelevant next to the correctness.
 */
@Injectable()
export class PermissionsService {
  constructor(private readonly prisma: PrismaService) {}

  async effectiveFor(userId: bigint, role: UserRole): Promise<string[]> {
    const [rolePerms, overrides] = await Promise.all([
      this.prisma.rolePermission.findMany({
        where: { role: { code: role } },
        select: { permission: { select: { code: true } } },
      }),
      this.prisma.userPermission.findMany({
        where: { userId },
        select: { granted: true, permission: { select: { code: true } } },
      }),
    ]);

    return PermissionsService.resolve(
      rolePerms.map((rp) => rp.permission.code),
      overrides.map((o) => ({ code: o.permission.code, granted: o.granted })),
      role,
    );
  }

  /**
   * Pure set resolution, extracted so it can be tested without a database.
   *
   * A staff grant of an admin-only code (e.g. `exam.publish`, `exam.cancel`) is
   * ignored even if a row for it exists: the grant screen never offers those
   * codes, so such a row is stale or tampered with, and must not confer power.
   */
  static resolve(
    baseline: readonly string[],
    overrides: readonly { code: string; granted: boolean }[],
    role?: UserRole,
  ): string[] {
    const effective = new Set(baseline);
    for (const o of overrides) {
      if (o.granted) {
        if (role === 'STAFF' && PERMISSION_BY_CODE.get(o.code)?.grantableToStaff !== true) continue;
        effective.add(o.code);
      } else {
        effective.delete(o.code);
      }
    }
    return [...effective].sort();
  }
}

import { Injectable } from '@nestjs/common';
import type { UserRole } from '@exam/shared';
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

    const effective = new Set(rolePerms.map((rp) => rp.permission.code));

    for (const o of overrides) {
      if (o.granted) effective.add(o.permission.code);
      else effective.delete(o.permission.code);
    }

    return [...effective].sort();
  }

  /** Pure set resolution, extracted so it can be tested without a database. */
  static resolve(
    baseline: readonly string[],
    overrides: readonly { code: string; granted: boolean }[],
  ): string[] {
    const effective = new Set(baseline);
    for (const o of overrides) {
      if (o.granted) effective.add(o.code);
      else effective.delete(o.code);
    }
    return [...effective].sort();
  }
}

import { PrismaClient, UserRole } from '@prisma/client';
import argon2 from 'argon2';
import { PERMISSIONS, ROLE_LABELS, USER_ROLES, basePermissionsForRole } from '@exam/shared';

const prisma = new PrismaClient();

const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19456, // 19 MiB — OWASP baseline
  timeCost: 2,
  parallelism: 1,
} as const;

async function seedRolesAndPermissions(): Promise<void> {
  for (const code of USER_ROLES) {
    await prisma.role.upsert({
      where: { code: code as UserRole },
      update: { label: ROLE_LABELS[code] },
      create: { code: code as UserRole, label: ROLE_LABELS[code] },
    });
  }

  for (const p of PERMISSIONS) {
    await prisma.permission.upsert({
      where: { code: p.code },
      update: { module: p.module, label: p.label, grantableToStaff: p.grantableToStaff },
      create: {
        code: p.code,
        module: p.module,
        label: p.label,
        grantableToStaff: p.grantableToStaff,
      },
    });
  }

  const permissionIdByCode = new Map(
    (await prisma.permission.findMany({ select: { id: true, code: true } })).map((p) => [
      p.code,
      p.id,
    ]),
  );

  for (const code of USER_ROLES) {
    const role = await prisma.role.findUniqueOrThrow({ where: { code: code as UserRole } });
    const wanted = basePermissionsForRole(code);

    // Replace wholesale: the catalog in @exam/shared is the source of truth, so a
    // permission removed there must disappear from the database too.
    await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
    await prisma.rolePermission.createMany({
      data: wanted
        .map((c) => permissionIdByCode.get(c))
        .filter((id): id is number => id !== undefined)
        .map((permissionId) => ({ roleId: role.id, permissionId })),
      skipDuplicates: true,
    });

    console.log(`  role ${code}: ${wanted.length} permission(s)`);
  }
}

const EXAMPLE_PASSWORD = 'ChangeMe!2026';

async function seedFirstAdmin(): Promise<void> {
  const username = process.env.SEED_ADMIN_USERNAME ?? 'admin';
  const password = process.env.SEED_ADMIN_PASSWORD ?? EXAMPLE_PASSWORD;
  // A production install must never start with the password printed in .env.example.
  if (process.env.NODE_ENV === 'production') {
    if (!process.env.SEED_ADMIN_PASSWORD || password === EXAMPLE_PASSWORD || password.length < 12) {
      throw new Error(
        'Set SEED_ADMIN_PASSWORD in .env to a temporary password of at least 12 characters ' +
          '(not the example value) before seeding a production install.',
      );
    }
  }
  const email = process.env.SEED_ADMIN_EMAIL || null;
  const fullName = process.env.SEED_ADMIN_NAME ?? 'System Administrator';

  const existing = await prisma.user.findUnique({ where: { username } });
  if (existing) {
    console.log(`  admin "${username}" already exists — left untouched`);
    return;
  }

  await prisma.user.create({
    data: {
      username,
      email,
      fullName,
      role: UserRole.ADMIN,
      passwordHash: await argon2.hash(password, ARGON2_OPTIONS),
      // Forced change on first login — the seeded password is in .env and in
      // the shell history of whoever installed this.
      mustChangePassword: true,
    },
  });

  console.log(`  admin "${username}" created (password change forced on first login)`);
}

async function main(): Promise<void> {
  console.log('Seeding…');
  await seedRolesAndPermissions();
  await seedFirstAdmin();
  console.log('Seed complete.');
}

main()
  .catch((err: unknown) => {
    console.error('Seed failed:', err);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());

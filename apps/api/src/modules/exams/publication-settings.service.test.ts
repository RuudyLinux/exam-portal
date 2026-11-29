import { describe, expect, it, vi } from 'vitest';
import type { AuthenticatedUser } from '@exam/shared';

import { PublicationSettingsService } from './publication-settings.service';

const admin = { id: '7', role: 'ADMIN' } as AuthenticatedUser;

function make(stored: unknown, activeAdmins = 2) {
  const prisma = {
    systemSetting: {
      findUnique: vi.fn().mockResolvedValue(stored === undefined ? null : { value: stored }),
      upsert: vi.fn().mockResolvedValue({}),
    },
    user: { count: vi.fn().mockResolvedValue(activeAdmins) },
  };
  return { prisma, svc: new PublicationSettingsService(prisma as never) };
}

describe('PublicationSettingsService', () => {
  it('defaults to off when nothing is stored', async () => {
    expect(await make(undefined).svc.get()).toEqual({ requireSecondAdmin: false });
  });

  it('falls back to off when the stored value is malformed', async () => {
    expect(await make({ requireSecondAdmin: 'yes' }).svc.get()).toEqual({
      requireSecondAdmin: false,
    });
  });

  it('reads a stored value', async () => {
    expect(await make({ requireSecondAdmin: true }).svc.get()).toEqual({
      requireSecondAdmin: true,
    });
  });

  it('turns it on when at least two active admins exist, recording who', async () => {
    const { prisma, svc } = make(undefined, 2);
    expect(await svc.set(admin, { requireSecondAdmin: true })).toEqual({
      requireSecondAdmin: true,
    });
    expect(prisma.user.count).toHaveBeenCalledWith({
      where: { role: 'ADMIN', status: 'ACTIVE', deletedAt: null },
    });
    expect(prisma.systemSetting.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ value: { requireSecondAdmin: true }, updatedById: 7n }),
      }),
    );
  });

  it('refuses to turn it on with only one active admin, so nobody is locked out', async () => {
    const { prisma, svc } = make(undefined, 1);
    await expect(svc.set(admin, { requireSecondAdmin: true })).rejects.toMatchObject({
      status: 409,
    });
    expect(prisma.systemSetting.upsert).not.toHaveBeenCalled();
  });

  it('always allows turning it off', async () => {
    const { prisma, svc } = make({ requireSecondAdmin: true }, 1);
    expect(await svc.set(admin, { requireSecondAdmin: false })).toEqual({
      requireSecondAdmin: false,
    });
    expect(prisma.user.count).not.toHaveBeenCalled();
  });
});

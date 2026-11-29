import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ERROR_CODES,
  publicationSettingsSchema,
  type AuthenticatedUser,
  type PublicationSettings,
} from '@exam/shared';

import { PrismaService } from '../../database/prisma.service';
import { AppException } from '../../common/errors/app-exception';

const KEY = 'exam.publication';
const DEFAULTS: PublicationSettings = { requireSecondAdmin: false };

/** The system-wide publication policy, stored in system_settings. */
@Injectable()
export class PublicationSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(): Promise<PublicationSettings> {
    const row = await this.prisma.systemSetting.findUnique({ where: { key: KEY } });
    const parsed = publicationSettingsSchema.safeParse(row?.value);
    // A missing or malformed value means the default, never an error that blocks publishing.
    return parsed.success ? parsed.data : DEFAULTS;
  }

  async set(user: AuthenticatedUser, input: PublicationSettings): Promise<PublicationSettings> {
    if (input.requireSecondAdmin) {
      const admins = await this.prisma.user.count({
        where: { role: 'ADMIN', status: 'ACTIVE', deletedAt: null },
      });
      if (admins < 2) {
        throw new AppException(
          ERROR_CODES.CONFLICT,
          'Add a second active administrator first. With only one, exams an administrator prepares could never be published.',
          HttpStatus.CONFLICT,
        );
      }
    }
    const value = { requireSecondAdmin: input.requireSecondAdmin };
    const updatedById = BigInt(user.id);
    await this.prisma.systemSetting.upsert({
      where: { key: KEY },
      create: { key: KEY, value, updatedById },
      update: { value, updatedById },
    });
    return value;
  }
}

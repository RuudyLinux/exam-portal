import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ERROR_CODES, type AuthenticatedUser, type UserRole, type UserStatus } from '@exam/shared';

import { PrismaService } from '../../database/prisma.service';
import { AppException } from '../../common/errors/app-exception';
import { PasswordService } from './password.service';
import { SessionService } from './session.service';
import { PermissionsService } from '../rbac/permissions.service';
import { SecurityEventsService } from '../security-events/security-events.service';

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;

export interface LoginContext {
  ip?: string;
  userAgent?: string;
}

export interface LoginResult {
  user: AuthenticatedUser;
  rawToken: string;
  csrfToken: string;
  expiresAt: Date;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly permissions: PermissionsService,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  /**
   * One generic failure for every rejection path: unknown username, wrong
   * password, wrong portal, deactivated account. Distinguishing them lets an
   * attacker enumerate valid accounts.
   */
  private static invalidCredentials(): AppException {
    return new AppException(
      ERROR_CODES.INVALID_CREDENTIALS,
      'Incorrect username or password.',
      HttpStatus.UNAUTHORIZED,
    );
  }

  async login(
    expectedRole: UserRole,
    username: string,
    password: string,
    ctx: LoginContext,
  ): Promise<LoginResult> {
    const user = await this.prisma.user.findUnique({ where: { username } });

    if (!user || user.deletedAt) {
      // Equalize timing against the "user exists" path.
      await this.passwords.burn(password);
      throw AuthService.invalidCredentials();
    }

    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      const minutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000);
      throw new AppException(
        ERROR_CODES.ACCOUNT_LOCKED,
        `Too many failed attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const passwordOk = await this.passwords.verify(user.passwordHash, password);

    if (!passwordOk) {
      await this.registerFailure(user.id, user.failedAttempts);
      throw AuthService.invalidCredentials();
    }

    // Correct password, wrong portal. Worth recording — it is either a confused
    // user or someone probing for an admin account.
    if (user.role !== expectedRole) {
      await this.securityEvents.record({
        type: 'ROLE_MISMATCH_LOGIN',
        severity: 'WARNING',
        details: {
          username: user.username,
          actualRole: user.role,
          attemptedPortal: expectedRole,
          ip: ctx.ip,
        },
      });
      await this.registerFailure(user.id, user.failedAttempts);
      throw AuthService.invalidCredentials();
    }

    if (user.status !== 'ACTIVE') {
      throw new AppException(
        ERROR_CODES.ACCOUNT_INACTIVE,
        'This account is not active. Contact your administrator.',
        HttpStatus.FORBIDDEN,
      );
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { failedAttempts: 0, lockedUntil: null, lastLoginAt: new Date() },
    });

    const { rawToken, csrfToken, expiresAt } = await this.sessions.create(user.id, {
      ip: ctx.ip,
      userAgent: ctx.userAgent,
    });

    const permissions = await this.permissions.effectiveFor(user.id, user.role as UserRole);

    return {
      rawToken,
      csrfToken,
      expiresAt,
      user: {
        id: user.id.toString(),
        username: user.username,
        email: user.email,
        fullName: user.fullName,
        role: user.role as UserRole,
        status: user.status as UserStatus,
        mustChangePassword: user.mustChangePassword,
        permissions,
      },
    };
  }

  private async registerFailure(userId: bigint, currentAttempts: number): Promise<void> {
    const attempts = currentAttempts + 1;
    const lock = attempts >= MAX_FAILED_ATTEMPTS;

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        failedAttempts: lock ? 0 : attempts,
        lockedUntil: lock ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000) : null,
      },
    });
  }

  async changePassword(
    userId: bigint,
    currentPassword: string,
    newPassword: string,
    keepSid?: string,
  ): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });

    if (!(await this.passwords.verify(user.passwordHash, currentPassword))) {
      throw new AppException(
        ERROR_CODES.INVALID_CREDENTIALS,
        'Your current password is incorrect.',
        HttpStatus.BAD_REQUEST,
      );
    }

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash: await this.passwords.hash(newPassword),
        mustChangePassword: false,
      },
    });

    // Every other device is signed out. A password change is usually a response
    // to a suspected compromise, so leaving old sessions alive defeats it. The
    // caller's own session survives, or a forced change would sign the user out
    // the moment they complied.
    const revoked = await this.sessions.revokeAllForUser(userId, keepSid);
    this.logger.log(`Password changed for user ${userId}; revoked ${revoked} session(s)`);
  }

  static readonly MAX_FAILED_ATTEMPTS = MAX_FAILED_ATTEMPTS;
  static readonly LOCKOUT_MINUTES = LOCKOUT_MINUTES;
}

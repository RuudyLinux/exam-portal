import { Inject, Injectable } from '@nestjs/common';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Response } from 'express';
import type { AuthenticatedUser, UserRole, UserStatus } from '@exam/shared';

import { PrismaService } from '../../database/prisma.service';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { PermissionsService } from '../rbac/permissions.service';

export const SESSION_COOKIE = 'exam_sid';
export const CSRF_COOKIE = 'exam_csrf';
export const CSRF_HEADER = 'x-csrf-token';

export interface ResolvedSession {
  sid: string;
  user: AuthenticatedUser;
}

@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /**
   * The cookie carries a raw 256-bit token; the database stores only its SHA-256.
   * A dump of auth_sessions therefore cannot be replayed as a live session.
   */
  private static digest(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
  }

  /**
   * CSRF token derived from the session id, so it is bound to the session
   * without needing a column: a token from another session will not verify.
   */
  private csrfFor(rawToken: string): string {
    return createHmac('sha256', this.env.SESSION_SECRET).update(rawToken).digest('base64url');
  }

  /** Public accessor for re-issuing the CSRF cookie on an existing session. */
  csrfTokenFor(rawToken: string): string {
    return this.csrfFor(rawToken);
  }

  async create(
    userId: bigint,
    meta: { ip?: string; userAgent?: string; isSeb?: boolean },
  ): Promise<{ rawToken: string; csrfToken: string; expiresAt: Date }> {
    const rawToken = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + this.env.SESSION_TTL_HOURS * 3600_000);

    await this.prisma.authSession.create({
      data: {
        sid: SessionService.digest(rawToken),
        userId,
        ipAddress: meta.ip?.slice(0, 45),
        userAgent: meta.userAgent?.slice(0, 512),
        isSeb: meta.isSeb ?? false,
        expiresAt,
      },
    });

    return { rawToken, csrfToken: this.csrfFor(rawToken), expiresAt };
  }

  /** Resolves a cookie token to a live session plus the user's effective permissions. */
  async resolve(rawToken: string): Promise<ResolvedSession | null> {
    const row = await this.prisma.authSession.findUnique({
      where: { sid: SessionService.digest(rawToken) },
      include: { user: true },
    });

    if (!row) return null;
    if (row.revokedAt) return null;
    if (row.expiresAt.getTime() <= Date.now()) return null;
    // A deactivated or suspended account loses access immediately, without
    // waiting for the session to expire.
    if (row.user.status !== 'ACTIVE' || row.user.deletedAt) return null;

    const permissions = await this.permissions.effectiveFor(row.user.id, row.user.role);

    return {
      sid: row.sid,
      user: {
        id: row.user.id.toString(),
        username: row.user.username,
        email: row.user.email,
        fullName: row.user.fullName,
        role: row.user.role as UserRole,
        status: row.user.status as UserStatus,
        mustChangePassword: row.user.mustChangePassword,
        permissions,
      },
    };
  }

  verifyCsrf(rawToken: string, presented: string | undefined): boolean {
    if (!presented) return false;
    const expected = Buffer.from(this.csrfFor(rawToken));
    const got = Buffer.from(presented);
    if (expected.length !== got.length) return false;
    return timingSafeEqual(expected, got);
  }

  async touch(sid: string): Promise<void> {
    await this.prisma.authSession.update({
      where: { sid },
      data: { lastSeenAt: new Date() },
    });
  }

  async revoke(sid: string): Promise<void> {
    await this.prisma.authSession.updateMany({
      where: { sid, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /**
   * Used when a student signs in a second time. The old session dies instantly —
   * this is why sessions are server-side rather than JWTs (docs/01 §1).
   */
  async revokeAllForUser(userId: bigint, exceptSid?: string): Promise<number> {
    const { count } = await this.prisma.authSession.updateMany({
      where: {
        userId,
        revokedAt: null,
        ...(exceptSid ? { sid: { not: exceptSid } } : {}),
      },
      data: { revokedAt: new Date() },
    });
    return count;
  }

  setCookies(res: Response, rawToken: string, csrfToken: string, expiresAt: Date): void {
    res.cookie(SESSION_COOKIE, rawToken, {
      httpOnly: true,
      sameSite: 'strict',
      secure: this.env.COOKIE_SECURE,
      signed: true,
      path: '/',
      expires: expiresAt,
    });
    // Readable by the SPA, which echoes it back in the X-CSRF-Token header.
    res.cookie(CSRF_COOKIE, csrfToken, {
      httpOnly: false,
      sameSite: 'strict',
      secure: this.env.COOKIE_SECURE,
      path: '/',
      expires: expiresAt,
    });
  }

  clearCookies(res: Response): void {
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.clearCookie(CSRF_COOKIE, { path: '/' });
  }
}

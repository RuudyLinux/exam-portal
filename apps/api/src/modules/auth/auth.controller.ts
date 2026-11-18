import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import {
  changePasswordSchema,
  loginSchema,
  type AuthenticatedUser,
  type ChangePasswordInput,
  type LoginInput,
  type UserRole,
} from '@exam/shared';

import { Audit, CurrentUser, Public } from '../../common/decorators';
import { AppException } from '../../common/errors/app-exception';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../../common/types/request';
import { AuthService } from './auth.service';
import { CSRF_COOKIE, SessionService } from './session.service';

/** Login is rate limited per IP: 5 attempts per minute (docs/03). */
const LOGIN_THROTTLE = { default: { limit: 5, ttl: 60_000 } };

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
  ) {}

  private async loginAs(
    role: UserRole,
    body: LoginInput,
    req: AuthenticatedRequest,
    res: Response,
  ): Promise<{ user: AuthenticatedUser }> {
    const result = await this.auth.login(role, body.username, body.password, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });

    this.sessions.setCookies(res, result.rawToken, result.csrfToken, result.expiresAt);
    return { user: result.user };
  }

  /*
   * Three separate endpoints rather than one with a role field. The portal a
   * request arrives at is itself a signal: a correct admin password submitted
   * at the student portal is recorded as a security event (docs/04 §3).
   */

  @Public()
  @Throttle(LOGIN_THROTTLE)
  @HttpCode(HttpStatus.OK)
  @Post('admin/login')
  adminLogin(
    @Body(new ZodValidationPipe(loginSchema)) body: LoginInput,
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.loginAs('ADMIN', body, req, res);
  }

  @Public()
  @Throttle(LOGIN_THROTTLE)
  @HttpCode(HttpStatus.OK)
  @Post('staff/login')
  staffLogin(
    @Body(new ZodValidationPipe(loginSchema)) body: LoginInput,
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.loginAs('STAFF', body, req, res);
  }

  @Public()
  @Throttle(LOGIN_THROTTLE)
  @HttpCode(HttpStatus.OK)
  @Post('student/login')
  studentLogin(
    @Body(new ZodValidationPipe(loginSchema)) body: LoginInput,
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.loginAs('STUDENT', body, req, res);
  }

  @Get('me')
  me(@CurrentUser() user: AuthenticatedUser): { user: AuthenticatedUser } {
    return { user };
  }

  /**
   * Re-issues the CSRF token for an existing session — needed after a page
   * reload where the readable cookie was dropped but the session cookie lives.
   */
  @Get('csrf')
  @Public()
  csrf(
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ): { csrf: string | null } {
    if (!req.sessionToken) return { csrf: null };

    const token = this.sessions.csrfTokenFor(req.sessionToken);
    res.cookie(CSRF_COOKIE, token, { httpOnly: false, sameSite: 'strict', path: '/' });
    return { csrf: token };
  }

  @HttpCode(HttpStatus.NO_CONTENT)
  @Audit('auth.logout', 'auth_session')
  @Post('logout')
  async logout(
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    if (req.sessionId) await this.sessions.revoke(req.sessionId);
    this.sessions.clearCookies(res);
  }

  @HttpCode(HttpStatus.NO_CONTENT)
  @Audit('auth.change_password', 'user')
  @Post('change-password')
  async changePassword(
    @Body(new ZodValidationPipe(changePasswordSchema)) body: ChangePasswordInput,
    @Req() req: AuthenticatedRequest,
  ): Promise<void> {
    if (!req.user) throw AppException.unauthenticated();
    await this.auth.changePassword(
      BigInt(req.user.id),
      body.currentPassword,
      body.newPassword,
      req.sessionId,
    );
  }
}

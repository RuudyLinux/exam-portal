import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ERROR_CODES } from '@exam/shared';
import { IS_PUBLIC_KEY } from '../decorators';
import { AppException } from '../errors/app-exception';
import type { AuthenticatedRequest } from '../types/request';

/** Routes still reachable while a password change is outstanding. */
const ALLOWED_PATHS = ['/api/v1/auth/me', '/api/v1/auth/change-password', '/api/v1/auth/logout'];

/**
 * A seeded or admin-reset account carries a password that was typed into a
 * terminal or handed over on paper. It must be changed before the account can
 * do anything else — including, for a student, starting an examination.
 */
@Injectable()
export class PasswordChangeGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    if (
      this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])
    )
      return true;

    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!req.user?.mustChangePassword) return true;

    const path = req.originalUrl.split('?')[0] ?? '';
    if (ALLOWED_PATHS.some((allowed) => path === allowed)) return true;

    throw new AppException(
      ERROR_CODES.PASSWORD_CHANGE_REQUIRED,
      'You must change your password before continuing.',
      HttpStatus.FORBIDDEN,
    );
  }
}

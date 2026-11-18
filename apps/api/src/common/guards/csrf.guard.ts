import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { ERROR_CODES } from '@exam/shared';
import { AppException } from '../errors/app-exception';
import { CSRF_HEADER, SessionService } from '../../modules/auth/session.service';
import type { AuthenticatedRequest } from '../types/request';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Double-submit CSRF check on every state-changing request.
 *
 * SameSite=Strict already blocks the common cross-site cases, but it is a
 * browser-side control: this is the server-side half, and it is what stops a
 * forged submit or force-submit from a page the student was lured to.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(private readonly sessions: SessionService) {}

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();

    if (SAFE_METHODS.has(req.method)) return true;
    // No session means nothing to forge against — login itself is protected by
    // rate limiting and credentials, not CSRF.
    if (!req.sessionToken) return true;

    const presented = req.headers[CSRF_HEADER] as string | undefined;
    if (!this.sessions.verifyCsrf(req.sessionToken, presented)) {
      throw new AppException(
        ERROR_CODES.CSRF_INVALID,
        'Your session could not be verified. Please reload the page and try again.',
        HttpStatus.FORBIDDEN,
      );
    }

    return true;
  }
}

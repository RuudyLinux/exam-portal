import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../decorators';
import { AppException } from '../errors/app-exception';
import { SESSION_COOKIE, SessionService } from '../../modules/auth/session.service';
import type { AuthenticatedRequest } from '../types/request';

/**
 * Guard 2 of the chain (docs/01 §2). Resolves the signed session cookie to a
 * user and their effective permissions, and attaches both to the request.
 *
 * Every later guard reads what this one attaches, so a route that is not
 * @Public can never reach a controller without an authenticated user.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();

    // Resolved even on public routes, so /auth/login can tell that a visitor
    // already has a live session.
    const rawToken = req.signedCookies?.[SESSION_COOKIE] as string | undefined;
    if (rawToken) {
      const resolved = await this.sessions.resolve(rawToken);
      if (resolved) {
        req.user = resolved.user;
        req.sessionId = resolved.sid;
        req.sessionToken = rawToken;
      }
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (isPublic) return true;

    if (!req.user) throw AppException.unauthenticated();
    return true;
  }
}

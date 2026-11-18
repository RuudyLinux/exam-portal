import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../decorators';
import { AppException } from '../errors/app-exception';
import type { AuthenticatedRequest } from '../types/request';

/**
 * Guard 2 of the chain (docs/01 §2). Resolves the session cookie to a user.
 *
 * Phase 0: structural only — rejects everything that is not @Public so the
 * ordering is exercised by tests. Phase 1 replaces the body with a real
 * auth_sessions lookup.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (isPublic) return true;

    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!req.user) {
      throw AppException.unauthenticated();
    }
    return true;
  }
}

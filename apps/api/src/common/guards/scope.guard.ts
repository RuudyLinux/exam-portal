import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY, SCOPE_KEY, type ScopeKind } from '../decorators';
import { AppException } from '../errors/app-exception';
import type { AuthenticatedRequest } from '../types/request';

interface ScopeMeta {
  kind: ScopeKind;
  param: string;
}

/**
 * Guard 5: ownership and assignment scoping.
 *
 * - STUDENT may only reach their own session/result/profile.
 * - STAFF may only reach subjects/batches/exams they are assigned to,
 *   regardless of which permissions an Admin granted them.
 * - ADMIN is unscoped.
 *
 * Phase 0: ADMIN passes, STUDENT/STAFF are denied on any scoped route so the
 * ordering is testable. Phase 1 adds the real assignment lookups.
 */
@Injectable()
export class ScopeGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    if (
      this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])
    )
      return true;

    const meta = this.reflector.getAllAndOverride<ScopeMeta>(SCOPE_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!meta) return true;

    const user = ctx.switchToHttp().getRequest<AuthenticatedRequest>().user;
    if (!user) throw AppException.unauthenticated();
    if (user.role === 'ADMIN') return true;

    throw AppException.forbidden();
  }
}

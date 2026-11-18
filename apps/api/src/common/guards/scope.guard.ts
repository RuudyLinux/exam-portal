import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY, SCOPE_KEY, type ScopeKind } from '../decorators';
import { AppException } from '../errors/app-exception';
import { ScopeService } from '../../modules/rbac/scope.service';
import type { AuthenticatedRequest } from '../types/request';

interface ScopeMeta {
  kind: ScopeKind;
  param: string;
}

/**
 * Guard 5: ownership and assignment scoping (docs/03 §1, invariants 2 and 4).
 *
 * Runs after PermissionsGuard, and can only ever narrow access — holding a
 * permission is necessary but never sufficient.
 */
@Injectable()
export class ScopeGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly scope: ScopeService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (
      this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])
    )
      return true;

    const meta = this.reflector.getAllAndOverride<ScopeMeta>(SCOPE_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!meta) return true;

    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = req.user;
    if (!user) throw AppException.unauthenticated();
    if (user.role === 'ADMIN') return true;

    const raw = (req.params as Record<string, string | undefined>)[meta.param];
    // A scoped route whose id is absent is a routing mistake. Fail closed
    // rather than silently skipping the check.
    if (!raw) throw AppException.forbidden();

    const allowed = await this.scope.check(meta.kind, user.role, BigInt(user.id), raw);
    if (!allowed) throw AppException.forbidden();

    return true;
  }
}

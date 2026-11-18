import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY, PERMISSIONS_KEY } from '../decorators';
import { AppException } from '../errors/app-exception';
import type { AuthenticatedRequest } from '../types/request';

/**
 * Guard 4: requires every declared permission code.
 *
 * `user.permissions` is already the effective set (role baseline ∪ grants −
 * revokes), computed by the auth layer. Holding a permission is necessary but
 * not sufficient — ScopeGuard still restricts staff to their assignments.
 */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    if (
      this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])
    )
      return true;

    const required = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    const user = ctx.switchToHttp().getRequest<AuthenticatedRequest>().user;
    if (!user) throw AppException.unauthenticated();

    const held = new Set(user.permissions);
    const missing = required.filter((code) => !held.has(code));
    if (missing.length > 0) {
      // The client is told it lacks access, not which permission is missing —
      // that is an information leak about the permission model.
      throw AppException.forbidden();
    }

    return true;
  }
}

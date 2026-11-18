import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { UserRole } from '@exam/shared';
import { IS_PUBLIC_KEY, ROLES_KEY } from '../decorators';
import { AppException } from '../errors/app-exception';
import type { AuthenticatedRequest } from '../types/request';

/** Guard 3: coarse role gate. Always paired with PermissionsGuard, never alone. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    if (
      this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])
    )
      return true;

    const required = this.reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    const user = ctx.switchToHttp().getRequest<AuthenticatedRequest>().user;
    if (!user) throw AppException.unauthenticated();
    if (!required.includes(user.role)) throw AppException.forbidden();

    return true;
  }
}

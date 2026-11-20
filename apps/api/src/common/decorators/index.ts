import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { UserRole } from '@exam/shared';
import type { AuthenticatedRequest } from '../types/request';

export const IS_PUBLIC_KEY = 'auth:public';
export const ROLES_KEY = 'auth:roles';
export const PERMISSIONS_KEY = 'auth:permissions';
export const SCOPE_KEY = 'auth:scope';
export const REQUIRE_SEB_KEY = 'auth:requireSeb';
export const AUDIT_KEY = 'audit:action';

/** Opts a route out of SessionGuard. Use sparingly — login, health, csrf. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);

/** Requires every listed permission code. Scope is still enforced separately. */
export const RequirePermission = (...codes: string[]) => SetMetadata(PERMISSIONS_KEY, codes);

export type ScopeKind = 'subject' | 'question' | 'batch' | 'exam' | 'session' | 'student';

/**
 * Declares what ScopeGuard must check for this route: which resource kind, and
 * which request parameter carries its id.
 */
export const Scope = (kind: ScopeKind, param = 'id') => SetMetadata(SCOPE_KEY, { kind, param });

/** Enforces Safe Exam Browser headers when the target exam has requireSeb. */
export const RequireSeb = () => SetMetadata(REQUIRE_SEB_KEY, true);

/** Names the action written to audit_logs by AuditInterceptor. */
export const Audit = (action: string, entityType: string) =>
  SetMetadata(AUDIT_KEY, { action, entityType });

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext) => {
  const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
  return req.user;
});

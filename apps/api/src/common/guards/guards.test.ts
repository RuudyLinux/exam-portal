import { describe, it, expect } from 'vitest';
import { Reflector } from '@nestjs/core';
import type { ExecutionContext, HttpException } from '@nestjs/common';
import type { AuthenticatedUser } from '@exam/shared';

import { SessionGuard } from './session.guard';
import { RolesGuard } from './roles.guard';
import { PermissionsGuard } from './permissions.guard';
import { ScopeGuard } from './scope.guard';
import { IS_PUBLIC_KEY, PERMISSIONS_KEY, ROLES_KEY, SCOPE_KEY } from '../decorators';

const user = (over: Partial<AuthenticatedUser> = {}): AuthenticatedUser => ({
  id: '1',
  username: 'u',
  email: null,
  fullName: 'U',
  role: 'STAFF',
  status: 'ACTIVE',
  mustChangePassword: false,
  permissions: [],
  ...over,
});

/** Minimal ExecutionContext double carrying a request and route metadata. */
function ctx(req: Record<string, unknown>, meta: Record<string, unknown> = {}): ExecutionContext {
  const handler = () => undefined;
  Object.entries(meta).forEach(([k, v]) => Reflect.defineMetadata(k, v, handler));
  return {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => handler,
    getClass: () => class {},
  } as unknown as ExecutionContext;
}

const reflector = new Reflector();

describe('SessionGuard', () => {
  const guard = new SessionGuard(reflector);

  it('lets a @Public route through unauthenticated', () => {
    expect(guard.canActivate(ctx({}, { [IS_PUBLIC_KEY]: true }))).toBe(true);
  });

  it('rejects an unauthenticated request to a protected route', () => {
    expect(() => guard.canActivate(ctx({}))).toThrow(/Authentication required/);
  });

  it('allows an authenticated request', () => {
    expect(guard.canActivate(ctx({ user: user() }))).toBe(true);
  });
});

describe('RolesGuard', () => {
  const guard = new RolesGuard(reflector);

  it('passes a route with no role requirement', () => {
    expect(guard.canActivate(ctx({ user: user() }))).toBe(true);
  });

  it('allows a matching role', () => {
    expect(
      guard.canActivate(ctx({ user: user({ role: 'ADMIN' }) }, { [ROLES_KEY]: ['ADMIN'] })),
    ).toBe(true);
  });

  it('rejects a student reaching an admin route', () => {
    expect(() =>
      guard.canActivate(ctx({ user: user({ role: 'STUDENT' }) }, { [ROLES_KEY]: ['ADMIN'] })),
    ).toThrow(/do not have access/);
  });

  it('rejects staff reaching an admin route', () => {
    expect(() =>
      guard.canActivate(ctx({ user: user({ role: 'STAFF' }) }, { [ROLES_KEY]: ['ADMIN'] })),
    ).toThrow(/do not have access/);
  });
});

describe('PermissionsGuard', () => {
  const guard = new PermissionsGuard(reflector);

  it('allows when every required permission is held', () => {
    const u = user({ permissions: ['exam.create', 'exam.publish'] });
    expect(
      guard.canActivate(ctx({ user: u }, { [PERMISSIONS_KEY]: ['exam.create', 'exam.publish'] })),
    ).toBe(true);
  });

  it('rejects when one of several is missing', () => {
    const u = user({ permissions: ['exam.create'] });
    expect(() =>
      guard.canActivate(ctx({ user: u }, { [PERMISSIONS_KEY]: ['exam.create', 'exam.publish'] })),
    ).toThrow();
  });

  it('rejects a user holding no permissions at all', () => {
    expect(() =>
      guard.canActivate(ctx({ user: user() }, { [PERMISSIONS_KEY]: ['question.create'] })),
    ).toThrow();
  });

  it('does not leak which permission was missing', () => {
    try {
      guard.canActivate(ctx({ user: user() }, { [PERMISSIONS_KEY]: ['system.backup'] }));
      expect.unreachable('should have thrown');
    } catch (err) {
      // The whole serialized body is checked, not just the message — naming the
      // missing code would expose the permission model to an unauthorized caller.
      const body = JSON.stringify((err as HttpException).getResponse());
      expect(body).not.toContain('system.backup');
      expect((err as Error).message).not.toContain('system.backup');
    }
  });
});

describe('ScopeGuard', () => {
  const guard = new ScopeGuard(reflector);

  it('ignores routes with no scope declared', () => {
    expect(guard.canActivate(ctx({ user: user() }))).toBe(true);
  });

  it('leaves Admin unscoped', () => {
    expect(
      guard.canActivate(
        ctx({ user: user({ role: 'ADMIN' }) }, { [SCOPE_KEY]: { kind: 'batch', param: 'id' } }),
      ),
    ).toBe(true);
  });

  it('denies staff on a scoped route until assignments are implemented', () => {
    expect(() =>
      guard.canActivate(
        ctx({ user: user({ role: 'STAFF' }) }, { [SCOPE_KEY]: { kind: 'batch', param: 'id' } }),
      ),
    ).toThrow();
  });
});

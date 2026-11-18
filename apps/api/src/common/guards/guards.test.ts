import { describe, it, expect } from 'vitest';
import { Reflector } from '@nestjs/core';
import type { ExecutionContext, HttpException } from '@nestjs/common';
import type { AuthenticatedUser } from '@exam/shared';

import { SessionGuard } from './session.guard';
import { RolesGuard } from './roles.guard';
import { PermissionsGuard } from './permissions.guard';
import { ScopeGuard } from './scope.guard';
import { IS_PUBLIC_KEY, PERMISSIONS_KEY, ROLES_KEY, SCOPE_KEY } from '../decorators';
import { SESSION_COOKIE, type SessionService } from '../../modules/auth/session.service';
import type { ScopeService } from '../../modules/rbac/scope.service';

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
  /** Resolves exactly one token; anything else is an unknown/revoked session. */
  const sessions = {
    resolve: (token: string) =>
      Promise.resolve(token === 'good' ? { sid: 'hashed', user: user() } : null),
  } as unknown as SessionService;

  const guard = new SessionGuard(reflector, sessions);

  it('lets a @Public route through unauthenticated', async () => {
    await expect(guard.canActivate(ctx({}, { [IS_PUBLIC_KEY]: true }))).resolves.toBe(true);
  });

  it('rejects an unauthenticated request to a protected route', async () => {
    await expect(guard.canActivate(ctx({}))).rejects.toThrow(/Authentication required/);
  });

  it('attaches the user and session id from a valid cookie', async () => {
    const req: Record<string, unknown> = { signedCookies: { [SESSION_COOKIE]: 'good' } };
    await expect(guard.canActivate(ctx(req))).resolves.toBe(true);
    expect((req.user as AuthenticatedUser).username).toBe('u');
    expect(req.sessionId).toBe('hashed');
    expect(req.sessionToken).toBe('good');
  });

  it('rejects a revoked or expired cookie as if it were absent', async () => {
    const req = { signedCookies: { [SESSION_COOKIE]: 'revoked' } };
    await expect(guard.canActivate(ctx(req))).rejects.toThrow(/Authentication required/);
  });

  it('resolves the session even on a public route, so login sees an existing one', async () => {
    const req: Record<string, unknown> = { signedCookies: { [SESSION_COOKIE]: 'good' } };
    await guard.canActivate(ctx(req, { [IS_PUBLIC_KEY]: true }));
    expect(req.user).toBeDefined();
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
  /** Staff are assigned batch 7 and nothing else. */
  const scope = {
    check: (_kind: string, _role: string, _userId: bigint, resourceId: string) =>
      Promise.resolve(resourceId === '7'),
  } as unknown as ScopeService;

  const guard = new ScopeGuard(reflector, scope);
  const batchScope = { [SCOPE_KEY]: { kind: 'batch', param: 'id' } };

  it('ignores routes with no scope declared', async () => {
    await expect(guard.canActivate(ctx({ user: user() }))).resolves.toBe(true);
  });

  it('leaves Admin unscoped, without consulting assignments', async () => {
    await expect(
      guard.canActivate(ctx({ user: user({ role: 'ADMIN' }), params: { id: '99' } }, batchScope)),
    ).resolves.toBe(true);
  });

  it('allows staff on a batch they are assigned to', async () => {
    await expect(
      guard.canActivate(ctx({ user: user({ role: 'STAFF' }), params: { id: '7' } }, batchScope)),
    ).resolves.toBe(true);
  });

  it('denies staff on a batch they are not assigned to', async () => {
    await expect(
      guard.canActivate(ctx({ user: user({ role: 'STAFF' }), params: { id: '8' } }, batchScope)),
    ).rejects.toThrow();
  });

  it('fails closed when the scoped route has no id parameter', async () => {
    await expect(
      guard.canActivate(ctx({ user: user({ role: 'STAFF' }), params: {} }, batchScope)),
    ).rejects.toThrow();
  });

  it('denies a student reaching another student via a scoped route', async () => {
    await expect(
      guard.canActivate(
        ctx(
          { user: user({ role: 'STUDENT' }), params: { id: '8' } },
          { [SCOPE_KEY]: { kind: 'student', param: 'id' } },
        ),
      ),
    ).rejects.toThrow();
  });
});

import { describe, it, expect } from 'vitest';
import { Reflector } from '@nestjs/core';
import type { ExecutionContext } from '@nestjs/common';
import type { AuthenticatedUser } from '@exam/shared';

import { PasswordChangeGuard } from './password-change.guard';
import { IS_PUBLIC_KEY } from '../decorators';

const user = (mustChange: boolean): AuthenticatedUser => ({
  id: '1',
  username: 'u',
  email: null,
  fullName: 'U',
  role: 'STUDENT',
  status: 'ACTIVE',
  mustChangePassword: mustChange,
  permissions: [],
});

function ctx(req: Record<string, unknown>, meta: Record<string, unknown> = {}): ExecutionContext {
  const handler = () => undefined;
  Object.entries(meta).forEach(([k, v]) => Reflect.defineMetadata(k, v, handler));
  return {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => handler,
    getClass: () => class {},
  } as unknown as ExecutionContext;
}

const guard = new PasswordChangeGuard(new Reflector());

describe('PasswordChangeGuard', () => {
  it('allows a user with no outstanding change', () => {
    expect(guard.canActivate(ctx({ user: user(false), originalUrl: '/api/v1/exams' }))).toBe(true);
  });

  it('blocks a flagged user from the rest of the API', () => {
    expect(() =>
      guard.canActivate(ctx({ user: user(true), originalUrl: '/api/v1/exams' })),
    ).toThrow(/must change your password/);
  });

  it('blocks a flagged student from starting an examination', () => {
    // The seeded or reset password may have been handed over on paper; it must
    // not be usable to sit an exam.
    expect(() =>
      guard.canActivate(ctx({ user: user(true), originalUrl: '/api/v1/exam-session/start' })),
    ).toThrow();
  });

  it('allows the change-password route itself', () => {
    expect(
      guard.canActivate(ctx({ user: user(true), originalUrl: '/api/v1/auth/change-password' })),
    ).toBe(true);
  });

  it('allows /auth/me and /auth/logout so the client can render the prompt', () => {
    expect(guard.canActivate(ctx({ user: user(true), originalUrl: '/api/v1/auth/me' }))).toBe(true);
    expect(guard.canActivate(ctx({ user: user(true), originalUrl: '/api/v1/auth/logout' }))).toBe(
      true,
    );
  });

  it('ignores the query string when matching the allow-list', () => {
    expect(guard.canActivate(ctx({ user: user(true), originalUrl: '/api/v1/auth/me?x=1' }))).toBe(
      true,
    );
  });

  it('does not allow a path that merely starts with an allowed one', () => {
    expect(() =>
      guard.canActivate(ctx({ user: user(true), originalUrl: '/api/v1/auth/me-not-really' })),
    ).toThrow();
  });

  it('skips public routes', () => {
    expect(
      guard.canActivate(
        ctx({ user: user(true), originalUrl: '/api/v1/x' }, { [IS_PUBLIC_KEY]: true }),
      ),
    ).toBe(true);
  });
});

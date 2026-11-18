import { describe, it, expect } from 'vitest';
import type { ExecutionContext } from '@nestjs/common';
import { CsrfGuard } from './csrf.guard';
import { CSRF_HEADER, type SessionService } from '../../modules/auth/session.service';

/** Accepts only the token "valid" for the session token "tok". */
const sessions = {
  verifyCsrf: (rawToken: string, presented?: string) => rawToken === 'tok' && presented === 'valid',
} as unknown as SessionService;

const guard = new CsrfGuard(sessions);

function ctx(req: Record<string, unknown>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ headers: {}, ...req }) }),
  } as unknown as ExecutionContext;
}

describe('CsrfGuard', () => {
  it('skips safe methods', () => {
    expect(guard.canActivate(ctx({ method: 'GET', sessionToken: 'tok' }))).toBe(true);
    expect(guard.canActivate(ctx({ method: 'HEAD', sessionToken: 'tok' }))).toBe(true);
  });

  it('skips requests with no session — login is protected by credentials, not CSRF', () => {
    expect(guard.canActivate(ctx({ method: 'POST' }))).toBe(true);
  });

  it('accepts a matching token on a mutating request', () => {
    expect(
      guard.canActivate(
        ctx({ method: 'POST', sessionToken: 'tok', headers: { [CSRF_HEADER]: 'valid' } }),
      ),
    ).toBe(true);
  });

  it('rejects a missing token', () => {
    expect(() => guard.canActivate(ctx({ method: 'POST', sessionToken: 'tok' }))).toThrow(
      /could not be verified/,
    );
  });

  it('rejects a token belonging to a different session', () => {
    expect(() =>
      guard.canActivate(
        ctx({ method: 'POST', sessionToken: 'tok', headers: { [CSRF_HEADER]: 'someone-elses' } }),
      ),
    ).toThrow();
  });

  it('protects DELETE and PATCH as well as POST', () => {
    for (const method of ['DELETE', 'PATCH', 'PUT']) {
      expect(() => guard.canActivate(ctx({ method, sessionToken: 'tok' }))).toThrow();
    }
  });
});

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Test, type TestingModule } from '@nestjs/testing';
import { APP_GUARD } from '@nestjs/core';

import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { SessionService } from '../src/modules/auth/session.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { PermissionsService } from '../src/modules/rbac/permissions.service';
import { ScopeService } from '../src/modules/rbac/scope.service';
import { SessionGuard } from '../src/common/guards/session.guard';
import { CsrfGuard } from '../src/common/guards/csrf.guard';
import { PasswordChangeGuard } from '../src/common/guards/password-change.guard';
import { RolesGuard } from '../src/common/guards/roles.guard';
import { PermissionsGuard } from '../src/common/guards/permissions.guard';
import { ScopeGuard } from '../src/common/guards/scope.guard';
import { SebGuard } from '../src/common/guards/seb.guard';

/**
 * Compiles the real module graph with the database stubbed out.
 *
 * This is what catches a guard whose dependency is not exported from a global
 * module, or a provider registered in the wrong place — failures that would
 * otherwise only appear when the server is started against a live database.
 */
describe('AppModule wiring', () => {
  let moduleRef: TestingModule;

  beforeAll(async () => {
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://u:p@localhost:5432/test',
      SESSION_SECRET: 'x'.repeat(64),
    });

    moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({ $connect: () => Promise.resolve(), $disconnect: () => Promise.resolve() })
      .compile();
  });

  afterAll(async () => {
    await moduleRef?.close();
  });

  it('compiles without unresolved dependencies', () => {
    expect(moduleRef).toBeDefined();
  });

  it('initializes as a real application', async () => {
    const app = moduleRef.createNestApplication();
    await app.init();
    await app.close();
  });

  it('registers the guards in the documented order', () => {
    // Nest applies APP_GUARD providers in registration order, so this ordering
    // is load-bearing: CSRF needs the session token that SessionGuard attaches,
    // and every authorization guard needs the user (docs/01 §2). Read from the
    // module metadata, since APP_GUARD entries are bound to the HTTP app rather
    // than exposed as retrievable providers.
    const providers = Reflect.getMetadata('providers', AppModule) as {
      provide?: unknown;
      useClass?: { name: string };
    }[];

    const guardNames = providers
      .filter((p) => p.provide === APP_GUARD)
      .map((p) => p.useClass?.name);

    expect(guardNames).toEqual([
      'AppThrottlerGuard',
      'SessionGuard',
      'CsrfGuard',
      'PasswordChangeGuard',
      'RolesGuard',
      'PermissionsGuard',
      'ScopeGuard',
      'SebGuard',
    ]);
  });

  it('includes every authorization guard in the chain', () => {
    const providers = Reflect.getMetadata('providers', AppModule) as {
      provide?: unknown;
      useClass?: unknown;
    }[];
    const registered = new Set(providers.map((p) => p.useClass));

    for (const Guard of [
      SessionGuard,
      CsrfGuard,
      PasswordChangeGuard,
      RolesGuard,
      PermissionsGuard,
      ScopeGuard,
      SebGuard,
    ]) {
      expect(registered.has(Guard)).toBe(true);
    }
  });

  it('resolves the auth and RBAC services', () => {
    expect(moduleRef.get(AuthService, { strict: false })).toBeInstanceOf(AuthService);
    expect(moduleRef.get(SessionService, { strict: false })).toBeInstanceOf(SessionService);
    expect(moduleRef.get(PermissionsService, { strict: false })).toBeInstanceOf(PermissionsService);
    expect(moduleRef.get(ScopeService, { strict: false })).toBeInstanceOf(ScopeService);
  });
});

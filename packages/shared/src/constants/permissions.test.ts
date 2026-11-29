import { describe, it, expect } from 'vitest';
import {
  PERMISSIONS,
  PERMISSION_CODES,
  basePermissionsForRole,
  staffGrantablePermissions,
} from './permissions.js';

describe('permission catalog', () => {
  it('has no duplicate codes', () => {
    expect(new Set(PERMISSION_CODES).size).toBe(PERMISSION_CODES.length);
  });

  it('uses module.action codes throughout', () => {
    for (const p of PERMISSIONS) {
      expect(p.code).toMatch(/^[a-z_]+\.[a-z_]+$/);
    }
  });

  it('gives Admin every permission', () => {
    expect(basePermissionsForRole('ADMIN')).toHaveLength(PERMISSION_CODES.length);
  });

  it('gives Student none', () => {
    expect(basePermissionsForRole('STUDENT')).toHaveLength(0);
  });

  it('keeps admin-only permissions off the staff grant screen', () => {
    const grantable = staffGrantablePermissions().map((p) => p.code);
    // These must never be delegable to staff — see docs/03 "Staff Restrictions".
    for (const code of [
      'staff.manage',
      'rbac.manage',
      'classes.manage',
      'exam.cancel',
      'exam.publish',
      'exam.seb_config',
      'result.reevaluate',
      'result.adjust',
      'system.settings',
      'system.network',
      'system.backup',
      'audit.view',
    ]) {
      expect(grantable).not.toContain(code);
    }
  });

  it('never puts a non-grantable permission in the staff baseline', () => {
    for (const p of PERMISSIONS) {
      if (p.staffBaseline) expect(p.grantableToStaff).toBe(true);
    }
  });

  it('keeps baseline and grantable sets disjoint', () => {
    const baseline = new Set(basePermissionsForRole('STAFF'));
    for (const p of staffGrantablePermissions()) {
      expect(baseline.has(p.code)).toBe(false);
    }
  });
});

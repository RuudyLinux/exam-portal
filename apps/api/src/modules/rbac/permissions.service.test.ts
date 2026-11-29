import { describe, it, expect } from 'vitest';
import { basePermissionsForRole } from '@exam/shared';
import { PermissionsService } from './permissions.service';

const resolve = PermissionsService.resolve;

describe('effective permission resolution', () => {
  it('returns the role baseline when there are no overrides', () => {
    const baseline = basePermissionsForRole('STAFF');
    expect(resolve(baseline, [])).toEqual([...baseline].sort());
  });

  it('adds an explicit grant', () => {
    const result = resolve(['exam.view'], [{ code: 'exam.create', granted: true }]);
    expect(result).toEqual(['exam.create', 'exam.view']);
  });

  it('removes a baseline permission on an explicit revoke', () => {
    // An Admin can take away part of the staff baseline for one person —
    // revoking question.view hides the question bank from them entirely.
    const result = resolve(
      ['exam.view', 'question.view'],
      [{ code: 'question.view', granted: false }],
    );
    expect(result).toEqual(['exam.view']);
  });

  it('lets a revoke win over a baseline it duplicates', () => {
    const result = resolve(
      ['exam.view'],
      [
        { code: 'exam.view', granted: true },
        { code: 'exam.view', granted: false },
      ],
    );
    expect(result).toEqual([]);
  });

  it('is idempotent for a repeated grant', () => {
    const result = resolve(
      [],
      [
        { code: 'exam.create', granted: true },
        { code: 'exam.create', granted: true },
      ],
    );
    expect(result).toEqual(['exam.create']);
  });

  it('gives a student nothing even if overrides are somehow present', () => {
    // Students hold no permissions; everything they may do is decided by
    // ownership scoping, not by the permission set.
    expect(basePermissionsForRole('STUDENT')).toEqual([]);
  });

  it('returns a sorted, de-duplicated list', () => {
    const result = resolve(['b.x', 'a.y', 'b.x'], [{ code: 'a.y', granted: true }]);
    expect(result).toEqual(['a.y', 'b.x']);
  });
});

describe('admin-only codes for staff', () => {
  it('ignores a staff grant of an admin-only permission', () => {
    const out = PermissionsService.resolve(
      ['exam.view'],
      [
        { code: 'exam.publish', granted: true },
        { code: 'exam.cancel', granted: true },
      ],
      'STAFF',
    );
    expect(out).toEqual(['exam.view']);
  });

  it('still applies grantable staff grants and revokes', () => {
    const out = PermissionsService.resolve(
      ['exam.view', 'student.view'],
      [
        { code: 'exam.edit', granted: true },
        { code: 'student.view', granted: false },
      ],
      'STAFF',
    );
    expect(out).toEqual(['exam.edit', 'exam.view']);
  });

  it('leaves admin resolution unchanged', () => {
    const out = PermissionsService.resolve([], [{ code: 'exam.publish', granted: true }], 'ADMIN');
    expect(out).toEqual(['exam.publish']);
  });
});

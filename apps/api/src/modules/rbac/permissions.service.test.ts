import { describe, expect, it } from 'vitest';
import { PermissionsService } from './permissions.service';

describe('PermissionsService.resolve', () => {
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

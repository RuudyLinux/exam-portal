import { describe, expect, it } from 'vitest';
import { EXAM_STATUSES, SUBMISSION_OUTCOMES } from '../constants/exam.js';
import { ERROR_CODES } from '../constants/errors.js';
import { staffGrantablePermissions, PERMISSION_BY_CODE } from '../constants/permissions.js';
import { rejectExamSchema, returnExamSchema } from './exam.schema.js';

describe('publication handoff constants', () => {
  it('adds the two pre-publication statuses', () => {
    expect(EXAM_STATUSES).toContain('READY_FOR_PUBLICATION');
    expect(EXAM_STATUSES).toContain('REJECTED');
  });

  it('lists every submission outcome', () => {
    expect([...SUBMISSION_OUTCOMES]).toEqual([
      'PENDING',
      'PUBLISHED',
      'RETURNED',
      'REJECTED',
      'INVALIDATED',
    ]);
  });

  it('has a stale-submission error code', () => {
    expect(ERROR_CODES.SUBMISSION_STALE).toBe('SUBMISSION_STALE');
  });

  it('makes exam.publish admin-only', () => {
    expect(PERMISSION_BY_CODE.get('exam.publish')?.grantableToStaff).toBe(false);
    expect(staffGrantablePermissions().map((p) => p.code)).not.toContain('exam.publish');
  });
});

describe('return and reject bodies', () => {
  it.each([
    ['return', returnExamSchema, 'feedback'],
    ['reject', rejectExamSchema, 'reason'],
  ] as const)('%s needs at least 10 real characters', (_, schema, key) => {
    expect(schema.safeParse({ [key]: '          ' }).success).toBe(false);
    expect(schema.safeParse({ [key]: '   short   ' }).success).toBe(false);
    expect(schema.safeParse({ [key]: 'x'.repeat(2001) }).success).toBe(false);
    const ok = schema.safeParse({ [key]: '  Fix chapter 3 marks  ' });
    expect(ok.success).toBe(true);
    expect(ok.success && (ok.data as Record<string, string>)[key]).toBe('Fix chapter 3 marks');
  });
});

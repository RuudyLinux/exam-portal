import { describe, it, expect } from 'vitest';
import type { Prisma } from '@prisma/client';
import { StudentsService } from './students.service';

/** Minimal transaction double returning one "latest" student code. */
function tx(latest: string | null): Prisma.TransactionClient {
  return {
    student: {
      findFirst: () => Promise.resolve(latest === null ? null : { studentCode: latest }),
    },
  } as unknown as Prisma.TransactionClient;
}

describe('student code generation', () => {
  it('starts at 0001 for a fresh year', async () => {
    expect(await StudentsService.nextStudentCode(tx(null), 2026)).toBe('STU-2026-0001');
  });

  it('increments the latest code', async () => {
    expect(await StudentsService.nextStudentCode(tx('STU-2026-0041'), 2026)).toBe('STU-2026-0042');
  });

  it('keeps zero padding and grows past four digits', async () => {
    expect(await StudentsService.nextStudentCode(tx('STU-2026-0099'), 2026)).toBe('STU-2026-0100');
    expect(await StudentsService.nextStudentCode(tx('STU-2026-9999'), 2026)).toBe('STU-2026-10000');
  });

  it('restarts numbering per academic year', async () => {
    expect(await StudentsService.nextStudentCode(tx(null), 2027)).toBe('STU-2027-0001');
  });

  it('recovers from a non-numeric suffix instead of producing NaN', async () => {
    // A hand-edited or imported code must not poison the sequence.
    expect(await StudentsService.nextStudentCode(tx('STU-2026-ABCD'), 2026)).toBe('STU-2026-0001');
  });
});

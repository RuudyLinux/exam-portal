import { describe, it, expect } from 'vitest';
import { STUDENT_IMPORT_COLUMNS, studentImportRowSchema } from '@exam/shared';
import { StudentImportService } from './student-import.service';

const parse = (csv: string) => StudentImportService.parseCsv(Buffer.from(csv, 'utf8'));

describe('CSV parsing', () => {
  it('reads the documented columns', () => {
    const rows = parse('fullName,rollNo\nAsha Menon,12\n');
    expect(rows).toEqual([{ fullName: 'Asha Menon', rollNo: '12' }]);
  });

  it('handles quoted fields containing commas', () => {
    const rows = parse('fullName,rollNo\n"Menon, Asha",12\n');
    expect(rows[0]!.fullName).toBe('Menon, Asha');
  });

  it('strips a UTF-8 BOM, which Excel writes by default', () => {
    // Without bom:true the header becomes U+FEFF followed by "fullName", and
    // every row fails validation with a baffling message.
    const rows = parse('﻿fullName\nAsha Menon\n');
    expect(rows[0]!.fullName).toBe('Asha Menon');
  });

  it('trims surrounding whitespace in headers and cells', () => {
    const rows = parse(' fullName , rollNo \n  Asha  ,  12  \n');
    expect(rows[0]).toEqual({ fullName: 'Asha', rollNo: '12' });
  });

  it('skips blank lines', () => {
    expect(parse('fullName\nAsha\n\nRavi\n')).toHaveLength(2);
  });

  it('reports a malformed file as a validation error, not a crash', () => {
    expect(() => parse('fullName\n"unterminated')).toThrow(/could not be read as CSV/);
  });

  it('ships a template whose header matches the expected columns', () => {
    const [header] = StudentImportService.template().split('\n');
    expect(header).toBe(STUDENT_IMPORT_COLUMNS.join(','));
  });

  it('parses its own template', () => {
    const rows = parse(StudentImportService.template());
    expect(studentImportRowSchema.safeParse(rows[0]).success).toBe(true);
  });
});

describe('blank cell handling', () => {
  it('treats an empty cell as absent rather than an empty string', () => {
    // '' would fail the min-length checks on optional fields and produce
    // errors on rows the admin deliberately left blank.
    const out = StudentImportService.blankToUndefined({ fullName: 'Asha', email: '' });
    expect(out.email).toBeUndefined();
    expect(out.fullName).toBe('Asha');
  });

  it('treats a whitespace-only cell as absent', () => {
    expect(StudentImportService.blankToUndefined({ rollNo: '   ' }).rollNo).toBeUndefined();
  });
});

describe('row validation', () => {
  it('accepts a minimal row with only a name', () => {
    expect(studentImportRowSchema.safeParse({ fullName: 'Asha Menon' }).success).toBe(true);
  });

  it('rejects a missing name', () => {
    expect(studentImportRowSchema.safeParse({ rollNo: '12' }).success).toBe(false);
  });

  it('rejects a malformed email', () => {
    const result = studentImportRowSchema.safeParse({ fullName: 'Asha', email: 'not-an-email' });
    expect(result.success).toBe(false);
  });

  it('coerces a numeric admission year from its string cell', () => {
    const result = studentImportRowSchema.parse({ fullName: 'Asha', admissionYear: '2026' });
    expect(result.admissionYear).toBe(2026);
  });

  it('rejects an implausible admission year', () => {
    expect(
      studentImportRowSchema.safeParse({ fullName: 'Asha', admissionYear: '1200' }).success,
    ).toBe(false);
  });
});

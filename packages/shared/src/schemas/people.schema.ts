import { z } from 'zod';
import { USER_STATUSES } from '../constants/roles.js';
import { paginationSchema } from './auth.schema.js';

const fullName = z.string().trim().min(2, 'Full name is required').max(120);
const username = z
  .string()
  .trim()
  .min(3, 'At least 3 characters')
  .max(64)
  .regex(/^[A-Za-z0-9._-]+$/, 'Letters, digits, dot, hyphen and underscore only');
const email = z.string().trim().email('Enter a valid email address').max(160);
const phone = z
  .string()
  .trim()
  .regex(/^[0-9+\-\s()]{6,20}$/, 'Enter a valid phone number');

// ── Students ────────────────────────────────────────────────────────────────

export const createStudentSchema = z.object({
  fullName,
  username: username.optional(),
  email: email.optional(),
  phone: phone.optional(),
  rollNo: z.string().trim().max(32).optional(),
  classId: z.coerce.number().int().positive().optional(),
  batchId: z.coerce.number().int().positive().optional(),
  admissionYear: z.coerce.number().int().min(1950).max(2200).optional(),
  /** Omitted means the system generates a temporary one and forces a change. */
  password: z.string().min(10).max(128).optional(),
});
export type CreateStudentInput = z.infer<typeof createStudentSchema>;

export const updateStudentSchema = z.object({
  fullName: fullName.optional(),
  email: email.nullish(),
  phone: phone.nullish(),
  rollNo: z.string().trim().max(32).nullish(),
  classId: z.coerce.number().int().positive().nullish(),
  batchId: z.coerce.number().int().positive().nullish(),
  admissionYear: z.coerce.number().int().min(1950).max(2200).nullish(),
  status: z.enum(USER_STATUSES).optional(),
});
export type UpdateStudentInput = z.infer<typeof updateStudentSchema>;

export const listStudentsSchema = paginationSchema.extend({
  classId: z.coerce.number().int().positive().optional(),
  batchId: z.coerce.number().int().positive().optional(),
  status: z.enum(USER_STATUSES).optional(),
});
export type ListStudentsInput = z.infer<typeof listStudentsSchema>;

// ── Staff ───────────────────────────────────────────────────────────────────

export const createStaffSchema = z.object({
  fullName,
  username,
  email: email.optional(),
  phone: phone.optional(),
  employeeCode: z.string().trim().min(2).max(32),
  department: z.string().trim().max(120).optional(),
  designation: z.string().trim().max(120).optional(),
  password: z.string().min(10).max(128).optional(),
});
export type CreateStaffInput = z.infer<typeof createStaffSchema>;

export const updateStaffSchema = z.object({
  fullName: fullName.optional(),
  email: email.nullish(),
  phone: phone.nullish(),
  department: z.string().trim().max(120).nullish(),
  designation: z.string().trim().max(120).nullish(),
  status: z.enum(USER_STATUSES).optional(),
});
export type UpdateStaffInput = z.infer<typeof updateStaffSchema>;

export const staffAssignmentsSchema = z.object({
  subjectIds: z.array(z.coerce.number().int().positive()).max(200).default([]),
  batchIds: z.array(z.coerce.number().int().positive()).max(500).default([]),
});
export type StaffAssignmentsInput = z.infer<typeof staffAssignmentsSchema>;

// ── Permission grants ───────────────────────────────────────────────────────

export const setStaffPermissionsSchema = z.object({
  /** Codes to grant. Any grantable code absent from this list is revoked. */
  granted: z.array(z.string().max(64)).max(200),
});
export type SetStaffPermissionsInput = z.infer<typeof setStaffPermissionsSchema>;

// ── Student bulk import ─────────────────────────────────────────────────────

/**
 * One parsed CSV row. Deliberately permissive on type so that a bad cell
 * becomes a reported row error rather than a failed parse of the whole file.
 */
export const studentImportRowSchema = z.object({
  fullName,
  rollNo: z.string().trim().max(32).optional(),
  email: email.optional(),
  phone: phone.optional(),
  className: z.string().trim().max(120).optional(),
  batchName: z.string().trim().max(120).optional(),
  admissionYear: z.coerce.number().int().min(1950).max(2200).optional(),
});
export type StudentImportRow = z.infer<typeof studentImportRowSchema>;

export interface ImportRowError {
  row: number;
  field?: string;
  message: string;
}

export interface ImportPreview {
  totalRows: number;
  validRows: number;
  errors: ImportRowError[];
  /** Present only on a committed import. */
  jobId?: string;
  created?: number;
}

export const STUDENT_IMPORT_COLUMNS = [
  'fullName',
  'rollNo',
  'email',
  'phone',
  'className',
  'batchName',
  'admissionYear',
] as const;

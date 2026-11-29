import type { UserRole } from './roles.js';

/**
 * Single source of truth for the permission matrix in docs/03-permissions-and-api.md.
 * The seed writes these into `permissions` / `role_permissions`; the guards read the
 * same codes; the admin UI renders the grant screen from `module` + `label`.
 *
 * `staffBaseline`  — held by every staff member, not revocable.
 * `grantableToStaff` — Admin may grant per staff member. false = admin-only, ever.
 *
 * Holding a permission is necessary but never sufficient: ScopeGuard still restricts
 * staff to their assigned subjects/batches.
 */
export interface PermissionDef {
  code: string;
  module: string;
  label: string;
  grantableToStaff: boolean;
  staffBaseline: boolean;
}

const def = (
  code: string,
  module: string,
  label: string,
  opts: { grantable?: boolean; baseline?: boolean } = {},
): PermissionDef => ({
  code,
  module,
  label,
  grantableToStaff: opts.grantable ?? true,
  staffBaseline: opts.baseline ?? false,
});

export const PERMISSIONS: readonly PermissionDef[] = [
  // ── Users ────────────────────────────────────────────────────────────────
  def('staff.manage', 'Users', 'Create and manage staff accounts', { grantable: false }),
  def('rbac.manage', 'Users', 'Grant and revoke staff permissions', { grantable: false }),
  def('student.view', 'Users', 'View students', { baseline: true }),
  def('student.manage', 'Users', 'Create and edit students'),
  def('student.import', 'Users', 'Bulk-import students'),
  def('student.reset_password', 'Users', "Reset a student's password"),

  // ── Academics ────────────────────────────────────────────────────────────
  def('academics.view', 'Academics', 'View classes, batches, subjects', { baseline: true }),
  def('academics.manage', 'Academics', 'Manage subjects, chapters and topics'),
  def('classes.manage', 'Academics', 'Manage classes and batches', { grantable: false }),

  // ── Question bank ────────────────────────────────────────────────────────
  def('question.view', 'Question Bank', 'View questions', { baseline: true }),
  def('question.create', 'Question Bank', 'Create questions'),
  def('question.edit', 'Question Bank', 'Edit questions'),
  def('question.delete', 'Question Bank', 'Delete questions'),
  def('question.import', 'Question Bank', 'Bulk-import questions'),
  def('question.approve', 'Question Bank', 'Approve questions for use in exams'),

  // ── Exams ────────────────────────────────────────────────────────────────
  def('exam.view', 'Examinations', 'View examinations', { baseline: true }),
  def('exam.create', 'Examinations', 'Create examinations'),
  def('exam.edit', 'Examinations', 'Edit draft examinations'),
  def('exam.assign', 'Examinations', 'Assign examinations to students and batches'),
  // Admin-only: staff prepare and submit; publication is the Admin's decision.
  def('exam.publish', 'Examinations', 'Publish examinations', { grantable: false }),
  def('exam.cancel', 'Examinations', 'Cancel examinations', { grantable: false }),
  def('exam.seb_config', 'Examinations', 'Configure Safe Exam Browser enforcement', {
    grantable: false,
  }),

  // ── Live monitoring ──────────────────────────────────────────────────────
  def('exam.monitor', 'Monitoring', 'View the live monitoring dashboard'),
  def('exam.force_submit', 'Monitoring', 'Force-submit an examination session'),
  def('exam.terminate', 'Monitoring', 'Terminate an examination session'),
  def('exam.extra_time', 'Monitoring', 'Grant extra time'),
  def('security.view', 'Monitoring', 'View security events'),
  def('security.review', 'Monitoring', 'Review and annotate security events'),

  // ── Results ──────────────────────────────────────────────────────────────
  def('result.view', 'Results', 'View results', { baseline: true }),
  def('result.release', 'Results', 'Release and unrelease results'),
  def('result.reevaluate', 'Results', 'Re-evaluate an examination', { grantable: false }),
  def('result.adjust', 'Results', 'Manually adjust a score', { grantable: false }),
  def('report.export', 'Results', 'Export reports (PDF / Excel / CSV)'),

  // ── System ───────────────────────────────────────────────────────────────
  def('system.settings', 'System', 'Manage system settings', { grantable: false }),
  def('system.network', 'System', 'Configure network and server binding', { grantable: false }),
  def('system.backup', 'System', 'Create and restore backups', { grantable: false }),
  def('system.health', 'System', 'View system health and diagnostics', { baseline: true }),
  def('audit.view', 'System', 'View audit logs', { grantable: false }),
] as const;

export type PermissionCode = (typeof PERMISSIONS)[number]['code'];

export const PERMISSION_CODES: string[] = PERMISSIONS.map((p) => p.code);

export const PERMISSION_BY_CODE: ReadonlyMap<string, PermissionDef> = new Map(
  PERMISSIONS.map((p) => [p.code, p]),
);

export const PERMISSION_MODULES: string[] = [...new Set(PERMISSIONS.map((p) => p.module))];

/** Permissions written into `role_permissions` by the seed, per role. */
export function basePermissionsForRole(role: UserRole): string[] {
  switch (role) {
    case 'ADMIN':
      return PERMISSION_CODES;
    case 'STAFF':
      return PERMISSIONS.filter((p) => p.staffBaseline).map((p) => p.code);
    case 'STUDENT':
      return [];
  }
}

/** Permissions an Admin is allowed to toggle on a staff member's grant screen. */
export function staffGrantablePermissions(): PermissionDef[] {
  return PERMISSIONS.filter((p) => p.grantableToStaff && !p.staffBaseline);
}

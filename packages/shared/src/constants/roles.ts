export const USER_ROLES = ['ADMIN', 'STAFF', 'STUDENT'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const USER_STATUSES = ['ACTIVE', 'INACTIVE', 'SUSPENDED'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const ROLE_LABELS: Record<UserRole, string> = {
  ADMIN: 'Administrator',
  STAFF: 'Staff',
  STUDENT: 'Student',
};

/** Landing route after a successful login, per role. */
export const ROLE_HOME_ROUTE: Record<UserRole, string> = {
  ADMIN: '/admin',
  STAFF: '/staff',
  STUDENT: '/student',
};

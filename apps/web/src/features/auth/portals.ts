import type { UserRole } from '@exam/shared';

/**
 * Each role has its own login portal and never sees another's. Anything that
 * sends a user to "the login page" must send them to *their* portal.
 *
 * Deliberately holds only routes — no branding — so importing it never pulls
 * one portal's copy into another portal's bundle.
 */
const LOGIN_ROUTE = {
  ADMIN: '/admin/login',
  STAFF: '/staff/login',
  STUDENT: '/student/login',
} as const satisfies Record<UserRole, string>;

export type PortalLoginRoute = (typeof LOGIN_ROUTE)[UserRole];

export function portalLoginRoute(role: UserRole): PortalLoginRoute {
  return LOGIN_ROUTE[role];
}

const REMEMBER_KEY = 'exam-portal';

function isRole(value: unknown): value is UserRole {
  return value === 'ADMIN' || value === 'STAFF' || value === 'STUDENT';
}

/** Called by each login page, so a later signed-out redirect returns to the same portal. */
export function rememberPortal(role: UserRole): void {
  try {
    sessionStorage.setItem(REMEMBER_KEY, role);
  } catch {
    // Falls back to the student portal, the site's default entry point.
  }
}

/**
 * The login to send a user to when no session tells us their role (e.g. a
 * session that expired on a role-neutral page like change-password).
 */
export function rememberedPortalLogin(): PortalLoginRoute {
  try {
    const role = sessionStorage.getItem(REMEMBER_KEY);
    return isRole(role) ? LOGIN_ROUTE[role] : LOGIN_ROUTE.STUDENT;
  } catch {
    return LOGIN_ROUTE.STUDENT;
  }
}

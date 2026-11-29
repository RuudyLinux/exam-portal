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

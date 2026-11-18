import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import type { UserRole } from '@exam/shared';
import { useSession } from '../features/auth/useAuth';

const LOGIN_ROUTE: Record<UserRole, string> = {
  ADMIN: '/admin/login',
  STAFF: '/staff/login',
  STUDENT: '/student/login',
};

/**
 * Route-level gate.
 *
 * This is a usability control, not a security boundary: it decides what to
 * render, while the API decides what the user may actually read or write
 * (docs/03 "Hard invariants"). Removing it would not grant anyone access.
 */
export function RequireAuth({ role, children }: { role: UserRole; children: ReactNode }) {
  const { user, isLoading } = useSession();
  const location = useLocation();

  if (isLoading) {
    return <div className="text-ink-muted p-8 text-sm">Loading…</div>;
  }

  if (!user) {
    return <Navigate to={LOGIN_ROUTE[role]} state={{ from: location.pathname }} replace />;
  }

  if (user.mustChangePassword) {
    return <Navigate to="/change-password" replace />;
  }

  if (user.role !== role) {
    // Signed in, wrong portal. Send them to their own rather than to a login
    // screen they are already past.
    return <Navigate to={LOGIN_ROUTE[user.role]} replace />;
  }

  return <>{children}</>;
}

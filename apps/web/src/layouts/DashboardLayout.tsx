import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import type { AuthenticatedUser } from '@exam/shared';
import { Button } from '../components/ui';
import { hasPermission, useLogout, useSession } from '../features/auth/useAuth';

export interface NavItem {
  to: string;
  label: string;
  /** Hidden unless the signed-in user holds this permission. */
  permission?: string;
  end?: boolean;
}

interface DashboardLayoutProps {
  title: string;
  nav: NavItem[];
}

/**
 * Shared shell for the Admin, Staff and Student dashboards. Deliberately not
 * used by the exam runner, which has its own layout and visual language.
 */
export function DashboardLayout({ title, nav }: DashboardLayoutProps) {
  const { user } = useSession();
  const logout = useLogout();
  const navigate = useNavigate();

  const visible = nav.filter((item) => !item.permission || hasPermission(user, item.permission));

  const onSignOut = () => {
    logout.mutate(undefined, {
      onSettled: () => navigate('/', { replace: true }),
    });
  };

  return (
    <div className="flex min-h-full">
      <aside className="border-border bg-surface flex w-60 shrink-0 flex-col border-r">
        <div className="border-border border-b px-5 py-4">
          <p className="text-ink text-sm font-semibold">Exam Portal</p>
          <p className="text-ink-subtle text-xs">{title}</p>
        </div>

        <nav className="flex flex-1 flex-col gap-0.5 p-3">
          {visible.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `rounded-control px-3 py-2 text-sm transition-colors ${
                  isActive
                    ? 'bg-brand-subtle text-brand font-medium'
                    : 'text-ink-muted hover:bg-surface-muted hover:text-ink'
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <UserPanel user={user} onSignOut={onSignOut} signingOut={logout.isPending} />
      </aside>

      <div className="flex-1 overflow-x-hidden">
        <div className="mx-auto max-w-6xl px-6 py-6">
          <Outlet />
        </div>
      </div>
    </div>
  );
}

function UserPanel({
  user,
  onSignOut,
  signingOut,
}: {
  user: AuthenticatedUser | null;
  onSignOut: () => void;
  signingOut: boolean;
}) {
  if (!user) return null;

  return (
    <div className="border-border border-t p-3">
      <p className="text-ink truncate px-1 text-sm font-medium">{user.fullName}</p>
      <p className="text-ink-subtle truncate px-1 text-xs">{user.username}</p>
      <Button
        variant="secondary"
        size="sm"
        className="mt-2 w-full"
        onClick={onSignOut}
        loading={signingOut}
      >
        Sign out
      </Button>
    </div>
  );
}

export const ADMIN_NAV: NavItem[] = [
  { to: '/admin', label: 'Dashboard', end: true },
  { to: '/admin/students', label: 'Students', permission: 'student.view' },
  { to: '/admin/staff', label: 'Staff', permission: 'staff.manage' },
  { to: '/admin/academics', label: 'Classes & Subjects', permission: 'academics.view' },
  { to: '/admin/questions', label: 'Question Bank', permission: 'question.view' },
  { to: '/admin/exams', label: 'Examinations', permission: 'exam.view' },
  { to: '/admin/monitoring', label: 'Live Monitoring', permission: 'exam.monitor' },
  { to: '/admin/results', label: 'Results', permission: 'result.view' },
  { to: '/admin/security', label: 'Security Events', permission: 'security.view' },
  { to: '/admin/system', label: 'System', permission: 'system.settings' },
];

export const STAFF_NAV: NavItem[] = [
  { to: '/staff', label: 'Dashboard', end: true },
  { to: '/staff/students', label: 'My Students', permission: 'student.view' },
  { to: '/staff/questions', label: 'Question Bank', permission: 'question.view' },
  { to: '/staff/exams', label: 'Examinations', permission: 'exam.view' },
  { to: '/staff/monitoring', label: 'Live Monitoring', permission: 'exam.monitor' },
  { to: '/staff/results', label: 'Results', permission: 'result.view' },
  { to: '/staff/security', label: 'Security Events', permission: 'security.view' },
];

export const STUDENT_NAV: NavItem[] = [
  { to: '/student', label: 'Dashboard', end: true },
  { to: '/student/exams', label: 'My Examinations' },
  { to: '/student/results', label: 'My Results' },
  { to: '/student/progress', label: 'My Progress' },
  { to: '/student/profile', label: 'Profile' },
];

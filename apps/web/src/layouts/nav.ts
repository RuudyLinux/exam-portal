import {
  Activity,
  BarChart3,
  BookOpen,
  ClipboardList,
  FileCheck2,
  GraduationCap,
  Home,
  LayoutDashboard,
  Library,
  Settings,
  ShieldAlert,
  TrendingUp,
  UserCircle,
  Users,
  UsersRound,
  type LucideIcon,
} from 'lucide-react';
import type { AuthenticatedUser } from '@exam/shared';
import { hasPermission } from '../features/auth/useAuth';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Hidden unless the signed-in user holds this permission. */
  permission?: string;
  end?: boolean;
  /** Show a live count next to the label. */
  badge?: 'liveCount' | 'pendingCount';
}

export interface NavGroup {
  /** Empty string renders no heading (used by the student portal). */
  label: string;
  items: NavItem[];
}

export type Portal = 'admin' | 'staff' | 'student';

export const ADMIN_NAV: NavGroup[] = [
  {
    label: 'Overview',
    items: [{ to: '/admin', label: 'Dashboard', icon: LayoutDashboard, end: true }],
  },
  {
    label: 'People',
    items: [
      { to: '/admin/students', label: 'Students', icon: GraduationCap, permission: 'student.view' },
      { to: '/admin/staff', label: 'Staff', icon: Users, permission: 'staff.manage' },
      {
        to: '/admin/academics',
        label: 'Classes & Subjects',
        icon: Library,
        permission: 'academics.view',
      },
    ],
  },
  {
    label: 'Assessment',
    items: [
      {
        to: '/admin/questions',
        label: 'Question Bank',
        icon: BookOpen,
        permission: 'question.view',
      },
      { to: '/admin/exams', label: 'Examinations', icon: ClipboardList, permission: 'exam.view' },
      {
        to: '/admin/publication-queue',
        label: 'Publication queue',
        icon: FileCheck2,
        permission: 'exam.publish',
        badge: 'pendingCount',
      },
    ],
  },
  {
    label: 'Live',
    items: [
      {
        to: '/admin/monitoring',
        label: 'Monitoring',
        icon: Activity,
        permission: 'exam.monitor',
        badge: 'liveCount',
      },
      {
        to: '/admin/security',
        label: 'Security Events',
        icon: ShieldAlert,
        permission: 'security.view',
      },
    ],
  },
  {
    label: 'Insights',
    items: [
      {
        to: '/admin/results',
        label: 'Results & Analytics',
        icon: BarChart3,
        permission: 'result.view',
      },
    ],
  },
  {
    label: 'Settings',
    items: [
      { to: '/admin/system', label: 'System', icon: Settings, permission: 'system.settings' },
    ],
  },
];

export const STAFF_NAV: NavGroup[] = [
  {
    label: 'Overview',
    items: [{ to: '/staff', label: 'Dashboard', icon: LayoutDashboard, end: true }],
  },
  {
    label: 'People',
    items: [
      { to: '/staff/students', label: 'My Students', icon: UsersRound, permission: 'student.view' },
    ],
  },
  {
    label: 'Assessment',
    items: [
      {
        to: '/staff/questions',
        label: 'Question Bank',
        icon: BookOpen,
        permission: 'question.view',
      },
      { to: '/staff/exams', label: 'Examinations', icon: ClipboardList, permission: 'exam.view' },
    ],
  },
  {
    label: 'Live',
    items: [
      {
        to: '/staff/monitoring',
        label: 'Monitoring',
        icon: Activity,
        permission: 'exam.monitor',
        badge: 'liveCount',
      },
      {
        to: '/staff/security',
        label: 'Security Events',
        icon: ShieldAlert,
        permission: 'security.view',
      },
    ],
  },
  {
    label: 'Insights',
    items: [
      {
        to: '/staff/results',
        label: 'Results & Analytics',
        icon: BarChart3,
        permission: 'result.view',
      },
    ],
  },
];

export const STUDENT_NAV: NavGroup[] = [
  {
    label: '',
    items: [
      { to: '/student', label: 'Home', icon: Home, end: true },
      { to: '/student/exams', label: 'Exams', icon: ClipboardList },
      { to: '/student/results', label: 'Results', icon: TrendingUp },
      { to: '/student/profile', label: 'Profile', icon: UserCircle },
    ],
  },
];

export function filterNav(groups: NavGroup[], user: AuthenticatedUser | null): NavGroup[] {
  return groups
    .map((g) => ({
      ...g,
      items: g.items.filter((i) => !i.permission || hasPermission(user, i.permission)),
    }))
    .filter((g) => g.items.length > 0);
}

/** Path segment → breadcrumb label. Unknown segments (ids) show as "Details". */
export const CRUMB_LABELS: Record<string, string> = {
  admin: 'Admin',
  staff: 'Staff',
  student: 'Home',
  students: 'Students',
  academics: 'Classes & Subjects',
  questions: 'Question Bank',
  exams: 'Examinations',
  new: 'New',
  edit: 'Edit',
  monitoring: 'Monitoring',
  security: 'Security Events',
  results: 'Results',
  analytics: 'Analytics',
  system: 'System',
  progress: 'Progress',
  profile: 'Profile',
  leaderboard: 'Leaderboard',
  submissions: 'Submission',
  review: 'Review',
  overview: 'Overview',
  settings: 'Settings',
  seb: 'Safe Exam Browser',
  monitor: 'Monitor',
  'publication-queue': 'Publication queue',
};

export const PORTAL_HOME: Record<Portal, string> = {
  admin: '/admin',
  staff: '/staff',
  student: '/student',
};

export const PORTAL_LABEL: Record<Portal, string> = {
  admin: 'Administration',
  staff: 'Staff',
  student: 'Student',
};

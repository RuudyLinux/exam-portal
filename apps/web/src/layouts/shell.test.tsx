import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { AuthenticatedUser } from '@exam/shared';

import { AppShell } from './AppShell';
import { ADMIN_NAV, STUDENT_NAV, filterNav } from './nav';

const session: { user: AuthenticatedUser | null } = { user: null };
const logout = { mutate: vi.fn(), isPending: false };

vi.mock('../features/auth/useAuth', () => ({
  useSession: () => ({ user: session.user, isLoading: false, isError: false }),
  useLogout: () => logout,
  hasPermission: (u: AuthenticatedUser | null, code: string) =>
    u?.permissions.includes(code) ?? false,
}));

vi.mock('../lib/endpoints', () => ({
  monitoring: { live: vi.fn().mockResolvedValue([]) },
}));

const userWith = (
  permissions: string[],
  over: Partial<AuthenticatedUser> = {},
): AuthenticatedUser => ({
  id: '1',
  username: 'admin1',
  email: null,
  fullName: 'Asha Rao',
  role: 'ADMIN',
  status: 'ACTIVE',
  mustChangePassword: false,
  permissions,
  ...over,
});

const ALL = [
  'student.view',
  'staff.manage',
  'academics.view',
  'question.view',
  'exam.view',
  'exam.monitor',
  'result.view',
  'security.view',
  'system.settings',
];

function renderShell(path: string, portal: 'admin' | 'student' = 'admin') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const base = portal === 'admin' ? '/admin' : '/student';
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route
            path={base}
            element={
              <AppShell portal={portal} nav={portal === 'admin' ? ADMIN_NAV : STUDENT_NAV} />
            }
          >
            <Route index element={<p>home page</p>} />
            <Route path="*" element={<p>inner page</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  session.user = userWith(ALL);
  logout.mutate.mockReset();
  localStorage.clear();
});

describe('filterNav', () => {
  it('drops items without permission and empty groups', () => {
    const groups = filterNav(ADMIN_NAV, userWith(['student.view']));
    expect(groups.map((g) => g.label)).toEqual(['Overview', 'People']);
    expect(groups[1]!.items.map((i) => i.label)).toEqual(['Students']);
  });

  it('keeps every admin group for a full-permission user', () => {
    expect(filterNav(ADMIN_NAV, userWith(ALL)).map((g) => g.label)).toEqual([
      'Overview',
      'People',
      'Assessment',
      'Live',
      'Insights',
      'Settings',
    ]);
  });
});

describe('AppShell', () => {
  it('renders group headings and marks the active link', () => {
    renderShell('/admin/students');
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    expect(within(nav).getByText('People')).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: /Students/ })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('hides a group whose items are all unpermitted', () => {
    session.user = userWith(['student.view']);
    renderShell('/admin');
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    expect(within(nav).queryByText('Live')).toBeNull();
  });

  it('user menu offers theme, change password and sign out', async () => {
    renderShell('/admin');
    await userEvent.click(screen.getByRole('button', { name: 'Account menu' }));
    expect(await screen.findByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Change password' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Dark theme|Light theme/ })).toBeInTheDocument();
  });

  it('menu button opens the navigation drawer', async () => {
    renderShell('/admin');
    await userEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
    const drawer = await screen.findByRole('dialog', { name: 'Navigation' });
    expect(within(drawer).getByRole('link', { name: /Question Bank/ })).toBeInTheDocument();
  });

  it('student shell shows a bottom tab bar', () => {
    session.user = userWith([], { role: 'STUDENT' });
    renderShell('/student', 'student');
    const bar = screen.getByRole('navigation', { name: 'Primary mobile' });
    expect(within(bar).getByRole('link', { name: /Results/ })).toBeInTheDocument();
  });

  it('breadcrumbs show the section label', () => {
    renderShell('/admin/questions');
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(crumbs).getByText('Question Bank')).toBeInTheDocument();
  });

  it('renders the routed page', () => {
    renderShell('/admin/students');
    expect(screen.getByText('inner page')).toBeInTheDocument();
  });
});

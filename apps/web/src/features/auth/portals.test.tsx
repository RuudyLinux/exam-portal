import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { AuthenticatedUser, UserRole } from '@exam/shared';

import StudentLoginPage from './StudentLoginPage';
import StaffLoginPage from './StaffLoginPage';
import AdminLoginPage from './AdminLoginPage';
import { portalLoginRoute, rememberPortal, rememberedPortalLogin } from './portals';
import { ChangePasswordPage } from './ChangePasswordPage';
import { RequireAuth } from '../../components/RequireAuth';
import { AppShell } from '../../layouts/AppShell';
import { ADMIN_NAV, STAFF_NAV, STUDENT_NAV } from '../../layouts/nav';
import { PlaceholderPage } from '../../components/PlaceholderPage';

const session: { user: AuthenticatedUser | null } = { user: null };
const logout = {
  mutate: vi.fn((_: unknown, opts?: { onSettled?: () => void }) => opts?.onSettled?.()),
  isPending: false,
};

vi.mock('./useAuth', () => ({
  useSession: () => ({ user: session.user, isLoading: false, isError: false }),
  useLogout: () => logout,
  useLogin: () => ({ mutate: vi.fn(), isPending: false, error: null }),
  useChangePassword: () => ({ mutate: vi.fn(), isPending: false, error: null }),
  hasPermission: (u: AuthenticatedUser | null, code: string) =>
    u?.permissions.includes(code) ?? false,
}));

vi.mock('../../lib/endpoints', () => ({
  monitoring: { live: vi.fn().mockResolvedValue([]) },
}));

const userAs = (role: UserRole): AuthenticatedUser => ({
  id: '1',
  username: 'u1',
  email: null,
  fullName: 'Test User',
  role,
  status: 'ACTIVE',
  mustChangePassword: false,
  permissions: [],
});

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function wrap(ui: React.ReactNode, path = '/') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const PAGES = { STUDENT: StudentLoginPage, STAFF: StaffLoginPage, ADMIN: AdminLoginPage };
const OTHER: Record<UserRole, RegExp[]> = {
  STUDENT: [/staff/i, /admin/i],
  STAFF: [/student/i, /admin/i],
  ADMIN: [/student/i, /staff/i],
};

beforeEach(() => {
  session.user = null;
  logout.mutate.mockClear();
  sessionStorage.clear();
});

describe('login portals', () => {
  it.each(['STUDENT', 'STAFF', 'ADMIN'] as const)('%s login mentions no other portal', (role) => {
    const Page = PAGES[role];
    const { container } = wrap(<Page />);
    for (const re of OTHER[role]) expect(container.textContent).not.toMatch(re);
    for (const a of container.querySelectorAll('a')) {
      expect(a.getAttribute('href')).not.toMatch(/\/(admin|staff|student)\/login/);
    }
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.getByRole('button', { name: /Sign in/ })).toBeInTheDocument();
  });

  it.each([
    ['STUDENT', 'Student Sign In · Exam Portal'],
    ['STAFF', 'Staff Sign In · Exam Portal'],
    ['ADMIN', 'Administrator Sign In · Exam Portal'],
  ] as const)('%s sets its own document title', (role, title) => {
    const Page = PAGES[role];
    wrap(<Page />);
    expect(document.title).toBe(title);
  });

  it('each portal remembers itself for later redirects', () => {
    wrap(<StaffLoginPage />);
    expect(rememberedPortalLogin()).toBe('/staff/login');
  });
});

describe('portal routing', () => {
  it('maps every role to its own login', () => {
    expect(portalLoginRoute('ADMIN')).toBe('/admin/login');
    expect(portalLoginRoute('STAFF')).toBe('/staff/login');
    expect(portalLoginRoute('STUDENT')).toBe('/student/login');
  });

  it('remembered portal defaults to student and survives broken storage', () => {
    expect(rememberedPortalLogin()).toBe('/student/login');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(rememberedPortalLogin()).toBe('/student/login');
    vi.restoreAllMocks();
  });

  it.each([
    ['ADMIN', '/admin', ADMIN_NAV, 'admin'],
    ['STAFF', '/staff', STAFF_NAV, 'staff'],
    ['STUDENT', '/student', STUDENT_NAV, 'student'],
  ] as const)('sign-out as %s lands on its own portal', async (role, base, nav, portal) => {
    session.user = userAs(role);
    wrap(
      <Routes>
        <Route path={base} element={<AppShell portal={portal} nav={nav} />}>
          <Route index element={<p>home</p>} />
        </Route>
        <Route path="*" element={<Where />} />
      </Routes>,
      base,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Account menu' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Sign out' }));
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent(portalLoginRoute(role)),
    );
  });

  it('expired session on a staff route redirects to the staff login', () => {
    wrap(
      <Routes>
        <Route
          path="/staff/exams"
          element={
            <RequireAuth role="STAFF">
              <p>exams</p>
            </RequireAuth>
          }
        />
        <Route path="*" element={<Where />} />
      </Routes>,
      '/staff/exams',
    );
    expect(screen.getByTestId('where')).toHaveTextContent('/staff/login');
  });

  it('change-password without a session returns to the remembered portal', () => {
    rememberPortal('ADMIN');
    wrap(
      <Routes>
        <Route path="/change-password" element={<ChangePasswordPage />} />
        <Route path="*" element={<Where />} />
      </Routes>,
      '/change-password',
    );
    expect(screen.getByTestId('where')).toHaveTextContent('/admin/login');
  });

  it('change-password page links to no login portal', () => {
    session.user = userAs('STAFF');
    const { container } = wrap(<ChangePasswordPage />, '/change-password');
    for (const a of container.querySelectorAll('a')) {
      expect(a.getAttribute('href')).not.toMatch(/\/(admin|staff|student)\/login/);
    }
  });

  it('404 page names no portal', () => {
    const { container } = wrap(<PlaceholderPage title="Page not found" phase="" />);
    expect(container.textContent).not.toMatch(/student|staff|admin/i);
  });
});

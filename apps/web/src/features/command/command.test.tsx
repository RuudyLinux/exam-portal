import { describe, expect, it, vi, beforeEach, beforeAll } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { AuthenticatedUser } from '@exam/shared';

import { AppShell } from '../../layouts/AppShell';
import { ADMIN_NAV, STUDENT_NAV } from '../../layouts/nav';

const examList = vi.fn();
const studentList = vi.fn();

vi.mock('../../lib/endpoints', () => ({
  monitoring: { live: vi.fn().mockResolvedValue([]) },
  exams: { list: (p: unknown) => examList(p) },
  students: { list: (p: unknown) => studentList(p) },
}));

const session: { user: AuthenticatedUser | null } = { user: null };
vi.mock('../auth/useAuth', () => ({
  useSession: () => ({ user: session.user, isLoading: false, isError: false }),
  useLogout: () => ({ mutate: vi.fn(), isPending: false }),
  hasPermission: (u: AuthenticatedUser | null, code: string) =>
    u?.permissions.includes(code) ?? false,
}));

beforeAll(() => {
  // cmdk measures and scrolls its list; jsdom has neither.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => undefined;
});

const user = (role: AuthenticatedUser['role'], permissions: string[]): AuthenticatedUser => ({
  id: '1',
  username: 'u',
  email: null,
  fullName: 'Test User',
  role,
  status: 'ACTIVE',
  mustChangePassword: false,
  permissions,
});

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function renderShell(portal: 'admin' | 'student') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const base = `/${portal}`;
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[base]}>
        <Routes>
          <Route
            path={base}
            element={
              <AppShell portal={portal} nav={portal === 'admin' ? ADMIN_NAV : STUDENT_NAV} />
            }
          >
            <Route path="*" element={<Where />} />
            <Route index element={<Where />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  examList.mockReset();
  studentList.mockReset();
  examList.mockResolvedValue({
    data: [{ id: '5', name: 'Physics Mid-Term', status: 'LIVE' }],
    meta: { total: 1 },
  });
  studentList.mockResolvedValue({
    data: [{ id: '9', studentCode: 'S9', user: { fullName: 'Asha Rao' } }],
    meta: { total: 1 },
  });
  session.user = user('ADMIN', ['question.view', 'exam.view', 'student.view']);
});

describe('command palette', () => {
  it('opens with Ctrl+K', async () => {
    renderShell('admin');
    await userEvent.keyboard('{Control>}k{/Control}');
    expect(await screen.findByRole('dialog', { name: 'Search' })).toBeInTheDocument();
  });

  it('jumps to a page by name', async () => {
    renderShell('admin');
    await userEvent.click(screen.getAllByRole('button', { name: 'Search' })[0]!);
    await userEvent.type(await screen.findByRole('combobox'), 'ques');
    expect(await screen.findByRole('option', { name: /Question Bank/ })).toBeInTheDocument();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/admin/questions'));
  });

  it('finds exams and opens them in the hub', async () => {
    renderShell('admin');
    await userEvent.keyboard('{Control>}k{/Control}');
    await userEvent.type(await screen.findByRole('combobox'), 'phy');
    await userEvent.click(await screen.findByRole('option', { name: /Physics Mid-Term/ }));
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent('/admin/exams/5/overview'),
    );
    expect(examList).toHaveBeenCalledWith(expect.objectContaining({ q: 'phy' }));
  });

  it('does not search students without student.view', async () => {
    session.user = user('ADMIN', ['exam.view']);
    renderShell('admin');
    await userEvent.keyboard('{Control>}k{/Control}');
    await userEvent.type(await screen.findByRole('combobox'), 'asha');
    await screen.findByRole('option', { name: /Physics Mid-Term/ });
    expect(studentList).not.toHaveBeenCalled();
    expect(screen.queryByText('Asha Rao')).toBeNull();
  });

  it('student portal searches only its own pages', async () => {
    session.user = user('STUDENT', []);
    renderShell('student');
    await userEvent.keyboard('{Control>}k{/Control}');
    await userEvent.type(await screen.findByRole('combobox'), 're');
    expect(await screen.findByRole('option', { name: /Results/ })).toBeInTheDocument();
    expect(examList).not.toHaveBeenCalled();
    expect(studentList).not.toHaveBeenCalled();
  });
});

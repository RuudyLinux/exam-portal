import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, RouterProvider, createMemoryRouter } from 'react-router-dom';
import { act } from '@testing-library/react';
import type { AuthenticatedUser } from '@exam/shared';

import { StudentsPage } from './students/StudentsPage';
import { StaffPage } from './staff/StaffPage';
import { AcademicsPage } from './academics/AcademicsPage';

const studentList = vi.fn();
const staffList = vi.fn();

vi.mock('../../lib/endpoints', () => ({
  students: { list: (p: unknown) => studentList(p) },
  staff: {
    list: (p: unknown) => staffList(p),
    getPermissions: vi.fn().mockResolvedValue({ granted: [] }),
    setPermissions: vi.fn(),
  },
  rbac: { permissions: vi.fn().mockResolvedValue({ permissions: [] }) },
  imports: { students: vi.fn() },
  academics: {
    classes: vi
      .fn()
      .mockResolvedValue([
        { id: 1, name: 'Class 12', academicYear: '2026', _count: { batches: 2, students: 80 } },
      ]),
    batches: vi
      .fn()
      .mockResolvedValue([
        { id: 1, name: '12-A', class: { name: 'Class 12' }, _count: { students: 40 } },
      ]),
    subjects: vi
      .fn()
      .mockResolvedValue([
        { id: 1, code: 'PHY', name: 'Physics', _count: { chapters: 8, questions: 120 } },
      ]),
  },
}));

const session: { user: AuthenticatedUser | null } = { user: null };
vi.mock('../auth/useAuth', () => ({
  useSession: () => ({ user: session.user, isLoading: false, isError: false }),
  hasPermission: (u: AuthenticatedUser | null, code: string) =>
    u?.permissions.includes(code) ?? false,
}));

const admin: AuthenticatedUser = {
  id: '1',
  username: 'admin',
  email: null,
  fullName: 'Admin',
  role: 'ADMIN',
  status: 'ACTIVE',
  mustChangePassword: false,
  permissions: ['student.view', 'student.import', 'staff.manage'],
};

const studentRow = (n: number) => ({
  id: String(n),
  studentCode: `S${n}`,
  rollNo: null,
  class: { name: 'Class 12' },
  batch: { name: '12-A' },
  user: { fullName: `Student ${n}`, status: 'ACTIVE', mustChangePassword: false },
});

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  session.user = admin;
  studentList.mockReset();
  staffList.mockReset();
  studentList.mockResolvedValue({ data: [studentRow(1)], meta: { total: 60 } });
});

describe('StudentsPage', () => {
  it('debounces search into the list query', async () => {
    wrap(<StudentsPage />);
    await screen.findByText('Student 1');
    await userEvent.type(screen.getByPlaceholderText(/Name, student ID/), 'ash');
    await waitFor(() =>
      expect(studentList).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'ash', page: 1 })),
    );
    // Not one request per keystroke.
    expect(studentList).not.toHaveBeenCalledWith(expect.objectContaining({ q: 'a' }));
  });

  it('pages through results', async () => {
    wrap(<StudentsPage />);
    await screen.findByText('Student 1');
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() =>
      expect(studentList).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })),
    );
  });

  it('opens the import dialog', async () => {
    wrap(<StudentsPage />);
    await userEvent.click(screen.getByRole('button', { name: /Import CSV/ }));
    expect(await screen.findByRole('dialog', { name: /Import students/i })).toBeInTheDocument();
  });

  it('follows ?q= when it changes while the page is open', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const router = createMemoryRouter([{ path: '/admin/students', element: <StudentsPage /> }], {
      initialEntries: ['/admin/students?q=S1'],
    });
    render(
      <QueryClientProvider client={qc}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    await waitFor(() =>
      expect(studentList).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'S1' })),
    );
    await act(() => router.navigate('/admin/students?q=S2'));
    await waitFor(() =>
      expect(studentList).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'S2' })),
    );
    expect(screen.getByPlaceholderText(/Name, student ID/)).toHaveValue('S2');
  });

  it('hides import without permission', async () => {
    session.user = { ...admin, permissions: ['student.view'] };
    wrap(<StudentsPage />);
    await screen.findByText('Student 1');
    expect(screen.queryByRole('button', { name: /Import CSV/ })).toBeNull();
  });
});

describe('StaffPage', () => {
  it('opens a permissions dialog titled with the person', async () => {
    staffList.mockResolvedValue({
      data: [
        {
          id: '9',
          employeeCode: 'E9',
          department: 'Science',
          subjectAssignments: [],
          batchAssignments: [],
          user: { fullName: 'Ravi Kumar', status: 'ACTIVE' },
        },
      ],
      meta: { total: 1 },
    });
    wrap(<StaffPage />);
    await userEvent.click(await screen.findByRole('button', { name: /Manage/ }));
    expect(await screen.findByRole('dialog', { name: /Ravi Kumar/ })).toBeInTheDocument();
  });
});

describe('AcademicsPage', () => {
  it('splits classes, batches and subjects into tabs', async () => {
    wrap(<AcademicsPage />);
    expect(await screen.findByText('Class 12')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: /Subjects/ }));
    const panel = await screen.findByRole('tabpanel');
    expect(within(panel).getByText('Physics')).toBeInTheDocument();
  });
});

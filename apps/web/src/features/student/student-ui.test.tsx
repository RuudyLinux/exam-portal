import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryRouter,
  useLocation,
  Outlet,
  Navigate,
} from 'react-router-dom';
import type { AuthenticatedUser } from '@exam/shared';

import { StudentResultsHub } from './StudentResultsHub';
import { StudentExamsPage } from './StudentExamsPage';
import { StudentProfilePage } from './StudentProfilePage';
import { ResultsPage } from '../results/ResultsPage';

const examList = vi.fn();
const studentExamList = vi.fn();

vi.mock('../../lib/endpoints', () => ({
  exams: { list: (p: unknown) => examList(p) },
  studentExams: { list: () => studentExamList() },
  studentResults: { list: vi.fn().mockResolvedValue([]) },
  studentAnalytics: {
    mine: vi.fn().mockResolvedValue({ history: [], average: null, bySubject: [] }),
  },
}));

const session: { user: AuthenticatedUser | null } = { user: null };
vi.mock('../auth/useAuth', () => ({
  useSession: () => ({ user: session.user, isLoading: false, isError: false }),
  hasPermission: (u: AuthenticatedUser | null, code: string) =>
    u?.permissions.includes(code) ?? false,
}));

function Where() {
  const l = useLocation();
  return <p data-testid="where">{l.pathname + l.search}</p>;
}

function renderRoutes(path: string, routes: { path: string; element: React.ReactNode }[]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      {
        element: (
          <>
            <Outlet />
            <Where />
          </>
        ),
        children: routes,
      },
    ],
    { initialEntries: [path] },
  );
  return render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

beforeEach(() => {
  examList.mockReset();
  studentExamList.mockReset();
  session.user = {
    id: '1',
    username: 's1001',
    email: null,
    fullName: 'Priya Shah',
    role: 'STUDENT',
    status: 'ACTIVE',
    mustChangePassword: false,
    permissions: [],
  };
});

describe('student results hub', () => {
  it('/student/progress lands on the Progress tab', async () => {
    renderRoutes('/student/progress', [
      { path: '/student/results', element: <StudentResultsHub /> },
      {
        path: '/student/progress',
        element: <Navigate to="/student/results?tab=progress" replace />,
      },
    ]);
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent('/student/results?tab=progress'),
    );
    expect(await screen.findByRole('tab', { name: 'Progress' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('defaults to the Results tab', async () => {
    renderRoutes('/student/results', [
      { path: '/student/results', element: <StudentResultsHub /> },
    ]);
    expect(await screen.findByRole('tab', { name: 'Results' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });
});

describe('staff results list', () => {
  it('opens each exam on its hub results tab', async () => {
    session.user = { ...session.user!, role: 'ADMIN' };
    examList.mockResolvedValue({
      data: [
        {
          id: '7',
          name: 'Mock',
          type: 'FULL_LENGTH',
          status: 'CLOSED',
          durationMinutes: 60,
          windowStart: inHours(-5),
          windowEnd: inHours(-3),
          totalQuestions: 10,
          totalMarks: '40',
          createdBy: { id: '1', fullName: 'A' },
          _count: { eligibleStudents: 12 },
        },
      ],
      meta: { total: 1 },
    });
    renderRoutes('/admin/results', [{ path: '/admin/results', element: <ResultsPage /> }]);
    expect(await screen.findByRole('link', { name: 'Mock' })).toHaveAttribute(
      'href',
      '/admin/exams/7/results',
    );
  });
});

describe('student exams page', () => {
  it('shows a countdown for an upcoming exam', async () => {
    studentExamList.mockResolvedValue([
      {
        examId: '11',
        name: 'Biology Final',
        type: 'FINAL',
        durationMinutes: 90,
        totalQuestions: 60,
        totalMarks: 240,
        windowStart: inHours(3),
        windowEnd: inHours(6),
        maxAttempts: 1,
        attemptsUsed: 0,
        attemptsLeft: 1,
        phase: 'UPCOMING',
        activeSessionId: null,
        lastSessionId: null,
        resultsReleased: false,
      },
    ]);
    renderRoutes('/student/exams', [{ path: '/student/exams', element: <StudentExamsPage /> }]);
    const item = (await screen.findByText('Biology Final')).closest('li')!;
    expect(within(item).getByRole('timer').textContent).toMatch(/^0[23]:\d\d:\d\d$/);
  });
});

describe('student profile', () => {
  it('shows who is signed in', async () => {
    renderRoutes('/student/profile', [
      { path: '/student/profile', element: <StudentProfilePage /> },
    ]);
    expect(await screen.findByText('Priya Shah')).toBeInTheDocument();
    expect(screen.getByText('s1001')).toBeInTheDocument();
  });
});

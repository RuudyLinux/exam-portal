import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Outlet, RouterProvider, createMemoryRouter, useLocation } from 'react-router-dom';
import type { AuthenticatedUser } from '@exam/shared';

import { visibleHubTabs } from './hubTabs';
import { examHubRoutes } from './routes';

const get = vi.fn();

vi.mock('../../../lib/endpoints', () => ({
  exams: {
    get: (id: string) => get(id),
    submissions: vi.fn().mockResolvedValue([]),
    eligible: vi.fn().mockResolvedValue({ data: [], meta: { total: 0 } }),
    preview: vi.fn(),
    publish: vi.fn(),
    remove: vi.fn(),
    validate: vi.fn(),
    checkRules: vi.fn().mockResolvedValue({ ok: true, rules: [] }),
  },
  academics: {
    classes: vi.fn().mockResolvedValue([]),
    batches: vi.fn().mockResolvedValue([]),
    subjects: vi.fn().mockResolvedValue([]),
  },
  allChapters: vi.fn().mockResolvedValue([]),
  students: { list: vi.fn().mockResolvedValue({ data: [], meta: { total: 0 } }) },
  questionImageUrl: (n: string) => `/img/${n}`,
}));

// Tab bodies are covered by their own suites; here they only need to identify themselves.
vi.mock('../../monitoring/ExamMonitorPage', () => ({
  ExamMonitorPage: ({ examId }: { examId?: string }) => <p>monitor body {examId}</p>,
}));
vi.mock('../../results/ExamResultsPage', () => ({
  ExamResultsPage: ({ examId }: { examId?: string }) => <p>results body {examId}</p>,
}));
vi.mock('../../analytics/ExamAnalyticsPage', () => ({
  ExamAnalyticsPage: ({ examId }: { examId?: string }) => <p>analytics body {examId}</p>,
}));
vi.mock('../ExamEditorPage', () => ({
  ExamEditorPage: ({ examId }: { examId?: string }) => <p>settings body {examId}</p>,
}));
vi.mock('../SebPanel', () => ({ SebPanel: () => <p>seb body</p> }));

const session: { user: AuthenticatedUser | null } = { user: null };
vi.mock('../../auth/useAuth', () => ({
  useSession: () => ({ user: session.user, isLoading: false, isError: false }),
  hasPermission: (u: AuthenticatedUser | null, code: string) =>
    u?.permissions.includes(code) ?? false,
}));

const ALL = [
  'exam.view',
  'exam.edit',
  'exam.publish',
  'exam.assign',
  'exam.seb_config',
  'exam.monitor',
  'result.view',
];

const exam = (status: string) => ({
  id: '5',
  name: 'Physics Mid-Term',
  description: null,
  status,
  type: 'FULL_LENGTH',
  windowStart: new Date().toISOString(),
  windowEnd: new Date(Date.now() + 3_600_000).toISOString(),
  durationMinutes: 60,
  totalQuestions: 50,
  totalMarks: '200',
  passMarks: '80',
  defaultMarks: '4',
  defaultNegativeMarks: '1',
  maxAttempts: 1,
  resultVisibility: 'MANUAL',
  requireSeb: false,
  cancelReason: null,
  blueprintRules: [],
  assignments: [],
  _count: { eligibleStudents: 40 },
});

function Where() {
  const l = useLocation();
  return <p data-testid="where">{l.pathname}</p>;
}

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Layout = () => (
    <>
      <Outlet />
      <Where />
    </>
  );
  const router = createMemoryRouter(
    [
      {
        element: <Layout />,
        children: [
          { path: '/admin', children: examHubRoutes() },
          { path: '/staff', children: examHubRoutes() },
        ],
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

beforeEach(() => {
  get.mockReset();
  session.user = {
    id: '1',
    username: 'a',
    email: null,
    fullName: 'A',
    role: 'ADMIN',
    status: 'ACTIVE',
    mustChangePassword: false,
    permissions: ALL,
  };
});

describe('visibleHubTabs', () => {
  const all = () => true;
  it('matches today’s rules for each status', () => {
    expect(visibleHubTabs({ status: 'DRAFT' }, all)).toEqual([
      'overview',
      'questions',
      'settings',
      'seb',
    ]);
    expect(visibleHubTabs({ status: 'PUBLISHED' }, all)).toEqual([
      'overview',
      'questions',
      'seb',
      'monitor',
      'results',
      'analytics',
    ]);
    expect(visibleHubTabs({ status: 'LIVE' }, all)).toEqual([
      'overview',
      'questions',
      'monitor',
      'results',
      'analytics',
    ]);
    expect(visibleHubTabs({ status: 'CLOSED' }, all)).toEqual([
      'overview',
      'questions',
      'results',
      'analytics',
    ]);
    expect(visibleHubTabs({ status: 'CANCELLED' }, all)).toEqual(['overview', 'questions']);
  });

  it('drops tabs the user lacks permission for', () => {
    expect(visibleHubTabs({ status: 'LIVE' }, (p) => p !== 'exam.monitor')).not.toContain(
      'monitor',
    );
    expect(visibleHubTabs({ status: 'DRAFT' }, (p) => p !== 'exam.edit')).not.toContain('settings');
    expect(visibleHubTabs({ status: 'CLOSED' }, (p) => p !== 'result.view')).toEqual([
      'overview',
      'questions',
    ]);
  });
});

describe('exam hub routing', () => {
  it('bare exam URL opens the overview', async () => {
    get.mockResolvedValue(exam('DRAFT'));
    renderAt('/admin/exams/5');
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent('/admin/exams/5/overview'),
    );
    expect(await screen.findByRole('heading', { name: 'Physics Mid-Term' })).toBeInTheDocument();
  });

  it('unknown tab redirects to overview', async () => {
    get.mockResolvedValue(exam('DRAFT'));
    renderAt('/admin/exams/5/foo');
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent('/admin/exams/5/overview'),
    );
  });

  it('not-permitted tab redirects to overview', async () => {
    get.mockResolvedValue(exam('LIVE'));
    renderAt('/admin/exams/5/settings');
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent('/admin/exams/5/overview'),
    );
  });

  it('old monitor URL redirects to the hub', async () => {
    get.mockResolvedValue(exam('LIVE'));
    renderAt('/admin/monitoring/5');
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent('/admin/exams/5/monitor'),
    );
    expect(await screen.findByText('monitor body 5')).toBeInTheDocument();
  });

  it('old monitor URL of a finished exam lands on its results', async () => {
    get.mockResolvedValue(exam('CLOSED'));
    renderAt('/admin/monitoring/5');
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent('/admin/exams/5/results'),
    );
  });

  it('old results and analytics URLs redirect', async () => {
    get.mockResolvedValue(exam('CLOSED'));
    renderAt('/staff/results/5');
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent('/staff/exams/5/results'),
    );
  });

  it('old analytics URL redirects', async () => {
    get.mockResolvedValue(exam('CLOSED'));
    renderAt('/staff/results/5/analytics');
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent('/staff/exams/5/analytics'),
    );
  });

  it('old edit URL redirects to settings', async () => {
    get.mockResolvedValue(exam('DRAFT'));
    renderAt('/admin/exams/5/edit');
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent('/admin/exams/5/settings'),
    );
    expect(await screen.findByText('settings body 5')).toBeInTheDocument();
  });

  it('clicking a tab updates the URL', async () => {
    get.mockResolvedValue(exam('CLOSED'));
    renderAt('/admin/exams/5/overview');
    await userEvent.click(await screen.findByRole('tab', { name: /Results/ }));
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent('/admin/exams/5/results'),
    );
    expect(await screen.findByText('results body 5')).toBeInTheDocument();
  });

  it('shows Publish only for a DRAFT with exam.publish', async () => {
    get.mockResolvedValue(exam('DRAFT'));
    renderAt('/admin/exams/5/overview');
    expect(await screen.findByRole('button', { name: 'Publish' })).toBeInTheDocument();
  });

  it('hides Publish once published', async () => {
    get.mockResolvedValue(exam('PUBLISHED'));
    renderAt('/admin/exams/5/overview');
    await screen.findByRole('heading', { name: 'Physics Mid-Term' });
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
  });

  it('live exam offers Open monitor', async () => {
    get.mockResolvedValue(exam('LIVE'));
    renderAt('/admin/exams/5/overview');
    expect(await screen.findByRole('link', { name: /Open monitor/ })).toHaveAttribute(
      'href',
      '/admin/exams/5/monitor',
    );
  });
});

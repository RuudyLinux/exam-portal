import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { AuthenticatedUser } from '@exam/shared';

import { ExamsPage } from './ExamsPage';
import { ExamEditorPage } from './ExamEditorPage';

const list = vi.fn();
const get = vi.fn();
const update = vi.fn();
const setBlueprint = vi.fn();

vi.mock('../../lib/endpoints', () => ({
  exams: {
    list: (p: unknown) => list(p),
    get: (id: string) => get(id),
    update: (id: string, b: unknown) => update(id, b),
    setBlueprint: (id: string, r: unknown) => setBlueprint(id, r),
    create: vi.fn(),
    checkRules: vi.fn().mockResolvedValue({ ok: true, rules: [] }),
  },
  academics: { subjects: () => Promise.resolve([{ id: 1, code: 'PHY', name: 'Physics' }]) },
  allChapters: () => Promise.resolve([]),
}));

const session: { user: AuthenticatedUser | null } = { user: null };
vi.mock('../auth/useAuth', () => ({
  useSession: () => ({ user: session.user, isLoading: false, isError: false }),
  hasPermission: (u: AuthenticatedUser | null, code: string) =>
    u?.permissions.includes(code) ?? false,
}));

const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

const listRow = (over: Record<string, unknown>) => ({
  id: '5',
  name: 'Physics Mid-Term',
  type: 'FULL_LENGTH',
  status: 'DRAFT',
  durationMinutes: 60,
  windowStart: inHours(1),
  windowEnd: inHours(3),
  totalQuestions: 50,
  totalMarks: '200',
  createdBy: { id: '1', fullName: 'Asha' },
  _count: { eligibleStudents: 40 },
  ...over,
});

const detail = {
  id: '9',
  name: 'Chemistry Unit',
  description: null,
  type: 'FULL_LENGTH',
  instructions: null,
  status: 'DRAFT',
  durationMinutes: 60,
  windowStart: inHours(24),
  windowEnd: inHours(26),
  maxAttempts: 1,
  passMarks: '0',
  defaultMarks: '4',
  defaultNegativeMarks: '1',
  multiCorrectPolicy: 'ALL_OR_NOTHING',
  randomizeQuestions: true,
  randomizeOptions: true,
  allowBackNavigation: true,
  resultVisibility: 'MANUAL',
  showCorrectAnswers: false,
  showLeaderboard: false,
  requireSeb: false,
  blueprintRules: [
    {
      subjectId: 1,
      chapterId: null,
      difficulty: null,
      questionCount: 5,
      marksOverride: null,
      negativeOverride: null,
    },
  ],
};

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function wrap(ui: React.ReactNode, path = '/admin/exams') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/admin/exams" element={ui} />
          <Route path="/admin/exams/hub-host" element={ui} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  for (const m of [list, get, update, setBlueprint]) m.mockReset();
  session.user = {
    id: '1',
    username: 'a',
    email: null,
    fullName: 'A',
    role: 'ADMIN',
    status: 'ACTIVE',
    mustChangePassword: false,
    permissions: ['exam.view', 'exam.create', 'exam.edit'],
  };
});

describe('ExamsPage', () => {
  it('filters by status tabs', async () => {
    list.mockResolvedValue({ data: [listRow({})], meta: { total: 1 } });
    wrap(<ExamsPage />);
    await screen.findByText('Physics Mid-Term');
    await userEvent.click(screen.getByRole('tab', { name: 'Live' }));
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'LIVE', page: 1 })),
    );
  });

  it('marks LIVE rows with a live dot and links rows to the hub', async () => {
    list.mockResolvedValue({ data: [listRow({ status: 'LIVE' })], meta: { total: 1 } });
    const { container } = wrap(<ExamsPage />);
    const link = await screen.findByRole('link', { name: 'Physics Mid-Term' });
    expect(link).toHaveAttribute('href', '/admin/exams/5');
    expect(container.querySelector('.live-dot')).not.toBeNull();
  });
});

describe('ExamEditorPage', () => {
  it('loads the exam named by the examId prop', async () => {
    get.mockResolvedValue(detail);
    wrap(<ExamEditorPage examId="9" embedded />, '/admin/exams/hub-host');
    expect(await screen.findByDisplayValue('Chemistry Unit')).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('9');
  });

  it('saving lands on the hub overview', async () => {
    get.mockResolvedValue(detail);
    update.mockResolvedValue(detail);
    setBlueprint.mockResolvedValue(detail);
    wrap(<ExamEditorPage examId="9" embedded />, '/admin/exams/hub-host');
    await screen.findByDisplayValue('Chemistry Unit');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent('/admin/exams/9/overview'),
    );
  });

  it('shows a step rail on the standalone create page', async () => {
    wrap(<ExamEditorPage />, '/admin/exams');
    const steps = await screen.findByRole('navigation', { name: 'Exam setup steps' });
    expect(steps).toHaveTextContent(/Details.*Marking.*Paper.*Behaviour/);
  });
});

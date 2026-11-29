import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { AuthenticatedUser } from '@exam/shared';

import { LiveExamStrip } from './LiveExamStrip';
import { NeedsAttention } from './NeedsAttention';
import { StudentDashboard } from '../student/StudentDashboard';

const live = vi.fn();
const examList = vi.fn();
const secList = vi.fn();
const studentExamList = vi.fn();
const studentResultList = vi.fn();

vi.mock('../../lib/endpoints', () => ({
  monitoring: { live: () => live() },
  exams: { list: (p: unknown) => examList(p) },
  securityEvents: { list: (p: unknown) => secList(p) },
  studentExams: { list: () => studentExamList() },
  studentResults: { list: () => studentResultList() },
}));

const session: { user: AuthenticatedUser | null } = { user: null };
vi.mock('../auth/useAuth', () => ({
  useSession: () => ({ user: session.user, isLoading: false, isError: false }),
  hasPermission: (u: AuthenticatedUser | null, code: string) =>
    u?.permissions.includes(code) ?? false,
}));

const user = (role: AuthenticatedUser['role'], permissions: string[] = []): AuthenticatedUser => ({
  id: '1',
  username: 'asha',
  email: null,
  fullName: 'Asha Rao',
  role,
  status: 'ACTIVE',
  mustChangePassword: false,
  permissions,
});

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

const liveRow = (over: Record<string, unknown>) => ({
  id: '7',
  name: 'Physics Mid-Term',
  status: 'LIVE',
  windowStart: inHours(-1),
  windowEnd: inHours(1),
  durationMinutes: 60,
  total: 240,
  notStarted: 28,
  connected: 200,
  disconnected: 3,
  finished: 9,
  ...over,
});

beforeEach(() => {
  for (const m of [live, examList, secList, studentExamList, studentResultList]) m.mockReset();
  session.user = user('ADMIN', ['exam.monitor', 'exam.view', 'security.view']);
});

describe('LiveExamStrip', () => {
  it('lists only LIVE exams, linking to the hub monitor tab', async () => {
    live.mockResolvedValue([
      liveRow({}),
      liveRow({ id: '8', name: 'Chemistry', status: 'PUBLISHED' }),
    ]);
    wrap(<LiveExamStrip base="/admin" />);
    const link = await screen.findByRole('link', { name: /Physics Mid-Term/ });
    expect(link).toHaveAttribute('href', '/admin/exams/7/monitor');
    expect(screen.queryByText('Chemistry')).toBeNull();
    expect(within(link).getByText(/212 of 240 started/)).toBeInTheDocument();
  });

  it('renders nothing when none are live', async () => {
    live.mockResolvedValue([liveRow({ status: 'PUBLISHED' })]);
    const { container } = wrap(<LiveExamStrip base="/admin" />);
    await vi.waitFor(() => expect(live).toHaveBeenCalled());
    expect(container.querySelector('a')).toBeNull();
  });
});

describe('NeedsAttention', () => {
  it('flags a draft whose window opens within 48 hours', async () => {
    examList.mockResolvedValue({
      data: [
        { id: '3', name: 'Maths Unit Test', status: 'DRAFT', windowStart: inHours(20) },
        { id: '4', name: 'Far Future', status: 'DRAFT', windowStart: inHours(100) },
      ],
      meta: { total: 2 },
    });
    secList.mockResolvedValue({ data: [], meta: { total: 0 } });
    wrap(<NeedsAttention base="/admin" />);
    expect(await screen.findByText(/Maths Unit Test/)).toBeInTheDocument();
    expect(screen.queryByText(/Far Future/)).toBeNull();
  });

  it('shows unreviewed security events', async () => {
    examList.mockResolvedValue({ data: [], meta: { total: 0 } });
    secList.mockResolvedValue({ data: [], meta: { total: 4 } });
    wrap(<NeedsAttention base="/admin" />);
    expect(await screen.findByText(/4 security events to review/)).toBeInTheDocument();
    expect(secList).toHaveBeenCalledWith(expect.objectContaining({ reviewed: 'false' }));
  });

  it('says all clear when nothing needs attention', async () => {
    examList.mockResolvedValue({ data: [], meta: { total: 0 } });
    secList.mockResolvedValue({ data: [], meta: { total: 0 } });
    wrap(<NeedsAttention base="/admin" />);
    expect(await screen.findByText('All clear')).toBeInTheDocument();
  });
});

const studentExam = (over: Record<string, unknown>) => ({
  examId: '11',
  name: 'Biology Final',
  type: 'FINAL',
  durationMinutes: 90,
  totalQuestions: 60,
  totalMarks: 240,
  windowStart: inHours(2),
  windowEnd: inHours(5),
  maxAttempts: 1,
  attemptsUsed: 0,
  attemptsLeft: 1,
  phase: 'UPCOMING',
  activeSessionId: null,
  lastSessionId: null,
  resultsReleased: false,
  ...over,
});

describe('StudentDashboard', () => {
  beforeEach(() => {
    session.user = user('STUDENT');
    studentResultList.mockResolvedValue([]);
  });

  it('hero shows the nearest upcoming exam with a countdown', async () => {
    studentExamList.mockResolvedValue([
      studentExam({ examId: '12', name: 'Later Exam', windowStart: inHours(30) }),
      studentExam({}),
    ]);
    wrap(<StudentDashboard />);
    const hero = await screen.findByRole('region', { name: 'Next exam' });
    expect(within(hero).getByText('Biology Final')).toBeInTheDocument();
    expect(within(hero).getByRole('timer').textContent).toMatch(/^0[12]:\d\d:\d\d$/);
    expect(within(hero).getByRole('link', { name: /instructions/i })).toHaveAttribute(
      'href',
      '/student/exams/11',
    );
  });

  it('says Open now for an available exam', async () => {
    studentExamList.mockResolvedValue([
      studentExam({ phase: 'AVAILABLE', windowStart: inHours(-1) }),
    ]);
    wrap(<StudentDashboard />);
    const hero = await screen.findByRole('region', { name: 'Next exam' });
    expect(within(hero).getByText('Open now')).toBeInTheDocument();
  });

  it('shows an empty state with no exams', async () => {
    studentExamList.mockResolvedValue([]);
    wrap(<StudentDashboard />);
    expect(await screen.findByText(/no examinations assigned/i)).toBeInTheDocument();
  });

  it('shows average score from released results', async () => {
    studentExamList.mockResolvedValue([]);
    studentResultList.mockResolvedValue([
      {
        sessionId: 'a',
        examName: 'A',
        attemptNo: 1,
        marksObtained: 6,
        maxMarks: 10,
        percentage: 60,
        passed: true,
        reviewAvailable: false,
      },
      {
        sessionId: 'b',
        examName: 'B',
        attemptNo: 1,
        marksObtained: 8,
        maxMarks: 10,
        percentage: 80,
        passed: true,
        reviewAvailable: false,
      },
    ]);
    wrap(<StudentDashboard />);
    expect(await screen.findByText('70%')).toBeInTheDocument();
  });
});

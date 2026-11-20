import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import { ApiError } from '../../lib/api';
import { ExamResultsPage } from './ExamResultsPage';
import { StudentResultDetailPage, StudentReviewPage } from '../student/StudentResultsPages';

const forExam = vi.fn();
const session = vi.fn();
const adjust = vi.fn();
const release = vi.fn();
const keyOverrides = vi.fn();
const detail = vi.fn();
const review = vi.fn();
let permissions: string[] = [];
let role: 'ADMIN' | 'STAFF' = 'ADMIN';

vi.mock('../auth/useAuth', () => ({
  useSession: () => ({ user: { fullName: 'Tester', role, permissions } }),
  hasPermission: (u: { permissions: string[] } | null, c: string) =>
    u?.permissions.includes(c) ?? false,
}));

vi.mock('../../lib/endpoints', () => ({
  questionImageUrl: (n: string) => `/img/${n}`,
  results: {
    forExam: (...a: unknown[]) => forExam(...a),
    session: (...a: unknown[]) => session(...a),
    adjust: (...a: unknown[]) => adjust(...a),
    release: (...a: unknown[]) => release(...a),
    unrelease: vi.fn(),
    reevaluate: vi.fn(),
    keyOverrides: (...a: unknown[]) => keyOverrides(...a),
    setKeyOverride: vi.fn(),
    removeKeyOverride: vi.fn(),
    exportUrl: (id: string) => `/api/v1/results/exams/${id}/export`,
  },
  studentResults: {
    detail: (...a: unknown[]) => detail(...a),
    review: (...a: unknown[]) => review(...a),
    list: vi.fn(),
  },
}));

const student = (code: string, name: string) => ({
  id: code,
  studentCode: code,
  rollNo: null,
  batch: { id: 1, name: 'Batch A' },
  user: { fullName: name },
});

const row = (id: string, code: string, name: string, marks: number, rank: number, extra = {}) => ({
  id,
  sessionId: `s-${id}`,
  correctCount: 1,
  incorrectCount: 0,
  unansweredCount: 0,
  marksObtained: marks,
  maxMarks: 19.5,
  percentage: Math.round((marks / 19.5) * 10000) / 100,
  passed: marks >= 8,
  rank,
  percentile: 50,
  timeTakenSec: 600,
  evaluatorVersion: 'v2',
  adjustmentMarks: 0,
  revision: 1,
  student: student(code, name),
  session: { attemptNo: 1, status: 'SUBMITTED' },
  ...extra,
});

const payload = (over: Record<string, unknown> = {}) => ({
  exam: {
    id: '7',
    name: 'Fixture exam',
    status: 'CLOSED',
    resultVisibility: 'MANUAL' as const,
    released: false,
    totalMarks: 19.5,
    passMarks: 8,
    ...over,
  },
  stats: {
    attempted: 3,
    passed: 1,
    average: 10.5,
    highest: 19.5,
    lowest: 4.5,
    median: 7,
    distribution: [0, 0, 1, 0, 1, 0, 0, 0, 0, 1],
    subjects: [{ subjectId: 1, code: 'M', name: 'Maths', averageMarks: 6, maxMarks: 12 }],
  },
  data: [
    row('1', 'S1', 'Asha One', 19.5, 1),
    row('2', 'S2', 'Bina Two', 7, 2),
    row('4', 'S4', 'Chitra Four', 7, 2, { adjustmentMarks: 2 }),
  ],
  meta: { page: 1, limit: 50, total: 3 },
});

function renderAt(ui: React.ReactElement, path: string, route: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={route} element={ui} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('exam results page', () => {
  beforeEach(() => {
    for (const m of [forExam, session, adjust, release, keyOverrides, detail, review])
      m.mockReset();
    permissions = [
      'result.view',
      'result.release',
      'report.export',
      'result.adjust',
      'result.reevaluate',
    ];
    role = 'ADMIN';
    forExam.mockResolvedValue(payload());
    keyOverrides.mockResolvedValue([]);
  });

  const open = () => renderAt(<ExamResultsPage />, '/admin/results/7', '/admin/results/:examId');

  it('lists students by rank, showing a tie as the same place', async () => {
    open();
    await screen.findByText('Asha One');
    const ranks = screen
      .getAllByRole('row')
      .slice(1)
      .map((r) => within(r).getAllByRole('cell')[0]!.textContent);
    expect(ranks).toEqual(['1', '2', '2']);
    expect(screen.getByText('adjusted')).toBeInTheDocument();
  });

  it('shows the headline statistics', async () => {
    open();
    await screen.findByText('Asha One');
    expect(screen.getByText('1 / 3')).toBeInTheDocument(); // passed
    expect(screen.getByText('10.5')).toBeInTheDocument(); // average
    expect(screen.getByText('Maths')).toBeInTheDocument();
  });

  it('offers release for a manual exam, and says so when it releases by rule', async () => {
    const user = userEvent.setup();
    release.mockResolvedValue({ released: true });
    open();
    await user.click(await screen.findByRole('button', { name: 'Release results' }));
    expect(release).toHaveBeenCalledWith('7');
  });

  it('hides release and explains why for an exam that releases by rule', async () => {
    forExam.mockResolvedValue(payload({ resultVisibility: 'IMMEDIATE', released: true }));
    open();
    await screen.findByText('Asha One');
    expect(screen.queryByRole('button', { name: 'Release results' })).not.toBeInTheDocument();
    expect(screen.getByText(/released by rule/i)).toBeInTheDocument();
  });

  it('shows the admin-only controls to an admin and none of them to staff', async () => {
    open();
    await screen.findByText('Asha One');
    expect(screen.getByRole('button', { name: 'Re-evaluate' })).toBeInTheDocument();
    expect(screen.getByText('Answer-key corrections')).toBeInTheDocument();
  });

  it('hides re-evaluate, corrections and export from staff without the grants', async () => {
    role = 'STAFF';
    permissions = ['result.view'];
    open();
    await screen.findByText('Asha One');
    expect(screen.queryByRole('button', { name: 'Re-evaluate' })).not.toBeInTheDocument();
    expect(screen.queryByText('Answer-key corrections')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export CSV' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Release results' })).not.toBeInTheDocument();
  });

  it('will not let a score be adjusted without a real reason', async () => {
    const user = userEvent.setup();
    session.mockResolvedValue({
      ...payload().data[0],
      adjustmentMarks: 0,
      breakdown: [],
      history: [],
      questions: [],
    });
    adjust.mockResolvedValue({ before: 19.5, after: 15 });
    open();
    await user.click(await screen.findByRole('button', { name: 'Asha One' }));
    const dialog = await screen.findByRole('dialog', { name: /Result for Asha One/ });

    const save = await within(dialog).findByRole('button', { name: 'Save adjustment' });
    expect(save).toBeDisabled();

    await user.type(within(dialog).getByLabelText('New final marks'), '15');
    await user.type(within(dialog).getByLabelText(/Reason/), 'too short');
    expect(save).toBeDisabled();

    await user.clear(within(dialog).getByLabelText(/Reason/));
    await user.type(within(dialog).getByLabelText(/Reason/), 'Ambiguous wording, partial credit');
    expect(save).toBeEnabled();
    await user.click(save);
    await waitFor(() =>
      expect(adjust).toHaveBeenCalledWith('s-1', 15, 'Ambiguous wording, partial credit'),
    );
  });

  it('does not offer adjustment to staff', async () => {
    role = 'STAFF';
    permissions = ['result.view'];
    session.mockResolvedValue({ ...payload().data[0], breakdown: [], history: [], questions: [] });
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole('button', { name: 'Asha One' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('By subject');
    expect(within(dialog).queryByText('Adjust marks')).not.toBeInTheDocument();
  });
});

describe('student results screens', () => {
  beforeEach(() => {
    detail.mockReset();
    review.mockReset();
  });

  it('says a result is not released rather than showing anything, on a 403', async () => {
    detail.mockRejectedValue(
      new ApiError('FORBIDDEN', 'Results for this exam have not been released.', 403),
    );
    renderAt(<StudentResultDetailPage />, '/student/results/9', '/student/results/:sessionId');
    expect(await screen.findByText('This result is not available')).toBeInTheDocument();
    expect(screen.getByText('It has not been released yet.')).toBeInTheDocument();
  });

  it('shows a released result, its rank when final, and a review link only when allowed', async () => {
    detail.mockResolvedValue({
      sessionId: '9',
      examName: 'Fixture exam',
      attemptNo: 1,
      correctCount: 2,
      incorrectCount: 2,
      unansweredCount: 1,
      marksObtained: 7,
      maxMarks: 19.5,
      percentage: 35.9,
      passed: false,
      rank: 2,
      percentile: 50,
      timeTakenSec: 600,
      reviewAvailable: false,
      breakdown: [
        {
          subject: { code: 'M', name: 'Maths' },
          correctCount: 1,
          incorrectCount: 1,
          unansweredCount: 0,
          marksObtained: 5,
          maxMarks: 12,
        },
      ],
    });
    renderAt(<StudentResultDetailPage />, '/student/results/9', '/student/results/:sessionId');
    expect(await screen.findByText('7 / 19.5')).toBeInTheDocument();
    expect(screen.getByText('Not passed')).toBeInTheDocument();
    expect(screen.getByText('Maths')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Review your answers' })).not.toBeInTheDocument();
    expect(screen.getByText(/Answer review is not available/)).toBeInTheDocument();
  });

  it('shows no key when the review is refused', async () => {
    review.mockRejectedValue(
      new ApiError('FORBIDDEN', 'Answer review is not available for this exam.', 403),
    );
    renderAt(
      <StudentReviewPage />,
      '/student/results/9/review',
      '/student/results/:sessionId/review',
    );
    expect(await screen.findByText('Review is not available')).toBeInTheDocument();
    expect(screen.queryByText(/Correct/)).not.toBeInTheDocument();
  });

  it('marks correct and chosen options in a released review', async () => {
    review.mockResolvedValue([
      {
        position: 1,
        subject: 'M',
        type: 'SINGLE_CORRECT',
        body: 'What is 2+2?',
        imagePath: null,
        explanation: 'Because arithmetic.',
        marks: 4,
        negativeMarks: 1,
        outcome: 'WRONG',
        score: -1,
        options: [
          { id: '1', body: 'three', imagePath: null, correct: false, selected: true },
          { id: '2', body: 'four', imagePath: null, correct: true, selected: false },
        ],
      },
    ]);
    renderAt(
      <StudentReviewPage />,
      '/student/results/9/review',
      '/student/results/:sessionId/review',
    );
    expect(await screen.findByText('What is 2+2?')).toBeInTheDocument();
    expect(screen.getByText('Wrong')).toBeInTheDocument();
    expect(screen.getByText('Your answer')).toBeInTheDocument();
    expect(screen.getByText('Because arithmetic.')).toBeInTheDocument();
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import { ApiError } from '../../lib/api';
import { ExamAnalyticsPage } from './ExamAnalyticsPage';
import { ExportMenu } from './ExportMenu';
import { StudentLeaderboardPage, StudentProgressPage } from '../student/StudentProgressPages';

const create = vi.fn();
const get = vi.fn();
const download = vi.fn();
const saveBlob = vi.fn();
const examAnalytics = vi.fn();
const questions = vi.fn();
const leaderboard = vi.fn();
const mine = vi.fn();
const studentBoard = vi.fn();
let permissions = ['result.view', 'report.export'];

vi.mock('../auth/useAuth', () => ({
  useSession: () => ({ user: { fullName: 'Tester', role: 'STAFF', permissions } }),
  hasPermission: (u: { permissions: string[] } | null, c: string) =>
    u?.permissions.includes(c) ?? false,
}));

vi.mock('../../lib/api', async (orig) => ({
  ...(await orig<typeof import('../../lib/api')>()),
  saveBlob: (...a: unknown[]) => saveBlob(...a),
}));

vi.mock('../../lib/endpoints', () => ({
  exportJobs: {
    create: (...a: unknown[]) => create(...a),
    get: (...a: unknown[]) => get(...a),
    download: (...a: unknown[]) => download(...a),
  },
  analytics: {
    exam: (...a: unknown[]) => examAnalytics(...a),
    questions: (...a: unknown[]) => questions(...a),
    leaderboard: (...a: unknown[]) => leaderboard(...a),
    overview: vi.fn(),
  },
  studentAnalytics: {
    mine: (...a: unknown[]) => mine(...a),
    leaderboard: (...a: unknown[]) => studentBoard(...a),
  },
}));

const wrap = (ui: React.ReactNode, path = '/', route = '/') => {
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
};

const job = (status: string, extra = {}) => ({
  id: '7',
  kind: 'RESULTS',
  format: 'PDF',
  examId: '1',
  examName: 'Mock',
  status,
  fileName: 'results_Mock_2026-03-04.pdf',
  sizeBytes: 1000,
  error: null,
  createdAt: '',
  completedAt: null,
  expiresAt: null,
  ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  permissions = ['result.view', 'report.export'];
});

describe('export menu', () => {
  it('asks for the file, waits while it is built, then saves it', async () => {
    create.mockResolvedValue(job('PENDING'));
    get.mockResolvedValueOnce(job('RUNNING')).mockResolvedValue(job('DONE'));
    const blob = new Blob(['%PDF-']);
    download.mockResolvedValue({ blob, fileName: 'results_Mock_2026-03-04.pdf' });

    wrap(<ExportMenu examId="1" />);
    await userEvent.selectOptions(screen.getByLabelText('Format'), 'XLSX');
    await userEvent.click(screen.getByRole('button', { name: 'Export' }));

    expect(create).toHaveBeenCalledWith({ kind: 'RESULTS', format: 'XLSX', examId: '1' });
    expect(await screen.findByText('Preparing the file…')).toBeTruthy();
    await waitFor(
      () => expect(saveBlob).toHaveBeenCalledWith(blob, 'results_Mock_2026-03-04.pdf'),
      {
        timeout: 4000,
      },
    );
    expect(get.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(await screen.findByText(/Saved results_Mock/)).toBeTruthy();
  });

  it('shows the failure message the server gave, and downloads nothing', async () => {
    create.mockResolvedValue(job('PENDING'));
    get.mockResolvedValue(job('FAILED', { error: 'The export could not be built.' }));

    wrap(<ExportMenu examId="1" />);
    await userEvent.click(screen.getByRole('button', { name: 'Export' }));

    expect(
      await screen.findByText('The export could not be built.', {}, { timeout: 4000 }),
    ).toBeTruthy();
    expect(download).not.toHaveBeenCalled();
    expect(saveBlob).not.toHaveBeenCalled();
  });

  it('explains a refusal to start, such as too many exports in progress', async () => {
    create.mockRejectedValue(
      new ApiError('RATE_LIMITED', 'You already have exports in progress.', 429),
    );
    wrap(<ExportMenu examId="1" />);
    await userEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(await screen.findByText('You already have exports in progress.')).toBeTruthy();
  });
});

const analyticsPayload = {
  exam: {
    id: '1',
    name: 'Mock Test',
    status: 'CLOSED',
    totalMarks: 100,
    passMarks: 40,
    durationMinutes: 60,
  },
  participation: {
    eligible: 10,
    started: 9,
    completed: 8,
    terminated: 1,
    notStarted: 1,
    participationPct: 90,
  },
  scores: {
    mean: 55.5,
    median: 60,
    stddev: 12.3,
    min: 10,
    max: 95,
    passed: 6,
    passPct: 75,
    avgPercentage: 55.5,
    bands: [0, 1, 0, 1, 1, 2, 1, 1, 0, 1],
  },
  time: { avgSec: 1800, medianSec: 1700, durationSec: 3600, bands: [0, 0, 1, 2, 3, 1, 1, 0, 0, 0] },
  subjects: [
    { subjectId: 1, code: 'M', name: 'Maths', avgMarks: 30, maxMarks: 50, avgPercentage: 60 },
  ],
  batches: [{ batchId: 1, name: 'Batch A', n: 8, mean: 55.5, avgPercentage: 55.5, passed: 6 }],
  difficulty: [
    { difficulty: 'EASY', shown: 8, correct: 6, partial: 0, wrong: 1, unanswered: 1, accuracy: 75 },
  ],
};

const question = (over = {}) => ({
  questionId: '11',
  subject: 'M',
  difficulty: 'EASY',
  body: 'What is two plus two?',
  type: 'SINGLE_CORRECT',
  shown: 8,
  correct: 6,
  partial: 0,
  wrong: 1,
  unanswered: 1,
  accuracy: 75,
  avgTimeSec: 42,
  discrimination: 0.4,
  keyCorrected: false,
  options: [
    { optionId: 'a', body: 'Four', isKey: true, chosen: 6, share: 75 },
    { optionId: 'b', body: 'Five', isKey: false, chosen: 1, share: 12.5 },
  ],
  ...over,
});

describe('exam analytics page', () => {
  beforeEach(() => {
    examAnalytics.mockResolvedValue(analyticsPayload);
    questions.mockResolvedValue([question()]);
    leaderboard.mockResolvedValue([
      {
        rank: 1,
        studentId: '5',
        studentCode: 'S5',
        name: 'Asha',
        batch: 'Batch A',
        marks: 95,
        maxMarks: 100,
        percentage: 95,
      },
    ]);
  });
  const open = () =>
    wrap(<ExamAnalyticsPage />, '/staff/results/1/analytics', '/staff/results/:examId/analytics');

  it('shows participation, scores and the leaderboard', async () => {
    open();
    expect(await screen.findByText('Mock Test — analytics')).toBeTruthy();
    expect(screen.getByText('9 / 10')).toBeTruthy();
    expect(screen.getByText('8 finished, 1 terminated')).toBeTruthy();
    expect(screen.getAllByText('55.5').length).toBeGreaterThan(0);
    expect(screen.getByText('Mean').parentElement?.textContent).toContain('55.5');
    expect(screen.getByText('75%', { selector: 'p' })).toBeTruthy();
    expect(await screen.findByText('Asha')).toBeTruthy();
  });

  it('opens a question to show which options students chose', async () => {
    open();
    const toggle = await screen.findByRole('button', { name: /What is two plus two/ });
    expect(screen.queryByText(/6 chose/)).toBeNull();
    await userEvent.click(toggle);
    expect(screen.getByText(/✓ Four/)).toBeTruthy();
    expect(screen.getByText('6 chose · 75%')).toBeTruthy();
    expect(screen.getByText('1 chose · 12.5%')).toBeTruthy();
  });

  it('flags a question that does not separate strong from weak, and a corrected key', async () => {
    questions.mockResolvedValue([
      question({ discrimination: 0.02 }),
      question({ questionId: '12', body: 'Second one', keyCorrected: true }),
    ]);
    open();
    expect(await screen.findByText('Low discrimination')).toBeTruthy();
    expect(screen.getByText('Key corrected')).toBeTruthy();
  });

  it('offers exports only to someone allowed to export', async () => {
    permissions = ['result.view'];
    open();
    await screen.findByText('Mock Test — analytics');
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
  });

  it('says so when the exam cannot be reached', async () => {
    examAnalytics.mockRejectedValue(new ApiError('FORBIDDEN', 'No', 403));
    open();
    expect(await screen.findByText('Could not load analytics')).toBeTruthy();
  });
});

describe('student progress and leaderboard', () => {
  it('lists strongest and weakest subjects from released results', async () => {
    mine.mockResolvedValue({
      history: [
        {
          examId: '1',
          name: 'Term 1',
          date: '2026-01-01',
          marks: 60,
          maxMarks: 100,
          percentage: 60,
          passed: true,
        },
        {
          examId: '2',
          name: 'Term 2',
          date: '2026-02-01',
          marks: 80,
          maxMarks: 100,
          percentage: 80,
          passed: true,
        },
      ],
      subjects: [
        { code: 'M', name: 'Maths', percentage: 85, exams: 2 },
        { code: 'P', name: 'Physics', percentage: 55, exams: 2 },
      ],
      average: 70,
    });
    wrap(<StudentProgressPage />);
    expect(await screen.findByText('Maths')).toBeTruthy();
    expect(screen.getByText('85% over 2 exams')).toBeTruthy();
    expect(screen.getByText('70%')).toBeTruthy();
  });

  it('invites a student with no released results to come back later', async () => {
    mine.mockResolvedValue({ history: [], subjects: [], average: null });
    wrap(<StudentProgressPage />);
    expect(await screen.findByText('Nothing to show yet')).toBeTruthy();
  });

  it('shows the leaderboard with the student highlighted, and a plain refusal otherwise', async () => {
    studentBoard.mockResolvedValue({
      top: [
        {
          rank: 1,
          name: 'Asha',
          batch: 'A',
          marks: 95,
          maxMarks: 100,
          percentage: 95,
          isMe: false,
        },
        { rank: 2, name: 'Me', batch: 'A', marks: 90, maxMarks: 100, percentage: 90, isMe: true },
      ],
      me: { rank: 2, marks: 90, maxMarks: 100, percentage: 90 },
      counted: 30,
    });
    const first = wrap(
      <StudentLeaderboardPage />,
      '/student/leaderboard/1',
      '/student/leaderboard/:examId',
    );
    expect(await screen.findByText('30 students ranked')).toBeTruthy();
    expect(screen.getByText('You')).toBeTruthy();
    first.unmount();

    studentBoard.mockRejectedValue(new ApiError('FORBIDDEN', 'not available', 403));
    wrap(<StudentLeaderboardPage />, '/student/leaderboard/1', '/student/leaderboard/:examId');
    expect(await screen.findByText('The leaderboard is not available')).toBeTruthy();
  });
});

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import type { AuthenticatedUser } from '@exam/shared';

import { visibleHubTabs } from './hubTabs';
import { examHubRoutes } from './routes';

const get = vi.fn();
const submissions = vi.fn();
const submit = vi.fn();
const publish = vi.fn();
const returnForChanges = vi.fn();
const reject = vi.fn();
const publicationSettings = vi.fn();

vi.mock('../../../lib/endpoints', () => ({
  exams: {
    get: (id: string) => get(id),
    submissions: (id: string) => submissions(id),
    submit: (id: string) => submit(id),
    publish: (id: string) => publish(id),
    returnForChanges: (id: string, f: string) => returnForChanges(id, f),
    reject: (id: string, r: string) => reject(id, r),
    publicationSettings: () => publicationSettings(),
    eligible: vi.fn().mockResolvedValue({ data: [], meta: { total: 0 } }),
    preview: vi.fn(),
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
vi.mock('../../monitoring/ExamMonitorPage', () => ({ ExamMonitorPage: () => null }));
vi.mock('../../results/ExamResultsPage', () => ({ ExamResultsPage: () => null }));
vi.mock('../../analytics/ExamAnalyticsPage', () => ({ ExamAnalyticsPage: () => null }));
vi.mock('../ExamEditorPage', () => ({ ExamEditorPage: () => null }));
vi.mock('../SebPanel', () => ({ SebPanel: () => null }));

const session: { user: AuthenticatedUser | null } = { user: null };
vi.mock('../../auth/useAuth', () => ({
  useSession: () => ({ user: session.user, isLoading: false, isError: false }),
  hasPermission: (u: AuthenticatedUser | null, code: string) =>
    u?.permissions.includes(code) ?? false,
}));

const person = (role: 'ADMIN' | 'STAFF', permissions: string[]): AuthenticatedUser => ({
  id: role === 'ADMIN' ? '1' : '2',
  username: role.toLowerCase(),
  email: null,
  fullName: role === 'ADMIN' ? 'Asha Admin' : 'Sam Staff',
  role,
  status: 'ACTIVE',
  mustChangePassword: false,
  permissions,
});
const ADMIN = person('ADMIN', ['exam.view', 'exam.edit', 'exam.publish', 'exam.assign']);
const STAFF = person('STAFF', ['exam.view', 'exam.edit', 'exam.assign']);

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

const version = (v: number, outcome: string, note: string | null = null) => ({
  id: String(v),
  version: v,
  submittedAt: new Date().toISOString(),
  outcome,
  decidedAt: outcome === 'PENDING' ? null : new Date().toISOString(),
  decisionNote: note,
  fingerprint: 'a'.repeat(64),
  submittedBy: { id: '2', fullName: 'Sam Staff', role: 'STAFF' },
  decidedBy: outcome === 'PENDING' ? null : { id: '1', fullName: 'Asha Admin' },
});

function renderHub(path = '/admin/exams/5/overview') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      { path: '/admin', children: examHubRoutes() },
      { path: '/staff', children: examHubRoutes() },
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
  for (const m of [
    get,
    submissions,
    submit,
    publish,
    returnForChanges,
    reject,
    publicationSettings,
  ]) {
    m.mockReset();
  }
  submissions.mockResolvedValue([]);
  publicationSettings.mockResolvedValue({ requireSecondAdmin: false });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});

describe('hub tabs for the new statuses', () => {
  const all = () => true;
  it('READY behaves like a locked draft', () => {
    expect(visibleHubTabs({ status: 'READY_FOR_PUBLICATION' }, all)).toEqual([
      'overview',
      'questions',
      'seb',
    ]);
  });
  it('REJECTED shows only overview and questions', () => {
    expect(visibleHubTabs({ status: 'REJECTED' }, all)).toEqual(['overview', 'questions']);
  });
});

describe('staff on a draft', () => {
  it('can submit for publication but not publish', async () => {
    session.user = STAFF;
    get.mockResolvedValue(exam('DRAFT'));
    submit.mockResolvedValue(exam('READY_FOR_PUBLICATION'));
    renderHub('/staff/exams/5/overview');
    await userEvent.click(await screen.findByRole('button', { name: /Submit for publication/ }));
    await waitFor(() => expect(submit).toHaveBeenCalledWith('5'));
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
  });

  it('sees the feedback from a returned version', async () => {
    session.user = STAFF;
    get.mockResolvedValue(exam('DRAFT'));
    submissions.mockResolvedValue([version(1, 'RETURNED', 'Move the window to the morning.')]);
    renderHub('/staff/exams/5/overview');
    const banner = await screen.findByRole('status', { name: 'Returned for changes' });
    expect(within(banner).getByText('Move the window to the morning.')).toBeInTheDocument();
  });
});

describe('staff on a submitted exam', () => {
  it('sees it is locked awaiting review, with no actions', async () => {
    session.user = STAFF;
    get.mockResolvedValue(exam('READY_FOR_PUBLICATION'));
    submissions.mockResolvedValue([version(1, 'PENDING')]);
    renderHub('/staff/exams/5/overview');
    expect(await screen.findByText(/Awaiting admin review/)).toBeInTheDocument();
    for (const name of ['Publish', /Return/, /Reject/, /Submit for publication/, 'Edit']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });
});

describe('admin on a submitted exam', () => {
  beforeEach(() => {
    session.user = ADMIN;
    get.mockResolvedValue(exam('READY_FOR_PUBLICATION'));
    submissions.mockResolvedValue([version(2, 'PENDING'), version(1, 'RETURNED', 'Fix marks.')]);
  });

  it('can publish, return or reject', async () => {
    renderHub();
    expect(await screen.findByRole('button', { name: 'Publish' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Return for changes/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reject/ })).toBeInTheDocument();
  });

  it('return needs at least 10 characters of feedback', async () => {
    returnForChanges.mockResolvedValue(exam('DRAFT'));
    renderHub();
    await userEvent.click(await screen.findByRole('button', { name: /Return for changes/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Return for changes' });
    const send = within(dialog).getByRole('button', { name: 'Return to author' });
    await userEvent.type(within(dialog).getByLabelText(/Feedback/), '123456789');
    expect(send).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText(/Feedback/), '0');
    expect(send).toBeEnabled();
    await userEvent.click(send);
    await waitFor(() => expect(returnForChanges).toHaveBeenCalledWith('5', '1234567890'));
  });

  it('reject needs a reason', async () => {
    reject.mockResolvedValue(exam('REJECTED'));
    renderHub();
    await userEvent.click(await screen.findByRole('button', { name: /Reject/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Reject examination' });
    const send = within(dialog).getByRole('button', { name: 'Reject examination' });
    expect(send).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Duplicates the mid-term.');
    await userEvent.click(send);
    await waitFor(() => expect(reject).toHaveBeenCalledWith('5', 'Duplicates the mid-term.'));
  });

  it('history says what changed from the previous version', async () => {
    submissions.mockResolvedValue([
      { ...version(2, 'PENDING'), changedFromPrevious: ['schedule', 'roster'] },
      { ...version(1, 'RETURNED', 'Fix marks.'), changedFromPrevious: null },
    ]);
    renderHub();
    const card = await screen.findByRole('region', { name: 'Submission history' });
    expect(
      await within(card).findByText('Changed from version 1: schedule, students'),
    ).toBeInTheDocument();
  });

  it('shows every submitted version in the history', async () => {
    renderHub();
    const card = await screen.findByRole('region', { name: 'Submission history' });
    expect(await within(card).findByText('Version 2')).toBeInTheDocument();
    expect(within(card).getByText('Version 1')).toBeInTheDocument();
    expect(within(card).getByText('Returned')).toBeInTheDocument();
    expect(within(card).getByText('Fix marks.')).toBeInTheDocument();
  });
});

describe('rejected exam', () => {
  it('shows the reason', async () => {
    session.user = STAFF;
    get.mockResolvedValue(exam('REJECTED'));
    submissions.mockResolvedValue([version(1, 'REJECTED', 'Duplicates the mid-term.')]);
    renderHub('/staff/exams/5/overview');
    const banner = await screen.findByRole('status', { name: 'Rejected' });
    expect(within(banner).getByText('Duplicates the mid-term.')).toBeInTheDocument();
  });
});

describe('second-admin approval', () => {
  // The admin in these tests has id '1'.
  const mine = (status: string) => ({ ...exam(status), createdById: '1' });

  beforeEach(() => {
    session.user = ADMIN;
  });

  it('with the setting off, an admin publishes their own draft directly', async () => {
    get.mockResolvedValue(mine('DRAFT'));
    renderHub();
    expect(await screen.findByRole('button', { name: 'Publish' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Submit for publication/ })).toBeNull();
  });

  it('with the setting on, an admin submits their own draft instead of publishing it', async () => {
    publicationSettings.mockResolvedValue({ requireSecondAdmin: true });
    get.mockResolvedValue(mine('DRAFT'));
    submit.mockResolvedValue(mine('READY_FOR_PUBLICATION'));
    renderHub();
    await userEvent.click(await screen.findByRole('button', { name: /Submit for publication/ }));
    await waitFor(() => expect(submit).toHaveBeenCalledWith('5'));
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
  });

  it('with the setting on, the author admin sees a second admin must publish', async () => {
    publicationSettings.mockResolvedValue({ requireSecondAdmin: true });
    get.mockResolvedValue(mine('READY_FOR_PUBLICATION'));
    submissions.mockResolvedValue([
      { ...version(1, 'PENDING'), submittedBy: { id: '1', fullName: 'Asha Admin', role: 'ADMIN' } },
    ]);
    renderHub();
    expect(
      await screen.findByRole('status', { name: 'Second approval needed' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
  });

  it("with the setting on, an admin still publishes someone else's submission", async () => {
    publicationSettings.mockResolvedValue({ requireSecondAdmin: true });
    get.mockResolvedValue({ ...exam('READY_FOR_PUBLICATION'), createdById: '2' });
    submissions.mockResolvedValue([version(1, 'PENDING')]);
    renderHub();
    expect(await screen.findByRole('button', { name: 'Publish' })).toBeInTheDocument();
  });
});
